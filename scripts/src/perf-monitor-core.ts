export interface PerfAlertContext {
  environment: string;
  host: string;
  nowIso: string;
  replitAccount?: string;
  ipv4?: string;
  ipv6?: string;
}

export interface DiscordEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordPerfEmbedPayload {
  username: string;
  embeds: Array<{
    title: string;
    description: string;
    color: number;
    fields: DiscordEmbedField[];
    footer: { text: string };
    timestamp: string;
  }>;
}

export type PerfSeverity = "warning" | "critical";

export interface PerfFinding {
  key: string;
  severity: PerfSeverity;
  category:
    | "http_latency"
    | "http_error"
    | "db_slow_query"
    | "db_locks"
    | "db_pool"
    | "db_bloat"
    | "db_seq_scan"
    | "db_cache"
    | "host_resource";
  summary: string;
  detail: string;
}

export interface HttpProbeResult {
  name: string;
  url: string;
  statusCode: number | null;
  durationMs: number;
  error?: string;
}

export interface DbPerfSnapshot {
  slowQueries: Array<{ pid: number; durationSec: number; state: string; query: string }>;
  blockedQueries: Array<{ pid: number; waitingSec: number; query: string }>;
  activeConnections: number;
  idleInTxConnections: number;
  longestIdleInTxSec: number;
  maxConnections: number;
  cacheHitRatio: number | null;
  bloatedTables: Array<{ schema: string; table: string; deadTuples: number; liveTuples: number; deadRatio: number }>;
  seqScanStats: Map<string, { seqScan: number; idxScan: number; liveTuples: number }>;
}

export interface HostPerfSnapshot {
  memoryUsedRatio: number;
  cpuLoadPerCore: number;
}

export interface PerfThresholds {
  httpWarnMs: number;
  httpCriticalMs: number;
  slowQuerySec: number;
  idleInTxSec: number;
  poolWarnRatio: number;
  poolCriticalRatio: number;
  cacheHitWarnRatio: number;
  deadTupleMin: number;
  deadTupleRatio: number;
  seqScanDeltaMin: number;
  seqScanLiveMin: number;
  memoryWarnRatio: number;
  cpuLoadWarnPerCore: number;
}

export const DEFAULT_PERF_THRESHOLDS: PerfThresholds = {
  httpWarnMs: 500,
  httpCriticalMs: 1500,
  slowQuerySec: 2,
  idleInTxSec: 10,
  poolWarnRatio: 0.75,
  poolCriticalRatio: 0.9,
  cacheHitWarnRatio: 0.95,
  deadTupleMin: 500,
  deadTupleRatio: 0.2,
  seqScanDeltaMin: 25,
  seqScanLiveMin: 100,
  memoryWarnRatio: 0.85,
  cpuLoadWarnPerCore: 0.85,
};

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 3)}...`;
}

export function evaluateHttpProbes(
  probes: HttpProbeResult[],
  thresholds: PerfThresholds = DEFAULT_PERF_THRESHOLDS,
): PerfFinding[] {
  const findings: PerfFinding[] = [];
  for (const probe of probes) {
    if (probe.error || probe.statusCode === null || probe.statusCode >= 500) {
      findings.push({
        key: `http_error:${probe.name}`,
        severity: "critical",
        category: "http_error",
        summary: `${probe.name} failed (${probe.statusCode ?? "unreachable"})`,
        detail: `${probe.url} -> ${probe.error ?? `HTTP ${probe.statusCode}`} in ${probe.durationMs}ms`,
      });
      continue;
    }
    if (probe.durationMs >= thresholds.httpCriticalMs) {
      findings.push({
        key: `http_latency:${probe.name}`,
        severity: "critical",
        category: "http_latency",
        summary: `${probe.name} critical latency (${probe.durationMs}ms)`,
        detail: `${probe.url} returned HTTP ${probe.statusCode} in ${probe.durationMs}ms (limit ${thresholds.httpCriticalMs}ms)`,
      });
    } else if (probe.durationMs >= thresholds.httpWarnMs) {
      findings.push({
        key: `http_latency:${probe.name}`,
        severity: "warning",
        category: "http_latency",
        summary: `${probe.name} slow response (${probe.durationMs}ms)`,
        detail: `${probe.url} returned HTTP ${probe.statusCode} in ${probe.durationMs}ms (warn ${thresholds.httpWarnMs}ms)`,
      });
    }
  }
  return findings;
}

function evaluateDbConnections(snap: DbPerfSnapshot, t: PerfThresholds): PerfFinding[] {
  const findings: PerfFinding[] = [];
  const used = snap.activeConnections + snap.idleInTxConnections;
  const ratio = snap.maxConnections > 0 ? used / snap.maxConnections : 0;
  if (ratio >= t.poolCriticalRatio) {
    findings.push({
      key: "db_pool:saturation",
      severity: "critical",
      category: "db_pool",
      summary: `DB connection pool critical (${used}/${snap.maxConnections})`,
      detail: `${Math.round(ratio * 100)}% used (active=${snap.activeConnections}, idle_in_tx=${snap.idleInTxConnections})`,
    });
  } else if (ratio >= t.poolWarnRatio) {
    findings.push({
      key: "db_pool:saturation",
      severity: "warning",
      category: "db_pool",
      summary: `DB connection pool elevated (${used}/${snap.maxConnections})`,
      detail: `${Math.round(ratio * 100)}% used (active=${snap.activeConnections}, idle_in_tx=${snap.idleInTxConnections})`,
    });
  }
  if (snap.longestIdleInTxSec >= t.idleInTxSec) {
    findings.push({
      key: "db_pool:idle_in_tx",
      severity: "warning",
      category: "db_pool",
      summary: `Leaked/long idle-in-transaction (${snap.longestIdleInTxSec.toFixed(1)}s)`,
      detail: `${snap.idleInTxConnections} connection(s) idle in transaction (longest ${snap.longestIdleInTxSec.toFixed(1)}s)`,
    });
  }
  return findings;
}

function evaluateDbSeqScans(
  prev: Map<string, { seqScan: number; idxScan: number; liveTuples: number }> | null,
  curr: Map<string, { seqScan: number; idxScan: number; liveTuples: number }>,
  t: PerfThresholds,
): PerfFinding[] {
  if (!prev) return [];
  const findings: PerfFinding[] = [];
  for (const [key, stat] of curr.entries()) {
    const old = prev.get(key);
    if (!old) continue;
    const seqDelta = Math.max(0, stat.seqScan - old.seqScan);
    const idxDelta = Math.max(0, stat.idxScan - old.idxScan);
    if (
      stat.liveTuples >= t.seqScanLiveMin &&
      seqDelta >= t.seqScanDeltaMin &&
      seqDelta > idxDelta * 2
    ) {
      findings.push({
        key: `db_seq_scan:${key}`,
        severity: "warning",
        category: "db_seq_scan",
        summary: `Sequential-scan hotspot on ${key}`,
        detail: `+${seqDelta} seq scans vs +${idxDelta} idx scans (${stat.liveTuples} live rows)`,
      });
    }
  }
  return findings;
}

export function evaluateDbPerformance(
  prev: DbPerfSnapshot | null,
  curr: DbPerfSnapshot,
  thresholds: PerfThresholds = DEFAULT_PERF_THRESHOLDS,
): PerfFinding[] {
  const findings: PerfFinding[] = [...evaluateDbConnections(curr, thresholds)];

  for (const q of curr.slowQueries) {
    if (q.durationSec >= thresholds.slowQuerySec) {
      findings.push({
        key: `db_slow_query:${q.pid}`,
        severity: q.durationSec >= thresholds.slowQuerySec * 3 ? "critical" : "warning",
        category: "db_slow_query",
        summary: `Slow DB query (${q.durationSec.toFixed(1)}s, pid ${q.pid})`,
        detail: truncate(q.query.replace(/\s+/g, " ").trim(), 180),
      });
    }
  }

  if (curr.blockedQueries.length > 0) {
    const top = curr.blockedQueries[0];
    findings.push({
      key: "db_locks:blocked",
      severity: "critical",
      category: "db_locks",
      summary: `${curr.blockedQueries.length} DB query lock-wait(s)`,
      detail: `pid ${top.pid} waiting ${top.waitingSec.toFixed(1)}s: ${truncate(top.query.replace(/\s+/g, " ").trim(), 150)}`,
    });
  }

  if (curr.cacheHitRatio !== null && curr.cacheHitRatio < thresholds.cacheHitWarnRatio) {
    findings.push({
      key: "db_cache:ratio",
      severity: "warning",
      category: "db_cache",
      summary: `Low Postgres buffer cache hit ratio (${(curr.cacheHitRatio * 100).toFixed(1)}%)`,
      detail: `Below ${(thresholds.cacheHitWarnRatio * 100).toFixed(0)}% target; check indexes and working set size`,
    });
  }

  for (const b of curr.bloatedTables) {
    if (b.deadTuples >= thresholds.deadTupleMin && b.deadRatio >= thresholds.deadTupleRatio) {
      const fq = `${b.schema}.${b.table}`;
      findings.push({
        key: `db_bloat:${fq}`,
        severity: "warning",
        category: "db_bloat",
        summary: `Dead-tuple bloat on ${fq}`,
        detail: `${b.deadTuples} dead / ${b.liveTuples} live (${Math.round(b.deadRatio * 100)}% dead)`,
      });
    }
  }

  findings.push(...evaluateDbSeqScans(prev?.seqScanStats ?? null, curr.seqScanStats, thresholds));
  return findings;
}

export function evaluateHostResources(
  host: HostPerfSnapshot,
  thresholds: PerfThresholds = DEFAULT_PERF_THRESHOLDS,
): PerfFinding[] {
  const findings: PerfFinding[] = [];
  if (host.memoryUsedRatio >= thresholds.memoryWarnRatio) {
    findings.push({
      key: "host:memory",
      severity: host.memoryUsedRatio >= 0.93 ? "critical" : "warning",
      category: "host_resource",
      summary: `High memory utilization (${Math.round(host.memoryUsedRatio * 100)}%)`,
      detail: `Container RAM at ${Math.round(host.memoryUsedRatio * 100)}% (warn ${Math.round(thresholds.memoryWarnRatio * 100)}%)`,
    });
  }
  if (host.cpuLoadPerCore >= thresholds.cpuLoadWarnPerCore) {
    findings.push({
      key: "host:cpu",
      severity: host.cpuLoadPerCore >= 1.5 ? "critical" : "warning",
      category: "host_resource",
      summary: `High CPU load (${host.cpuLoadPerCore.toFixed(2)}/core)`,
      detail: `1m load average per core is ${host.cpuLoadPerCore.toFixed(2)} (warn ${thresholds.cpuLoadWarnPerCore})`,
    });
  }
  return findings;
}

export function filterFindingsByCooldown(
  findings: PerfFinding[],
  lastSentByKey: Map<string, number>,
  nowMs: number,
  cooldownMs: number,
): PerfFinding[] {
  const activeKeys = new Set(findings.map((f) => f.key));
  for (const key of [...lastSentByKey.keys()]) {
    if (!activeKeys.has(key)) lastSentByKey.delete(key);
  }
  const emit: PerfFinding[] = [];
  for (const f of findings) {
    const prev = lastSentByKey.get(f.key);
    if (prev === undefined || nowMs - prev >= cooldownMs) {
      lastSentByKey.set(f.key, nowMs);
      emit.push(f);
    }
  }
  return emit;
}

function buildActorFields(ctx: PerfAlertContext): DiscordEmbedField[] {
  return [
    { name: "Environment", value: ctx.environment, inline: true },
    { name: "Host", value: truncate(ctx.host, 128), inline: true },
    { name: "Replit Account", value: truncate(ctx.replitAccount || "unknown", 128), inline: true },
    { name: "IPv4", value: truncate(ctx.ipv4 || "unavailable", 64), inline: true },
    { name: "IPv6", value: truncate(ctx.ipv6 || "unavailable", 64), inline: true },
  ];
}

export function buildPerfAlertPayload(
  findings: PerfFinding[],
  ctx: PerfAlertContext,
): DiscordPerfEmbedPayload {
  const hasCritical = findings.some((f) => f.severity === "critical");
  const lines = findings
    .slice(0, 12)
    .map((f) => `- **[${f.severity.toUpperCase()}]** ${f.summary}\n  ${f.detail}`);
  const extra = findings.length > 12 ? `\n…and ${findings.length - 12} more finding(s)` : "";

  return {
    username: "etch. Performance Monitor",
    embeds: [
      {
        title: `${hasCritical ? "[CRITICAL]" : "[WARN]"} ${findings.length} performance issue${findings.length === 1 ? "" : "s"} detected`,
        description: truncate(`${lines.join("\n")}${extra}`, 3800),
        color: hasCritical ? 0xdc2626 : 0xf59e0b,
        fields: [
          ...buildActorFields(ctx),
          { name: "Findings", value: String(findings.length), inline: true },
        ],
        footer: { text: "etch. Realtime Performance Monitor -> #performance" },
        timestamp: ctx.nowIso,
      },
    ],
  };
}
