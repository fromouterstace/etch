import os from "node:os";
import { Pool } from "pg";
import {
  buildPerfAlertPayload,
  DEFAULT_PERF_THRESHOLDS,
  evaluateDbPerformance,
  evaluateHostResources,
  evaluateHttpProbes,
  filterFindingsByCooldown,
  type DbPerfSnapshot,
  type DiscordPerfEmbedPayload,
  type HttpProbeResult,
} from "./perf-monitor-core.js";
import { logSentEvents } from "./monitor-event-log.js";
import { resolveMonitorActorContext } from "./monitor-context.js";

const POLL_MS = Math.max(
  5000,
  Number(process.env.PERF_MONITOR_POLL_MS ?? 15000) || 15000,
);
const COOLDOWN_MS = Math.max(
  30000,
  Number(process.env.PERF_MONITOR_COOLDOWN_MS ?? 300000) || 300000,
);
const API_BASE = (process.env.PERF_MONITOR_API_URL || "http://127.0.0.1:8080").replace(/\/+$/, "");
const ENVIRONMENT =
  process.env.REPLIT_DEPLOYMENT === "1"
    ? "production"
    : process.env.NODE_ENV || "development";
const HOST_LABEL =
  process.env.REPLIT_DEV_DOMAIN || os.hostname() || "replit-workspace";

const PROBE_TARGETS: Array<{ name: string; path: string }> = [
  { name: "api-healthz", path: "/api/healthz" },
  { name: "auth-providers", path: "/api/auth/providers" },
  { name: "announcements-active", path: "/api/announcements/active" },
];

function getWebhookUrl(): string | null {
  const url = process.env.DISCORD_PERFORMANCE_CHANNEL_WEBHOOK?.trim();
  return url && url.length > 0 ? url : null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function parseRetryAfterMs(res: Response): Promise<number> {
  try {
    const data = (await res.json()) as { retry_after?: number };
    if (typeof data.retry_after === "number" && data.retry_after > 0) {
      return Math.ceil(data.retry_after * 1000) + 150;
    }
  } catch {
    // Fallback
  }
  return 2150;
}

async function postToDiscord(url: string, payload: DiscordPerfEmbedPayload): Promise<void> {
  const body = JSON.stringify(payload);
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    if (res.ok) return;
    if (res.status === 429 && attempt < 3) {
      await sleep(await parseRetryAfterMs(res));
      continue;
    }
    const detail = (await res.text()).slice(0, 300);
    throw new Error(`Discord performance alert failed (HTTP ${res.status}): ${detail}`);
  }
}

async function probeEndpoint(name: string, url: string): Promise<HttpProbeResult> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    return {
      name,
      url,
      statusCode: res.status,
      durationMs: Date.now() - started,
    };
  } catch (err) {
    return {
      name,
      url,
      statusCode: null,
      durationMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function runHttpProbes(): Promise<HttpProbeResult[]> {
  return Promise.all(
    PROBE_TARGETS.map((t) => probeEndpoint(t.name, `${API_BASE}${t.path}`)),
  );
}

interface ActivityRow {
  pid: number;
  state: string | null;
  wait_event_type: string | null;
  duration_sec: string;
  query: string | null;
}

interface TableStatQueryRow {
  schemaname: string;
  relname: string;
  seq_scan: string;
  idx_scan: string;
  n_live_tup: string;
  n_dead_tup: string;
}

function summarizeDbActivity(rows: ActivityRow[]) {
  const slowQueries: DbPerfSnapshot["slowQueries"] = [];
  const blockedQueries: DbPerfSnapshot["blockedQueries"] = [];
  let activeConnections = 0;
  let idleInTxConnections = 0;
  let longestIdleInTxSec = 0;

  for (const row of rows) {
    const dur = Math.max(0, Number(row.duration_sec) || 0);
    if (row.state === "active") {
      activeConnections++;
      if (dur >= DEFAULT_PERF_THRESHOLDS.slowQuerySec) {
        slowQueries.push({ pid: row.pid, durationSec: dur, state: row.state, query: row.query ?? "" });
      }
      if (row.wait_event_type === "Lock") {
        blockedQueries.push({ pid: row.pid, waitingSec: dur, query: row.query ?? "" });
      }
    } else if (row.state === "idle in transaction") {
      idleInTxConnections++;
      longestIdleInTxSec = Math.max(longestIdleInTxSec, dur);
    }
  }
  return { slowQueries, blockedQueries, activeConnections, idleInTxConnections, longestIdleInTxSec };
}

function summarizeDbTables(rows: TableStatQueryRow[]) {
  const bloatedTables: DbPerfSnapshot["bloatedTables"] = [];
  const seqScanStats = new Map<string, { seqScan: number; idxScan: number; liveTuples: number }>();

  for (const t of rows) {
    const live = Number(t.n_live_tup) || 0;
    const dead = Number(t.n_dead_tup) || 0;
    const total = live + dead;
    const deadRatio = total > 0 ? dead / total : 0;
    if (dead >= DEFAULT_PERF_THRESHOLDS.deadTupleMin && deadRatio >= DEFAULT_PERF_THRESHOLDS.deadTupleRatio) {
      bloatedTables.push({ schema: t.schemaname, table: t.relname, deadTuples: dead, liveTuples: live, deadRatio });
    }
    seqScanStats.set(`${t.schemaname}.${t.relname}`, {
      seqScan: Number(t.seq_scan) || 0,
      idxScan: Number(t.idx_scan) || 0,
      liveTuples: live,
    });
  }
  return { bloatedTables, seqScanStats };
}

async function captureDbPerfSnapshot(pool: Pool): Promise<DbPerfSnapshot> {
  const [activityRes, maxConnRes, cacheRes, tablesRes] = await Promise.all([
    pool.query<ActivityRow>(`
      SELECT
        pid,
        state,
        wait_event_type,
        EXTRACT(EPOCH FROM (now() - COALESCE(query_start, state_change, now())))::text AS duration_sec,
        LEFT(COALESCE(query, ''), 200) AS query
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
        AND state IN ('active', 'idle in transaction')
    `),
    pool.query<{ max_connections: string }>(`SHOW max_connections`),
    pool.query<{ blks_hit: string; blks_read: string }>(`
      SELECT blks_hit::text, blks_read::text
      FROM pg_stat_database
      WHERE datname = current_database()
    `),
    pool.query<TableStatQueryRow>(`
      SELECT
        schemaname,
        relname,
        COALESCE(seq_scan, 0)::text AS seq_scan,
        COALESCE(idx_scan, 0)::text AS idx_scan,
        COALESCE(n_live_tup, 0)::text AS n_live_tup,
        COALESCE(n_dead_tup, 0)::text AS n_dead_tup
      FROM pg_stat_user_tables
    `),
  ]);

  const maxConnections = Number(maxConnRes.rows[0]?.max_connections) || 100;
  const hit = Number(cacheRes.rows[0]?.blks_hit) || 0;
  const read = Number(cacheRes.rows[0]?.blks_read) || 0;
  const cacheHitRatio = hit + read > 100 ? hit / (hit + read) : null;

  return {
    ...summarizeDbActivity(activityRes.rows),
    maxConnections,
    cacheHitRatio,
    ...summarizeDbTables(tablesRes.rows),
  };
}

function captureHostPerfSnapshot() {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const memoryUsedRatio = totalMem > 0 ? (totalMem - freeMem) / totalMem : 0;
  const cores = Math.max(1, os.cpus().length);
  const cpuLoadPerCore = (os.loadavg()[0] ?? 0) / cores;
  return { memoryUsedRatio, cpuLoadPerCore };
}

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error("DATABASE_URL is required for perf-monitor.");
  }
  return new Pool({ connectionString, max: 2, idleTimeoutMillis: 30000 });
}

async function sendTestAlert(pool: Pool): Promise<void> {
  const url = getWebhookUrl();
  if (!url) {
    throw new Error("Missing DISCORD_PERFORMANCE_CHANNEL_WEBHOOK in Replit Secrets.");
  }
  const [probes, dbSnap, actor] = await Promise.all([
    runHttpProbes(),
    captureDbPerfSnapshot(pool),
    resolveMonitorActorContext(),
  ]);
  const hostSnap = captureHostPerfSnapshot();
  const probeSummary = probes
    .map((p) => `\`${p.name}\`: ${p.statusCode ?? "ERR"} (${p.durationMs}ms)`)
    .join(" | ");
  const cachePct =
    dbSnap.cacheHitRatio === null ? "n/a" : `${(dbSnap.cacheHitRatio * 100).toFixed(1)}%`;

  const payload = buildPerfAlertPayload([], {
    environment: ENVIRONMENT,
    host: HOST_LABEL,
    nowIso: new Date().toISOString(),
    ...actor,
  });
  payload.embeds[0].title = "[TEST] etch. Performance Monitor connected to #performance";
  payload.embeds[0].color = 0x2563eb;
  payload.embeds[0].description = [
    "Realtime early-warning performance monitoring is live for **#performance**.",
    `**HTTP Probes:** ${probeSummary}`,
    `**Postgres Pool:** ${dbSnap.activeConnections} active, ${dbSnap.idleInTxConnections} idle-in-tx / ${dbSnap.maxConnections} max | **Cache Hit:** ${cachePct}`,
    `**Host:** RAM ${Math.round(hostSnap.memoryUsedRatio * 100)}% | CPU ${hostSnap.cpuLoadPerCore.toFixed(2)}/core`,
    "**Thresholds:** HTTP >=500ms warn / >=1500ms crit | Slow SQL >=2s | Lock waits | Pool >=75% | Dead bloat >=20% | Seq-scan hotspots",
  ].join("\n");

  await postToDiscord(url, payload);
  console.log("PASS  Sent test alert to Discord #performance.");
}

async function runDaemon(pool: Pool): Promise<void> {
  const webhookUrl = getWebhookUrl();
  if (!webhookUrl) {
    console.warn(
      "[perf-monitor] DISCORD_PERFORMANCE_CHANNEL_WEBHOOK is not set in Replit Secrets; standing by.",
    );
    await new Promise(() => {});
    return;
  }

  let prevDb = await captureDbPerfSnapshot(pool);
  const lastSentByKey = new Map<string, number>();
  let polling = false;

  const pollOnce = async () => {
    if (polling) return;
    polling = true;
    try {
      const [probes, currDb] = await Promise.all([
        runHttpProbes(),
        captureDbPerfSnapshot(pool),
      ]);
      const hostSnap = captureHostPerfSnapshot();
      const allFindings = [
        ...evaluateHttpProbes(probes, DEFAULT_PERF_THRESHOLDS),
        ...evaluateDbPerformance(prevDb, currDb, DEFAULT_PERF_THRESHOLDS),
        ...evaluateHostResources(hostSnap, DEFAULT_PERF_THRESHOLDS),
      ];
      prevDb = currDb;

      const toEmit = filterFindingsByCooldown(
        allFindings,
        lastSentByKey,
        Date.now(),
        COOLDOWN_MS,
      );
      if (toEmit.length > 0) {
        const actor = await resolveMonitorActorContext();
        const payload = buildPerfAlertPayload(toEmit, {
          environment: ENVIRONMENT,
          host: HOST_LABEL,
          nowIso: new Date().toISOString(),
          ...actor,
        });
        await postToDiscord(webhookUrl, payload);
        logSentEvents(
          "perf-monitor",
          "#performance",
          toEmit.map((f) => ({
            what: `[${f.severity}/${f.category}] ${f.summary}: ${f.detail}`,
            initiatedBy: "perf-monitor scheduled check",
          })),
        );
      }
    } catch (err) {
      console.error("[perf-monitor] Poll error:", err);
    } finally {
      polling = false;
    }
  };

  const timer = setInterval(() => {
    void pollOnce();
  }, POLL_MS);

  console.log(
    `[perf-monitor] Monitoring ${PROBE_TARGETS.length} HTTP endpoints + Postgres stats + host resources (poll=${POLL_MS}ms) -> Discord #performance`,
  );

  const shutdown = () => {
    clearInterval(timer);
    void pool.end().finally(() => {
      console.log("[perf-monitor] Stopped.");
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const pool = createPool();
  try {
    if (args.has("--test")) {
      await sendTestAlert(pool);
      await pool.end();
      return;
    }
    if (args.has("--once")) {
      const [probes, dbSnap] = await Promise.all([
        runHttpProbes(),
        captureDbPerfSnapshot(pool),
      ]);
      const hostSnap = captureHostPerfSnapshot();
      console.log(
        `[perf-monitor] Snapshot ok: probes=${probes.map((p) => `${p.name}:${p.durationMs}ms`).join(",")}, activeDb=${dbSnap.activeConnections}/${dbSnap.maxConnections}, ram=${Math.round(hostSnap.memoryUsedRatio * 100)}%`,
      );
      await pool.end();
      return;
    }
    await runDaemon(pool);
  } catch (err) {
    await pool.end().catch(() => {});
    throw err;
  }
}

void main().catch((err) => {
  console.error("[perf-monitor] Fatal error:", err);
  process.exit(1);
});
