export interface SecurityAlertContext {
  environment: string;
  host: string;
  nowIso: string;
  replitAccount?: string;
  ipv4?: string;
  ipv6?: string;
}

export interface DiscordSecurityEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordSecurityEmbedPayload {
  username: string;
  embeds: Array<{
    title: string;
    description: string;
    color: number;
    fields: DiscordSecurityEmbedField[];
    footer: { text: string };
    timestamp: string;
  }>;
}

export type SecuritySeverity = "medium" | "high" | "critical";

export interface SecurityFinding {
  key: string;
  severity: SecuritySeverity;
  category:
    | "account_takeover"
    | "session_hijack"
    | "privilege_escalation"
    | "http_5xx"
    | "ip_spoofing"
    | "brute_force"
    | "admin_impersonation"
    | "webhook_tampering"
    | "probe"
    | "shell_execution"
    | "outside_connection";
  summary: string;
  detail: string;
}

export interface RunningProcessInfo {
  pid: number;
  ppid: number;
  comm: string;
  args: string;
}

export interface ActiveTcpConnection {
  localIp: string;
  localPort: number;
  remoteIp: string;
  remotePort: number;
  state: "ESTABLISHED" | "LISTEN";
}

export interface SessionRecord {
  sid: string;
  userId: string;
  email?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

export interface PrivilegedMemberRow {
  organizationId: number;
  userId: string;
  role: string;
  isActive: boolean;
}

export interface SuperAdminUserRow {
  id: string;
  email: string | null;
  isSuperAdmin: boolean;
}

export interface AppErrorRow {
  id: number;
  requestId: string;
  method: string;
  route: string;
  statusCode: number;
  createdAt: string;
}

export interface SecurityTelemetryEvent {
  ts: string;
  kind:
    | "ip_spoofing"
    | "session_ip_flip"
    | "auth_failure"
    | "super_admin_probe"
    | "webhook_failure"
    | "suspicious_probe";
  ip: string;
  method: string;
  path: string;
  statusCode?: number;
  userId?: string;
  detail: string;
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 3)}...`;
}

function isPrivateOrLoopbackIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^::ffff:/, "");
  return (
    clean === "127.0.0.1" ||
    clean === "::1" ||
    clean.startsWith("10.") ||
    clean.startsWith("192.168.") ||
    clean.startsWith("169.254.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(clean)
  );
}

export function detectIpSpoofingHeaders(
  headers: Record<string, string | string[] | undefined>,
): string | null {
  const read = (name: string): string => {
    const val = headers[name];
    return (Array.isArray(val) ? val.join(",") : val ?? "").trim();
  };

  const xff = read("x-forwarded-for");
  const xRealIp = read("x-real-ip");
  const xClientIp = read("x-client-ip");
  const xOrigIp = read("x-originating-ip");
  const trueClientIp = read("true-client-ip");
  const xForwardedHost = read("x-forwarded-host");
  const host = read("host");

  if (xff) {
    const parts = xff.split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length > 5) {
      return `Excessive X-Forwarded-For chain (${parts.length} hops): ${truncate(xff, 100)}`;
    }
    if (parts.length >= 2 && isPrivateOrLoopbackIp(parts[0])) {
      return `Spoofed private/loopback origin IP in X-Forwarded-For: ${truncate(xff, 100)}`;
    }
    if (parts.some((p) => /[\r\n;'"<>]/.test(p))) {
      return `Malformed/injected characters in X-Forwarded-For: ${truncate(xff, 100)}`;
    }
    const primary = parts[0];
    const conflicting = [xRealIp, xClientIp, xOrigIp, trueClientIp].find(
      (candidate) => candidate && candidate !== primary,
    );
    if (conflicting) {
      return `Conflicting client IP headers (XFF=${primary} vs alternate=${conflicting})`;
    }
  }

  if (xForwardedHost && host && xForwardedHost.toLowerCase() !== host.toLowerCase()) {
    if (/[\r\n\s@]/.test(xForwardedHost)) {
      return `Suspicious X-Forwarded-Host header: ${truncate(xForwardedHost, 80)}`;
    }
  }

  return null;
}

export function detectSessionTakeoverAnomalies(
  prevSessions: Map<string, SessionRecord>,
  currSessions: Map<string, SessionRecord>,
): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  const ipsByUser = new Map<string, Set<string>>();

  for (const [sid, cur] of currSessions.entries()) {
    if (cur.ip) {
      const set = ipsByUser.get(cur.userId) ?? new Set<string>();
      set.add(cur.ip);
      ipsByUser.set(cur.userId, set);
    }
    const old = prevSessions.get(sid);
    if (old && old.ip && cur.ip && old.ip !== cur.ip) {
      findings.push({
        key: `session_hijack:ip_change:${sid}`,
        severity: "critical",
        category: "session_hijack",
        summary: `Session IP changed mid-session for ${cur.email ?? cur.userId}`,
        detail: `sid=${sid.slice(0, 8)}... shifted IP ${old.ip} -> ${cur.ip}`,
      });
    }
  }

  for (const [userId, ips] of ipsByUser.entries()) {
    if (ips.size >= 3) {
      findings.push({
        key: `account_takeover:multi_ip:${userId}`,
        severity: "high",
        category: "account_takeover",
        summary: `Concurrent sessions from ${ips.size} IPs for user ${userId}`,
        detail: `Active IPs: ${[...ips].slice(0, 5).join(", ")}`,
      });
    }
  }

  return findings;
}

function detectMemberEscalations(
  prevMembers: PrivilegedMemberRow[],
  currMembers: PrivilegedMemberRow[],
): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  const prevMap = new Map(prevMembers.map((m) => [`${m.organizationId}:${m.userId}`, m]));
  for (const m of currMembers) {
    if (!m.isActive || (m.role !== "owner" && m.role !== "admin")) continue;
    const old = prevMap.get(`${m.organizationId}:${m.userId}`);
    if (!old || !old.isActive || old.role !== m.role) {
      findings.push({
        key: `priv_esc:org:${m.organizationId}:${m.userId}:${m.role}`,
        severity: m.role === "owner" ? "critical" : "high",
        category: "privilege_escalation",
        summary: `Org #${m.organizationId} ${m.role} granted to ${m.userId}`,
        detail: old ? `Changed from ${old.role} (active=${old.isActive}) -> ${m.role}` : `New active ${m.role} membership`,
      });
    }
  }
  return findings;
}

function detectUserEscalations(
  prevUsers: SuperAdminUserRow[],
  currUsers: SuperAdminUserRow[],
): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  const prevMap = new Map(prevUsers.map((u) => [u.id, u]));
  for (const u of currUsers) {
    const old = prevMap.get(u.id);
    if (u.isSuperAdmin && (!old || !old.isSuperAdmin)) {
      findings.push({
        key: `priv_esc:super_admin:${u.id}`,
        severity: "critical",
        category: "privilege_escalation",
        summary: `Super-admin granted to ${u.email ?? u.id}`,
        detail: `users.users.is_super_admin became true for ${u.id}`,
      });
    }
    if (old?.email && u.email && old.email.toLowerCase() !== u.email.toLowerCase()) {
      findings.push({
        key: `account_takeover:email_change:${u.id}:${u.email}`,
        severity: "high",
        category: "account_takeover",
        summary: `User email changed for ${u.id}`,
        detail: `${old.email} -> ${u.email}`,
      });
    }
  }
  return findings;
}

export function detectPrivilegeEscalations(
  prevMembers: PrivilegedMemberRow[],
  currMembers: PrivilegedMemberRow[],
  prevUsers: SuperAdminUserRow[],
  currUsers: SuperAdminUserRow[],
): SecurityFinding[] {
  return [
    ...detectMemberEscalations(prevMembers, currMembers),
    ...detectUserEscalations(prevUsers, currUsers),
  ];
}

export function detect5xxAlerts(
  newErrors: AppErrorRow[],
  spikeThreshold = 5,
): SecurityFinding[] {
  if (newErrors.length === 0) return [];
  const isSpike = newErrors.length >= spikeThreshold;
  const routes = [...new Set(newErrors.map((e) => `${e.method} ${e.route} (${e.statusCode})`))];
  return [
    {
      key: isSpike ? "http_5xx:spike" : `http_5xx:${newErrors[newErrors.length - 1].id}`,
      severity: isSpike ? "critical" : "high",
      category: "http_5xx",
      summary: isSpike
        ? `HTTP 5xx error spike (${newErrors.length} errors)`
        : `${newErrors.length} new HTTP 5xx server error${newErrors.length === 1 ? "" : "s"}`,
      detail: truncate(routes.slice(0, 6).join(", "), 220),
    },
  ];
}

function mapSingleTelemetryEvent(ev: SecurityTelemetryEvent): SecurityFinding | null {
  switch (ev.kind) {
    case "ip_spoofing":
      return {
        key: `ip_spoofing:${ev.ip}:${ev.path}`,
        severity: "high",
        category: "ip_spoofing",
        summary: `IP spoofing header detected from ${ev.ip}`,
        detail: `${ev.method} ${ev.path} — ${truncate(ev.detail, 180)}`,
      };
    case "session_ip_flip":
      return {
        key: `session_hijack:${ev.userId ?? ev.ip}`,
        severity: "critical",
        category: "session_hijack",
        summary: `Live session IP flip detected (${ev.userId ?? "unknown user"})`,
        detail: `${ev.method} ${ev.path} — ${truncate(ev.detail, 180)}`,
      };
    case "super_admin_probe":
      return {
        key: `probe:super_admin:${ev.ip}`,
        severity: "high",
        category: "probe",
        summary: `Unauthorized super-admin probe from ${ev.ip}`,
        detail: `${ev.method} ${ev.path} -> HTTP ${ev.statusCode ?? 403}`,
      };
    case "webhook_failure":
      return {
        key: `webhook_tampering:${ev.ip}:${ev.path}`,
        severity: "high",
        category: "webhook_tampering",
        summary: `Webhook signature/verification failure from ${ev.ip}`,
        detail: `${ev.method} ${ev.path} -> HTTP ${ev.statusCode ?? 400}`,
      };
    case "suspicious_probe":
      return {
        key: `probe:payload:${ev.ip}:${ev.path}`,
        severity: "medium",
        category: "probe",
        summary: `Suspicious injection/traversal probe from ${ev.ip}`,
        detail: `${ev.method} ${truncate(ev.path, 120)} — ${truncate(ev.detail, 120)}`,
      };
    default:
      return null;
  }
}

export function evaluateTelemetryEvents(
  events: SecurityTelemetryEvent[],
  bruteForceThreshold = 10,
): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  const authFailsByIp = new Map<string, SecurityTelemetryEvent[]>();

  for (const ev of events) {
    if (ev.kind === "auth_failure") {
      const list = authFailsByIp.get(ev.ip) ?? [];
      list.push(ev);
      authFailsByIp.set(ev.ip, list);
      continue;
    }
    const mapped = mapSingleTelemetryEvent(ev);
    if (mapped) findings.push(mapped);
  }

  for (const [ip, list] of authFailsByIp.entries()) {
    if (list.length >= bruteForceThreshold) {
      const samplePaths = [...new Set(list.map((e) => e.path))].slice(0, 4).join(", ");
      findings.push({
        key: `brute_force:${ip}`,
        severity: "critical",
        category: "brute_force",
        summary: `Auth brute-force / 401-403 burst from ${ip} (${list.length} attempts)`,
        detail: `Paths: ${samplePaths}`,
      });
    }
  }

  return findings;
}

const HIGH_RISK_SHELL_RE =
  /(ncat?\s|socat\s|\/dev\/tcp\/|mkfifo|base64\s+-d.*(sh|bash)|curl\s+.*\|\s*(sh|bash)|wget\s+.*\|\s*(sh|bash)|xmrig|minerd|chmod\s+\+x\s+\/tmp\/|ssh\s+-R|ngrok|cloudflared)/i;

const WATCHED_SHELL_COMMS = new Set([
  "bash",
  "sh",
  "dash",
  "zsh",
  "python",
  "python3",
  "perl",
  "ruby",
  "php",
  "curl",
  "wget",
  "nc",
  "ncat",
  "socat",
  "ssh",
]);

const EXPECTED_WORKSPACE_CMD_RE =
  /(pnpm\s+--filter\s+@workspace\/|tsx\s+\.\/src\/(file|db|perf|security)-monitor|vite|esbuild|eslint|tsc\s|ps\s+-eo\s+pid=)/i;

export function detectUnexpectedShellProcesses(
  prevPids: Set<number>,
  currProcesses: RunningProcessInfo[],
): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  for (const proc of currProcesses) {
    if (prevPids.has(proc.pid)) continue;
    if (EXPECTED_WORKSPACE_CMD_RE.test(proc.args)) continue;

    if (HIGH_RISK_SHELL_RE.test(proc.args)) {
      findings.push({
        key: `shell_exec:critical:${proc.pid}`,
        severity: "critical",
        category: "shell_execution",
        summary: `High-risk shell/script command executed (pid ${proc.pid}, ${proc.comm})`,
        detail: truncate(proc.args, 200),
      });
      continue;
    }

    if (WATCHED_SHELL_COMMS.has(proc.comm.toLowerCase())) {
      findings.push({
        key: `shell_exec:${proc.comm}:${proc.pid}`,
        severity: "high",
        category: "shell_execution",
        summary: `Unexpected shell/script process started (pid ${proc.pid}, ${proc.comm})`,
        detail: truncate(proc.args, 200),
      });
    }
  }
  return findings;
}

const EXPECTED_LOCAL_PORTS = new Set([80, 443, 8080, 25843, 5173, 5432]);
const EXPECTED_REMOTE_PORTS = new Set([443, 5432, 53]);

export function detectOutsideConnections(
  prevConnKeys: Set<string>,
  currConnections: ActiveTcpConnection[],
): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  for (const conn of currConnections) {
    if (conn.state !== "ESTABLISHED") continue;
    if (isPrivateOrLoopbackIp(conn.remoteIp) || conn.remoteIp === "0.0.0.0" || conn.remoteIp === "::") {
      continue;
    }
    const key = `${conn.localPort}->${conn.remoteIp}:${conn.remotePort}`;
    if (prevConnKeys.has(key)) continue;

    const isInboundAppPort = EXPECTED_LOCAL_PORTS.has(conn.localPort);
    const isUnusualPort = !EXPECTED_REMOTE_PORTS.has(conn.remotePort) && !isInboundAppPort;
    findings.push({
      key: `outside_conn:${key}`,
      severity: isUnusualPort ? "critical" : "medium",
      category: "outside_connection",
      summary: isUnusualPort
        ? `Unusual external TCP connection (${conn.remoteIp}:${conn.remotePort})`
        : `New outside connection (${conn.remoteIp}:${conn.remotePort} <-> :${conn.localPort})`,
      detail: `local=${conn.localIp}:${conn.localPort} <-> remote=${conn.remoteIp}:${conn.remotePort} (ESTABLISHED)`,
    });
  }
  return findings;
}

function decodeHexIpv4(hexIp: string): string {
  const bytes: number[] = [];
  for (let i = 6; i >= 0; i -= 2) {
    bytes.push(Number.parseInt(hexIp.slice(i, i + 2), 16));
  }
  return bytes.join(".");
}

export function parseProcNetTcpLines(content: string): ActiveTcpConnection[] {
  const results: ActiveTcpConnection[] = [];
  const lines = content.split("\n").slice(1);
  for (const line of lines) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 4) continue;
    const stateHex = cols[3];
    if (stateHex !== "01" && stateHex !== "0A") continue;
    const [localHexIp, localHexPort] = cols[1].split(":");
    const [remoteHexIp, remoteHexPort] = cols[2].split(":");
    if (!localHexIp || !localHexPort || !remoteHexIp || !remoteHexPort) continue;
    if (localHexIp.length !== 8 || remoteHexIp.length !== 8) continue;
    results.push({
      localIp: decodeHexIpv4(localHexIp),
      localPort: Number.parseInt(localHexPort, 16),
      remoteIp: decodeHexIpv4(remoteHexIp),
      remotePort: Number.parseInt(remoteHexPort, 16),
      state: stateHex === "01" ? "ESTABLISHED" : "LISTEN",
    });
  }
  return results;
}

function severityColor(findings: SecurityFinding[]): number {
  if (findings.some((f) => f.severity === "critical")) return 0xdc2626;
  if (findings.some((f) => f.severity === "high")) return 0xea580c;
  return 0xf59e0b;
}

export function buildSecurityAlertPayload(
  findings: SecurityFinding[],
  ctx: SecurityAlertContext,
): DiscordSecurityEmbedPayload {
  const maxSev = findings.some((f) => f.severity === "critical")
    ? "CRITICAL"
    : findings.some((f) => f.severity === "high")
      ? "HIGH"
      : "MEDIUM";
  const lines = findings
    .slice(0, 12)
    .map((f) => `- **[${f.severity.toUpperCase()} / ${f.category}]** ${f.summary}\n  ${f.detail}`);
  const extra = findings.length > 12 ? `\n…and ${findings.length - 12} more event(s)` : "";

  return {
    username: "etch. Security Monitor",
    embeds: [
      {
        title: `[${maxSev}] ${findings.length} security event${findings.length === 1 ? "" : "s"} detected`,
        description: truncate(`${lines.join("\n")}${extra}`, 3800),
        color: severityColor(findings),
        fields: [
          { name: "Environment", value: ctx.environment, inline: true },
          { name: "Host", value: truncate(ctx.host, 128), inline: true },
          { name: "Replit Account", value: truncate(ctx.replitAccount || "unknown", 128), inline: true },
          { name: "IPv4", value: truncate(ctx.ipv4 || "unavailable", 64), inline: true },
          { name: "IPv6", value: truncate(ctx.ipv6 || "unavailable", 64), inline: true },
          { name: "Events", value: String(findings.length), inline: true },
        ],
        footer: { text: "etch. Realtime Security Monitor -> #security" },
        timestamp: ctx.nowIso,
      },
    ],
  };
}
