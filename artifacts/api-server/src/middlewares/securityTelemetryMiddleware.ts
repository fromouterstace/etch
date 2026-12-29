import fs from "node:fs";
import type { NextFunction, Request, Response } from "express";

const TELEMETRY_LOG_PATH =
  process.env.SECURITY_TELEMETRY_LOG_PATH || "/tmp/etch-security-events.jsonl";
const AUTH_EVENTS_LOG_PATH =
  process.env.AUTH_TELEMETRY_LOG_PATH || "/tmp/etch-auth-events.jsonl";
const SESSION_IP_CACHE_LIMIT = 2000;
const sessionIpMap = new Map<string, string>();

const AUTH_LOGIN_CALLBACK_PATHS = new Set([
  "/api/auth/google/callback",
  "/api/auth/microsoft/callback",
  "/api/callback",
]);

function appendAuthEvent(event: {
  ts: string;
  kind: "login" | "logout";
  ip: string;
  path: string;
  userId?: string;
  email?: string;
}): void {
  fs.appendFile(AUTH_EVENTS_LOG_PATH, `${JSON.stringify(event)}\n`, () => {
    // Non-blocking best-effort auth telemetry
  });
}

const SUSPICIOUS_PAYLOAD_RE =
  /(\.\.%2f|\.\.\/|<script|union\s+select|information_schema|sleep\(\d+\)|benchmark\(|\/etc\/passwd)/i;

interface SecurityTelemetryRecord {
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

function appendSecurityEvent(event: SecurityTelemetryRecord): void {
  const line = `${JSON.stringify(event)}\n`;
  fs.appendFile(TELEMETRY_LOG_PATH, line, () => {
    // Non-blocking best-effort telemetry log
  });
}

function readHeader(req: Request, name: string): string {
  const val = req.headers[name];
  return (Array.isArray(val) ? val.join(",") : val ?? "").trim();
}

function isPrivateOrLoopback(ip: string): boolean {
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

const ALT_IP_HEADERS = ["x-real-ip", "x-client-ip", "x-originating-ip", "true-client-ip"] as const;

function detectXffSpoofing(req: Request, xff: string): string | null {
  const parts = xff.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length > 5) return `Excessive X-Forwarded-For hops (${parts.length})`;
  if (parts.length >= 2 && isPrivateOrLoopback(parts[0])) {
    return `Private/loopback origin IP in X-Forwarded-For (${parts[0]})`;
  }
  if (parts.some((p) => /[\r\n;'"<>]/.test(p))) {
    return "Malformed characters in X-Forwarded-For";
  }
  const primary = parts[0];
  for (const h of ALT_IP_HEADERS) {
    const alt = readHeader(req, h);
    if (alt && alt !== primary) {
      return `Conflicting IP headers (x-forwarded-for=${primary} vs ${h}=${alt})`;
    }
  }
  return null;
}

export function detectSpoofingHeader(req: Request): string | null {
  const xff = readHeader(req, "x-forwarded-for");
  if (xff) {
    const reason = detectXffSpoofing(req, xff);
    if (reason) return reason;
  }
  const xfHost = readHeader(req, "x-forwarded-host");
  if (xfHost && /[\r\n\s@]/.test(xfHost)) {
    return "Suspicious x-forwarded-host header";
  }
  return null;
}

function resolveClientIp(req: Request): string {
  const xff = readHeader(req, "x-forwarded-for");
  if (xff) return xff.split(",")[0].trim() || "unknown";
  return req.ip || req.socket?.remoteAddress || "unknown";
}

function trackSessionIp(req: Request, ip: string, nowIso: string): void {
  const sid = typeof req.cookies?.sid === "string" ? req.cookies.sid : null;
  if (!sid || ip === "unknown") return;
  const prevIp = sessionIpMap.get(sid);
  if (prevIp && prevIp !== ip) {
    appendSecurityEvent({
      ts: nowIso,
      kind: "session_ip_flip",
      ip,
      method: req.method,
      path: req.path,
      userId: req.user?.id,
      detail: `Session cookie switched IP ${prevIp} -> ${ip}`,
    });
  }
  if (sessionIpMap.size >= SESSION_IP_CACHE_LIMIT) {
    const oldest = sessionIpMap.keys().next().value;
    if (oldest) sessionIpMap.delete(oldest);
  }
  sessionIpMap.set(sid, ip);
}

function recordAuthCallbackEvent(req: Request, status: number, ip: string): void {
  if (status >= 400) return;
  if (AUTH_LOGIN_CALLBACK_PATHS.has(req.path)) {
    appendAuthEvent({
      ts: new Date().toISOString(),
      kind: "login",
      ip,
      path: req.path,
      userId: req.user?.id,
      email: req.user?.email ?? undefined,
    });
  } else if (req.path === "/api/logout" || req.path === "/api/auth/logout") {
    appendAuthEvent({
      ts: new Date().toISOString(),
      kind: "logout",
      ip,
      path: req.path,
      userId: req.user?.id,
      email: req.user?.email ?? undefined,
    });
  }
}

function recordSecurityResponseEvent(req: Request, status: number, ip: string): void {
  const isWebhook =
    req.path === "/api/stripe/webhook" || req.path.startsWith("/api/webhooks/payments/");
  if (isWebhook && status >= 400) {
    appendSecurityEvent({
      ts: new Date().toISOString(),
      kind: "webhook_failure",
      ip,
      method: req.method,
      path: req.path,
      statusCode: status,
      detail: `Webhook rejected with HTTP ${status}`,
    });
    return;
  }
  if (status !== 401 && status !== 403) return;
  const isSuperAdmin = req.path.startsWith("/api/super-admin");
  appendSecurityEvent({
    ts: new Date().toISOString(),
    kind: isSuperAdmin ? "super_admin_probe" : "auth_failure",
    ip,
    method: req.method,
    path: req.path,
    statusCode: status,
    userId: isSuperAdmin ? req.user?.id : undefined,
    detail: isSuperAdmin
      ? `Unauthorized super-admin access attempt (HTTP ${status})`
      : `Auth failure HTTP ${status}`,
  });
}

export function securityTelemetryMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const nowIso = new Date().toISOString();
  const ip = resolveClientIp(req);

  const spoofReason = detectSpoofingHeader(req);
  if (spoofReason) {
    appendSecurityEvent({
      ts: nowIso,
      kind: "ip_spoofing",
      ip,
      method: req.method,
      path: req.path,
      detail: spoofReason,
    });
  }

  if (SUSPICIOUS_PAYLOAD_RE.test(req.originalUrl || req.url || "")) {
    appendSecurityEvent({
      ts: nowIso,
      kind: "suspicious_probe",
      ip,
      method: req.method,
      path: req.path,
      detail: "Matched injection/traversal pattern in URL",
    });
  }

  res.on("finish", () => {
    trackSessionIp(req, ip, new Date().toISOString());
    recordAuthCallbackEvent(req, res.statusCode, ip);
    recordSecurityResponseEvent(req, res.statusCode, ip);
  });

  next();
}
