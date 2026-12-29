import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { Pool } from "pg";
import {
  buildSecurityAlertPayload,
  detect5xxAlerts,
  detectOutsideConnections,
  detectPrivilegeEscalations,
  detectSessionTakeoverAnomalies,
  detectUnexpectedShellProcesses,
  evaluateTelemetryEvents,
  parseProcNetTcpLines,
  type ActiveTcpConnection,
  type AppErrorRow,
  type DiscordSecurityEmbedPayload,
  type PrivilegedMemberRow,
  type RunningProcessInfo,
  type SecurityFinding,
  type SecurityTelemetryEvent,
  type SessionRecord,
  type SuperAdminUserRow,
} from "./security-monitor-core.js";
import { describeConnectionOwner, describeProcess, logSentEvents } from "./monitor-event-log.js";
import { resolveMonitorActorContext } from "./monitor-context.js";

const POLL_MS = Math.max(
  3000,
  Number(process.env.SECURITY_MONITOR_POLL_MS ?? 5000) || 5000,
);
const TELEMETRY_LOG_PATH =
  process.env.SECURITY_TELEMETRY_LOG_PATH || "/tmp/etch-security-events.jsonl";
const ENVIRONMENT =
  process.env.REPLIT_DEPLOYMENT === "1"
    ? "production"
    : process.env.NODE_ENV || "development";
const HOST_LABEL =
  process.env.REPLIT_DEV_DOMAIN || os.hostname() || "replit-workspace";

function getWebhookUrl(): string | null {
  const url = process.env.DISCORD_SECURITY_CHANNEL_WEBHOOK?.trim();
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

async function postToDiscord(url: string, payload: DiscordSecurityEmbedPayload): Promise<void> {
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
    throw new Error(`Discord security alert failed (HTTP ${res.status}): ${detail}`);
  }
}

interface SecurityDbSnapshot {
  maxAppErrorId: number;
  maxImpersonationId: number;
  maxAuditEventId: number;
  sessions: Map<string, SessionRecord>;
  privilegedMembers: PrivilegedMemberRow[];
  users: SuperAdminUserRow[];
}

function readStr(obj: Record<string, unknown> | null, key: string): string | null {
  const val = obj?.[key];
  return typeof val === "string" && val.length > 0 ? val : null;
}

function parseSessionRecord(sid: string, rawSess: unknown): SessionRecord | null {
  if (!rawSess || typeof rawSess !== "object") return null;
  const obj = rawSess as Record<string, unknown>;
  const userObj = (obj.user ?? obj.authUser ?? null) as Record<string, unknown> | null;
  const userId = readStr(obj, "userId") ?? readStr(userObj, "id") ?? readStr(userObj, "sub");
  if (!userId) return null;
  return {
    sid,
    userId,
    email: readStr(userObj, "email"),
    ip: readStr(obj, "ip") ?? readStr(obj, "clientIp"),
    userAgent: readStr(obj, "userAgent"),
  };
}

async function captureSecurityDbSnapshot(pool: Pool): Promise<SecurityDbSnapshot> {
  const [errRes, impRes, auditRes, sessRes, memRes, usrRes] = await Promise.all([
    pool.query<{ max_id: string }>(`SELECT COALESCE(MAX(id), 0)::text AS max_id FROM public.platform_application_errors`),
    pool.query<{ max_id: string }>(`SELECT COALESCE(MAX(id), 0)::text AS max_id FROM users.platform_admin_impersonation_sessions`),
    pool.query<{ max_id: string }>(`SELECT COALESCE(MAX(id), 0)::text AS max_id FROM users.platform_admin_audit_events`),
    pool.query<{ sid: string; sess: unknown }>(`SELECT sid, sess FROM public.sessions WHERE expire > now()`),
    pool.query<{ organization_id: number; user_id: string; role: string; is_active: boolean }>(`
      SELECT organization_id, user_id, role, is_active
      FROM tenants.organization_memberships
      WHERE role IN ('owner', 'admin')
    `),
    pool.query<{ id: string; email: string | null; is_super_admin: boolean }>(`
      SELECT id, email, COALESCE(is_super_admin, false) AS is_super_admin
      FROM users.users
    `),
  ]);

  const sessions = new Map<string, SessionRecord>();
  for (const row of sessRes.rows) {
    const parsed = parseSessionRecord(row.sid, row.sess);
    if (parsed) sessions.set(row.sid, parsed);
  }

  return {
    maxAppErrorId: Number(errRes.rows[0]?.max_id ?? 0) || 0,
    maxImpersonationId: Number(impRes.rows[0]?.max_id ?? 0) || 0,
    maxAuditEventId: Number(auditRes.rows[0]?.max_id ?? 0) || 0,
    sessions,
    privilegedMembers: memRes.rows.map((r) => ({
      organizationId: r.organization_id,
      userId: r.user_id,
      role: r.role,
      isActive: r.is_active,
    })),
    users: usrRes.rows.map((r) => ({
      id: r.id,
      email: r.email,
      isSuperAdmin: r.is_super_admin,
    })),
  };
}

async function fetchIncrementalDbEvents(
  pool: Pool,
  prev: SecurityDbSnapshot,
): Promise<SecurityFinding[]> {
  // Static SQL strings keep all changing values in pg's separate bound-parameter arrays.
  const [newErrs, newImps, newAudits] = await Promise.all([
    // nosemgrep: javascript.express.db.pg-express.pg-express
    pool.query<{
      id: number;
      request_id: string;
      method: string;
      route: string;
      status_code: number;
      created_at: string;
    }>(
      `SELECT id, request_id, method, route, status_code, created_at::text
       FROM public.platform_application_errors
       WHERE id > $1 AND status_code >= 500
       ORDER BY id ASC LIMIT 50`,
      [prev.maxAppErrorId],
    ),
    // nosemgrep: javascript.express.db.pg-express.pg-express
    pool.query<{
      id: number;
      actor_email: string;
      target_user_id: string;
      target_organization_id: number | null;
      reason: string;
    }>(
      `SELECT id, actor_email, target_user_id, target_organization_id, reason
       FROM users.platform_admin_impersonation_sessions
       WHERE id > $1
       ORDER BY id ASC LIMIT 20`,
      [prev.maxImpersonationId],
    ),
    // nosemgrep: javascript.express.db.pg-express.pg-express
    pool.query<{
      id: number;
      actor_email: string;
      action: string;
      target_type: string;
      target_id: string;
      reason: string;
    }>(
      `SELECT id, actor_email, action, target_type, target_id, reason
       FROM users.platform_admin_audit_events
       WHERE id > $1
       ORDER BY id ASC LIMIT 20`,
      [prev.maxAuditEventId],
    ),
  ]);

  const findings: SecurityFinding[] = [];
  const errRows: AppErrorRow[] = newErrs.rows.map((r) => ({
    id: r.id,
    requestId: r.request_id,
    method: r.method,
    route: r.route,
    statusCode: r.status_code,
    createdAt: r.created_at,
  }));
  findings.push(...detect5xxAlerts(errRows));

  for (const imp of newImps.rows) {
    findings.push({
      key: `admin_impersonation:${imp.id}`,
      severity: "high",
      category: "admin_impersonation",
      summary: `Admin impersonation started by ${imp.actor_email}`,
      detail: `Target user=${imp.target_user_id}, org=${imp.target_organization_id ?? "n/a"}, reason="${imp.reason}"`,
    });
  }

  for (const ev of newAudits.rows) {
    if (/(suspend|ban|delete|merge|role|impersonat|grant|revoke)/i.test(ev.action)) {
      findings.push({
        key: `admin_audit:${ev.id}`,
        severity: "high",
        category: "account_takeover",
        summary: `Sensitive admin action: ${ev.action}`,
        detail: `Actor=${ev.actor_email}, target=${ev.target_type}:${ev.target_id}, reason="${ev.reason}"`,
      });
    }
  }

  return findings;
}

class TelemetryLogTailer {
  private offset = 0;

  constructor(private readonly filePath: string) {
    try {
      if (fs.existsSync(filePath)) {
        this.offset = fs.statSync(filePath).size;
      }
    } catch {
      this.offset = 0;
    }
  }

  readNewEvents(): SecurityTelemetryEvent[] {
    try {
      if (!fs.existsSync(this.filePath)) return [];
      const stat = fs.statSync(this.filePath);
      if (stat.size < this.offset) this.offset = 0;
      if (stat.size === this.offset) return [];

      const length = Math.min(stat.size - this.offset, 512 * 1024);
      const buf = Buffer.alloc(length);
      const fd = fs.openSync(this.filePath, "r");
      try {
        fs.readSync(fd, buf, 0, length, this.offset);
      } finally {
        fs.closeSync(fd);
      }
      this.offset += length;

      const events: SecurityTelemetryEvent[] = [];
      for (const line of buf.toString("utf8").split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          events.push(JSON.parse(trimmed) as SecurityTelemetryEvent);
        } catch {
          // Skip partial/malformed lines
        }
      }
      return events;
    } catch {
      return [];
    }
  }
}

function captureRunningProcesses(): RunningProcessInfo[] {
  try {
    const out = execFileSync("ps", ["-eo", "pid=,ppid=,comm=,args="], {
      encoding: "utf8",
      timeout: 2000,
    });
    const list: RunningProcessInfo[] = [];
    for (const line of out.split("\n")) {
      const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
      if (!m) continue;
      list.push({
        pid: Number(m[1]),
        ppid: Number(m[2]),
        comm: m[3],
        args: m[4].trim(),
      });
    }
    return list;
  } catch {
    return [];
  }
}

function captureActiveTcpConnections(): ActiveTcpConnection[] {
  try {
    if (!fs.existsSync("/proc/net/tcp")) return [];
    const content = fs.readFileSync("/proc/net/tcp", "utf8");
    return parseProcNetTcpLines(content);
  } catch {
    return [];
  }
}

function connectionKey(conn: ActiveTcpConnection): string {
  return `${conn.localPort}->${conn.remoteIp}:${conn.remotePort}`;
}

function findInitiators(
  findings: SecurityFinding[],
  processes: RunningProcessInfo[],
  connections: ActiveTcpConnection[],
): Map<string, string> {
  const initiators = new Map<string, string>();
  for (const conn of connections) {
    const key = `outside_conn:${connectionKey(conn)}`;
    if (findings.some((f) => f.key === key)) {
      initiators.set(key, describeConnectionOwner(conn.localPort, conn.remotePort));
    }
  }
  for (const proc of processes) {
    for (const f of findings) {
      if (f.category === "shell_execution" && f.key.endsWith(`:${proc.pid}`)) {
        initiators.set(f.key, `parent ${describeProcess(proc.ppid)}`);
      }
    }
  }
  return initiators;
}

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error("DATABASE_URL is required for security-monitor.");
  }
  return new Pool({ connectionString, max: 2, idleTimeoutMillis: 30000 });
}

async function sendTestAlert(pool: Pool): Promise<void> {
  const url = getWebhookUrl();
  if (!url) {
    throw new Error("Missing DISCORD_SECURITY_CHANNEL_WEBHOOK in Replit Secrets.");
  }
  const [snap, actor] = await Promise.all([
    captureSecurityDbSnapshot(pool),
    resolveMonitorActorContext(),
  ]);
  const payload = buildSecurityAlertPayload([], {
    environment: ENVIRONMENT,
    host: HOST_LABEL,
    nowIso: new Date().toISOString(),
    ...actor,
  });
  const procs = captureRunningProcesses();
  const conns = captureActiveTcpConnections();
  payload.embeds[0].title = "[TEST] etch. Security Monitor connected to #security";
  payload.embeds[0].color = 0x2563eb;
  payload.embeds[0].description = [
    "Realtime security monitoring is live for **#security**.",
    `**Tracked active sessions:** ${snap.sessions.size} | **Privileged members:** ${snap.privilegedMembers.length} | **Users:** ${snap.users.length}`,
    `**Host baseline:** ${procs.length} running process(es) | ${conns.filter((c) => c.state === "ESTABLISHED").length} established TCP socket(s)`,
    "**Detections:** Account takeover / email changes, mid-session IP flips & multi-IP hijacks, privilege escalations, admin impersonation, HTTP 5xx spikes, IP spoofing headers, 401/403 brute-force bursts, webhook tampering, super-admin probes, unexpected shell/script execution, and outside TCP connections.",
  ].join("\n");
  await postToDiscord(url, payload);
  console.log("PASS  Sent test alert to Discord #security.");
}

async function runDaemon(pool: Pool): Promise<void> {
  const webhookUrl = getWebhookUrl();
  if (!webhookUrl) {
    console.warn(
      "[security-monitor] DISCORD_SECURITY_CHANNEL_WEBHOOK is not set in Replit Secrets; standing by until added and restarted.",
    );
    await new Promise(() => {});
    return;
  }

  let prev = await captureSecurityDbSnapshot(pool);
  let prevPids = new Set(captureRunningProcesses().map((p) => p.pid));
  let prevConnKeys = new Set(
    captureActiveTcpConnections()
      .filter((c) => c.state === "ESTABLISHED")
      .map(connectionKey),
  );
  const tailer = new TelemetryLogTailer(TELEMETRY_LOG_PATH);
  let polling = false;

  const pollOnce = async () => {
    if (polling) return;
    polling = true;
    try {
      const [next, dbEventFindings] = await Promise.all([
        captureSecurityDbSnapshot(pool),
        fetchIncrementalDbEvents(pool, prev),
      ]);
      const telemetryEvents = tailer.readNewEvents();
      const currProcs = captureRunningProcesses();
      const currConns = captureActiveTcpConnections();

      const findings: SecurityFinding[] = [
        ...dbEventFindings,
        ...detectSessionTakeoverAnomalies(prev.sessions, next.sessions),
        ...detectPrivilegeEscalations(
          prev.privilegedMembers,
          next.privilegedMembers,
          prev.users,
          next.users,
        ),
        ...evaluateTelemetryEvents(telemetryEvents),
        ...detectUnexpectedShellProcesses(prevPids, currProcs),
        ...detectOutsideConnections(prevConnKeys, currConns),
      ];
      const initiators = findInitiators(findings, currProcs, currConns);
      prev = next;
      prevPids = new Set(currProcs.map((p) => p.pid));
      prevConnKeys = new Set(
        currConns.filter((c) => c.state === "ESTABLISHED").map(connectionKey),
      );

      if (findings.length > 0) {
        const actor = await resolveMonitorActorContext();
        const payload = buildSecurityAlertPayload(findings, {
          environment: ENVIRONMENT,
          host: HOST_LABEL,
          nowIso: new Date().toISOString(),
          ...actor,
        });
        await postToDiscord(webhookUrl, payload);
        logSentEvents(
          "security-monitor",
          "#security",
          findings.map((f) => ({
            what: `[${f.severity}/${f.category}] ${f.summary}: ${f.detail}`,
            initiatedBy: initiators.get(f.key) ?? "see event details",
          })),
        );
      }
    } catch (err) {
      console.error("[security-monitor] Poll error:", err);
    } finally {
      polling = false;
    }
  };

  const timer = setInterval(() => {
    void pollOnce();
  }, POLL_MS);

  console.log(
    `[security-monitor] Watching sessions (${prev.sessions.size}), privileged roles (${prev.privilegedMembers.length}), 5xx errors, & live HTTP telemetry (poll=${POLL_MS}ms) -> Discord #security`,
  );

  const shutdown = () => {
    clearInterval(timer);
    void pool.end().finally(() => {
      console.log("[security-monitor] Stopped.");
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
      const snap = await captureSecurityDbSnapshot(pool);
      console.log(
        `[security-monitor] Snapshot ok: sessions=${snap.sessions.size}, privilegedMembers=${snap.privilegedMembers.length}, users=${snap.users.length}, max5xxId=${snap.maxAppErrorId}`,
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
  console.error("[security-monitor] Fatal error:", err);
  process.exit(1);
});
