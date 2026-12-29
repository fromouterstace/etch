import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import {
  buildDbDataAlertPayload,
  buildDbSchemaAlertPayload,
  buildWatchdogAlertPayload,
  diffRlsPolicies,
  diffSchemaColumns,
  diffTableStats,
  WATCHDOG_MONITORED_FILES,
  type DiscordBackendEmbedPayload,
  type RlsPolicyRow,
  type SchemaColumnRow,
  type TableStatRow,
} from "./db-monitor-core.js";
import { logSentEvents } from "./monitor-event-log.js";
import { resolveMonitorActorContext } from "./monitor-context.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, "..", "..");

const POLL_MS = Math.max(
  2000,
  Number(process.env.DB_MONITOR_POLL_MS ?? 5000) || 5000,
);
const ENVIRONMENT =
  process.env.REPLIT_DEPLOYMENT === "1"
    ? "production"
    : process.env.NODE_ENV || "development";
const HOST_LABEL =
  process.env.REPLIT_DEV_DOMAIN || os.hostname() || "replit-workspace";

function getWebhookUrl(): string {
  const url = process.env.DISCORD_BACKEND_CHANNEL_WEBHOOK?.trim();
  if (!url) {
    throw new Error("Missing DISCORD_BACKEND_CHANNEL_WEBHOOK in Replit Secrets.");
  }
  return url;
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

async function postToDiscord(payload: DiscordBackendEmbedPayload): Promise<void> {
  const url = getWebhookUrl();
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
    throw new Error(`Discord backend alert failed (HTTP ${res.status}): ${detail}`);
  }
}

function hashFileSafe(absPath: string): { hash: string | null; size: number | null } {
  try {
    const buf = fs.readFileSync(absPath);
    const hash = crypto.createHash("sha256").update(buf).digest("hex");
    return { hash, size: buf.length };
  } catch {
    return { hash: null, size: null };
  }
}

interface DbSnapshot {
  tableStats: Map<string, TableStatRow>;
  columns: SchemaColumnRow[];
  policies: RlsPolicyRow[];
}

async function captureDbSnapshot(pool: Pool): Promise<DbSnapshot> {
  const [statsRes, colsRes, polRes] = await Promise.all([
    pool.query<{
      schemaname: string;
      relname: string;
      n_tup_ins: string;
      n_tup_upd: string;
      n_tup_del: string;
      n_live_tup: string;
    }>(`
      SELECT schemaname, relname, n_tup_ins, n_tup_upd, n_tup_del, n_live_tup
      FROM pg_stat_user_tables
      ORDER BY schemaname, relname
    `),
    pool.query<{
      table_schema: string;
      table_name: string;
      column_name: string;
      data_type: string;
      is_nullable: string;
    }>(`
      SELECT table_schema, table_name, column_name, data_type, is_nullable
      FROM information_schema.columns
      WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
      ORDER BY table_schema, table_name, ordinal_position
    `),
    pool.query<{
      schemaname: string;
      tablename: string;
      policyname: string;
      cmd: string;
    }>(`
      SELECT schemaname, tablename, policyname, cmd
      FROM pg_policies
      ORDER BY schemaname, tablename, policyname
    `),
  ]);

  const tableStats = new Map<string, TableStatRow>();
  for (const r of statsRes.rows) {
    tableStats.set(`${r.schemaname}.${r.relname}`, {
      schema: r.schemaname,
      table: r.relname,
      inserts: Number(r.n_tup_ins ?? 0),
      updates: Number(r.n_tup_upd ?? 0),
      deletes: Number(r.n_tup_del ?? 0),
      liveTuples: Number(r.n_live_tup ?? 0),
    });
  }

  return {
    tableStats,
    columns: colsRes.rows.map((r) => ({
      schema: r.table_schema,
      table: r.table_name,
      column: r.column_name,
      dataType: r.data_type,
      isNullable: r.is_nullable,
    })),
    policies: polRes.rows.map((r) => ({
      schema: r.schemaname,
      table: r.tablename,
      policyName: r.policyname,
      cmd: r.cmd,
    })),
  };
}

function attachWatchdog(
  onAlert: (payload: DiscordBackendEmbedPayload, label: string) => void,
): fs.FSWatcher[] {
  const hashes = new Map<string, string | null>();
  const watchers: fs.FSWatcher[] = [];

  for (const relPath of WATCHDOG_MONITORED_FILES) {
    const absPath = path.resolve(WORKSPACE_ROOT, relPath);
    const parentDir = path.dirname(absPath);
    const baseName = path.basename(absPath);
    hashes.set(relPath, hashFileSafe(absPath).hash);

    let debounceTimer: NodeJS.Timeout | null = null;
    const checkFile = () => {
      const prevHash = hashes.get(relPath) ?? null;
      const { hash: curHash, size } = hashFileSafe(absPath);
      if (prevHash === curHash) return;
      hashes.set(relPath, curHash);

      const kind =
        curHash === null
          ? "deleted"
          : prevHash === null
            ? "restored"
            : "modified";
      void resolveMonitorActorContext().then((actor) => {
        onAlert(
          buildWatchdogAlertPayload(
            {
              relativePath: relPath,
              kind,
              previousHash: prevHash,
              currentHash: curHash,
              sizeBytes: size,
            },
            {
              environment: ENVIRONMENT,
              host: HOST_LABEL,
              nowIso: new Date().toISOString(),
              ...actor,
            },
          ),
          `watchdog alert (${relPath})`,
        );
      });
    };

    if (fs.existsSync(parentDir)) {
      watchers.push(
        fs.watch(parentDir, (_eventType, filename) => {
          if (filename && String(filename) !== baseName) return;
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(checkFile, 300);
        }),
      );
    }
  }

  return watchers;
}

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error("DATABASE_URL is required for db-monitor.");
  }
  return new Pool({ connectionString, max: 2, idleTimeoutMillis: 30000 });
}

async function sendTestAlert(pool: Pool): Promise<void> {
  const [snap, actor] = await Promise.all([
    captureDbSnapshot(pool),
    resolveMonitorActorContext(),
  ]);
  const schemas = [...new Set([...snap.tableStats.values()].map((t) => t.schema))].sort();
  const payload = buildWatchdogAlertPayload(
    {
      relativePath: WATCHDOG_MONITORED_FILES[0],
      kind: "modified",
      previousHash: hashFileSafe(path.resolve(WORKSPACE_ROOT, WATCHDOG_MONITORED_FILES[0])).hash,
      currentHash: hashFileSafe(path.resolve(WORKSPACE_ROOT, WATCHDOG_MONITORED_FILES[0])).hash,
      sizeBytes: hashFileSafe(path.resolve(WORKSPACE_ROOT, WATCHDOG_MONITORED_FILES[0])).size,
    },
    { environment: ENVIRONMENT, host: HOST_LABEL, nowIso: new Date().toISOString(), ...actor },
  );
  payload.embeds[0].title = "[TEST] etch. DB & Watchdog monitor connected to #backend";
  payload.embeds[0].color = 0x2563eb;
  payload.embeds[0].description = [
    "Realtime PostgreSQL & watchdog monitoring is live for **#backend**.",
    `**Tracked schemas (${schemas.length}):** ${schemas.join(", ")}`,
    `**Tracked tables:** ${snap.tableStats.size} | **Columns:** ${snap.columns.length} | **RLS Policies:** ${snap.policies.length}`,
    `**Watchdog files:** \`${WATCHDOG_MONITORED_FILES.join("`, `")}\``,
  ].join("\n");
  await postToDiscord(payload);
  console.log("PASS  Sent test alert to Discord #backend.");
}

async function runDaemon(pool: Pool): Promise<void> {
  getWebhookUrl();
  let prev = await captureDbSnapshot(pool);
  let polling = false;

  const sendSafe = (
    payload: DiscordBackendEmbedPayload,
    label: string,
    events = [`${label}: ${payload.embeds[0].title}. ${payload.embeds[0].description}`],
  ) => {
    const initiatedBy = "not recorded (the database statistics and file watch name no actor)";
    void postToDiscord(payload)
      .then(() => logSentEvents("db-monitor", "#backend", events.map((what) => ({ what, initiatedBy }))))
      .catch((err) => console.error(`[db-monitor] Failed to deliver ${label}:`, err));
  };

  const pollOnce = async () => {
    if (polling) return;
    polling = true;
    try {
      const next = await captureDbSnapshot(pool);
      const schemaChanges = [
        ...diffSchemaColumns(prev.columns, next.columns),
        ...diffRlsPolicies(prev.policies, next.policies),
      ];
      const dataDeltas = diffTableStats(prev.tableStats, next.tableStats);

      if (schemaChanges.length > 0 || dataDeltas.length > 0) {
        const actor = await resolveMonitorActorContext();
        const opts = {
          environment: ENVIRONMENT,
          host: HOST_LABEL,
          nowIso: new Date().toISOString(),
          ...actor,
        };
        if (schemaChanges.length > 0) {
          sendSafe(buildDbSchemaAlertPayload(schemaChanges, opts), `${schemaChanges.length} schema/RLS change(s)`,
            schemaChanges.map((c) => `${c.kind} ${c.target}: ${c.detail}`));
        }
        if (dataDeltas.length > 0) {
          sendSafe(buildDbDataAlertPayload(dataDeltas, opts), `${dataDeltas.length} table data change(s)`,
            dataDeltas.map((d) => `${d.fqName} rows: ${d.insertsDelta} inserted, ${d.updatesDelta} updated, ${d.deletesDelta} deleted`));
        }
      }
      prev = next;
    } catch (err) {
      console.error("[db-monitor] Poll error:", err);
    } finally {
      polling = false;
    }
  };

  const watchers = attachWatchdog(sendSafe);
  const timer = setInterval(() => {
    void pollOnce();
  }, POLL_MS);

  console.log(
    `[db-monitor] Watching ${prev.tableStats.size} table(s), ${prev.policies.length} RLS policies (poll=${POLL_MS}ms) + ${WATCHDOG_MONITORED_FILES.length} watchdog file(s) -> Discord #backend`,
  );

  const shutdown = () => {
    clearInterval(timer);
    for (const w of watchers) w.close();
    void pool.end().finally(() => {
      console.log("[db-monitor] Stopped.");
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
      const snap = await captureDbSnapshot(pool);
      console.log(
        `[db-monitor] Snapshot ok: tables=${snap.tableStats.size}, columns=${snap.columns.length}, policies=${snap.policies.length}, watchdogFiles=${WATCHDOG_MONITORED_FILES.length}`,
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
  console.error("[db-monitor] Fatal error:", err);
  process.exit(1);
});
