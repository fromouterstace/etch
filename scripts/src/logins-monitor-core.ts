export interface LoginAlertContext {
  environment: string;
  host: string;
  nowIso: string;
  replitAccount?: string;
  ipv4?: string;
  ipv6?: string;
}

export interface DiscordLoginEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordLoginEmbedPayload {
  username: string;
  embeds: Array<{
    title: string;
    description: string;
    color: number;
    fields: DiscordLoginEmbedField[];
    footer: { text: string };
    timestamp: string;
  }>;
}

export interface ActiveSessionInfo {
  sid: string;
  userId: string;
  email: string | null;
  name: string | null;
  expireIso: string;
}

export interface AuthActivityEvent {
  kind: "login" | "logout";
  source: "session" | "http";
  userId: string;
  email: string | null;
  name: string | null;
  provider: string;
  ip?: string;
  path?: string;
  sidPreview?: string;
}

export interface LiveHttpAuthEvent {
  ts: string;
  kind: "login" | "logout";
  ip: string;
  path: string;
  userId?: string;
  email?: string;
  provider?: string;
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 3)}...`;
}

export function detectProviderFromUserId(userId: string, pathHint?: string): string {
  if (userId.startsWith("google:") || pathHint?.includes("google")) return "Google";
  if (userId.startsWith("microsoft:") || pathHint?.includes("microsoft")) return "Microsoft";
  return "Standard";
}

export function diffSessionLoginsAndLogouts(
  prev: Map<string, ActiveSessionInfo>,
  curr: Map<string, ActiveSessionInfo>,
): AuthActivityEvent[] {
  const events: AuthActivityEvent[] = [];

  for (const [sid, session] of curr.entries()) {
    if (!prev.has(sid)) {
      events.push({
        kind: "login",
        source: "session",
        userId: session.userId,
        email: session.email,
        name: session.name,
        provider: detectProviderFromUserId(session.userId),
        sidPreview: sid.slice(0, 8),
      });
    }
  }

  for (const [sid, session] of prev.entries()) {
    if (!curr.has(sid)) {
      events.push({
        kind: "logout",
        source: "session",
        userId: session.userId,
        email: session.email,
        name: session.name,
        provider: detectProviderFromUserId(session.userId),
        sidPreview: sid.slice(0, 8),
      });
    }
  }

  return events;
}

export function mapHttpAuthEvents(raw: LiveHttpAuthEvent[]): AuthActivityEvent[] {
  return raw.map((ev) => ({
    kind: ev.kind,
    source: "http",
    userId: ev.userId || "unknown",
    email: ev.email ?? null,
    name: null,
    provider: ev.provider || detectProviderFromUserId(ev.userId || "", ev.path),
    ip: ev.ip,
    path: ev.path,
  }));
}

function formatEventLine(ev: AuthActivityEvent): string {
  const badge = ev.kind === "login" ? "[LOGIN]" : "[LOGOUT]";
  const who = ev.name && ev.email
    ? `${ev.name} (${ev.email})`
    : (ev.email ?? ev.name ?? ev.userId);
  const extras: string[] = [ev.provider];
  if (ev.ip) extras.push(`ip=${ev.ip}`);
  if (ev.sidPreview) extras.push(`sid=${ev.sidPreview}…`);
  return `- **${badge}** ${truncate(who, 120)} — ${extras.join(" | ")}`;
}

export function buildLoginActivityPayload(
  events: AuthActivityEvent[],
  activeSessionCount: number,
  ctx: LoginAlertContext,
): DiscordLoginEmbedPayload {
  const logins = events.filter((e) => e.kind === "login").length;
  const logouts = events.filter((e) => e.kind === "logout").length;
  const parts: string[] = [];
  if (logins > 0) parts.push(`${logins} Login${logins === 1 ? "" : "s"}`);
  if (logouts > 0) parts.push(`${logouts} Logout${logouts === 1 ? "" : "s"}`);
  const title = parts.length > 0 ? `[AUTH] ${parts.join(" / ")}` : "[AUTH] Session Activity";

  const lines = events.slice(0, 14).map(formatEventLine);
  const extra = events.length > 14 ? `\n…and ${events.length - 14} more event(s)` : "";
  const color = logins > 0 && logouts === 0 ? 0x16a34a : logouts > 0 && logins === 0 ? 0x64748b : 0x2563eb;

  return {
    username: "etch. Logins Monitor",
    embeds: [
      {
        title,
        description: truncate(`${lines.join("\n")}${extra}` || "No auth events.", 3800),
        color,
        fields: [
          { name: "Active Sessions", value: String(activeSessionCount), inline: true },
          { name: "Environment", value: ctx.environment, inline: true },
          { name: "Host", value: truncate(ctx.host, 128), inline: true },
          { name: "Replit Account", value: truncate(ctx.replitAccount || "unknown", 128), inline: true },
          { name: "IPv4", value: truncate(ctx.ipv4 || "unavailable", 64), inline: true },
          { name: "IPv6", value: truncate(ctx.ipv6 || "unavailable", 64), inline: true },
        ],
        footer: { text: "etch. User Logins & Logouts Monitor -> #logins" },
        timestamp: ctx.nowIso,
      },
    ],
  };
}
