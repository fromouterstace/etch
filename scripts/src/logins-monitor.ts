import fs from "node:fs";
import os from "node:os";
import { Pool } from "pg";
import {
  buildLoginActivityPayload,
  diffSessionLoginsAndLogouts,
  mapHttpAuthEvents,
  type ActiveSessionInfo,
  type DiscordLoginEmbedPayload,
  type LiveHttpAuthEvent,
} from "./logins-monitor-core.js";
import { logSentEvents } from "./monitor-event-log.js";
import { resolveMonitorActorContext } from "./monitor-context.js";

const POLL_MS = Math.max(
  3000,
  Number(process.env.LOGINS_MONITOR_POLL_MS ?? 5000) || 5000,
);
const AUTH_EVENTS_LOG_PATH =
  process.env.AUTH_TELEMETRY_LOG_PATH || "/tmp/etch-auth-events.jsonl";
const ENVIRONMENT =
  process.env.REPLIT_DEPLOYMENT === "1"
    ? "production"
    : process.env.NODE_ENV || "development";
const HOST_LABEL =
  process.env.REPLIT_DEV_DOMAIN || os.hostname() || "replit-workspace";

function getWebhookUrl(): string | null {
  const url = process.env.DISCORD_LOGINS_CHANNEL_WEBHOOK?.trim();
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

async function postToDiscord(url: string, payload: DiscordLoginEmbedPayload): Promise<void> {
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
    throw new Error(`Discord #logins alert failed (HTTP ${res.status}): ${detail}`);
  }
}

function readStr(obj: Record<string, unknown> | null, key: string): string | null {
  const val = obj?.[key];
  return typeof val === "string" && val.length > 0 ? val : null;
}

function extractSessionInfo(
  sid: string,
  expireIso: string,
  rawSess: unknown,
  userById: Map<string, { email: string | null; name: string | null }>,
): ActiveSessionInfo | null {
  if (!rawSess || typeof rawSess !== "object") return null;
  const obj = rawSess as Record<string, unknown>;
  const userObj = (obj.user ?? obj.authUser ?? null) as Record<string, unknown> | null;
  const userId = readStr(obj, "userId") ?? readStr(userObj, "id") ?? readStr(userObj, "sub");
  if (!userId) return null;
  const lookup = userById.get(userId);
  const email = readStr(userObj, "email") ?? lookup?.email ?? null;
  const name = lookup?.name ?? null;
  return { sid, userId, email, name, expireIso };
}

async function captureActiveSessions(pool: Pool): Promise<Map<string, ActiveSessionInfo>> {
  const [sessRes, usersRes] = await Promise.all([
    pool.query<{ sid: string; sess: unknown; expire: string }>(`
      SELECT sid, sess, expire::text
      FROM public.sessions
      WHERE expire > now()
    `),
    pool.query<{ id: string; email: string | null; first_name: string | null; last_name: string | null }>(`
      SELECT id, email, first_name, last_name
      FROM users.users
    `),
  ]);

  const userById = new Map<string, { email: string | null; name: string | null }>();
  for (const u of usersRes.rows) {
    const fullName = [u.first_name, u.last_name].filter(Boolean).join(" ").trim();
    userById.set(u.id, { email: u.email, name: fullName || null });
  }

  const sessions = new Map<string, ActiveSessionInfo>();
  for (const row of sessRes.rows) {
    const info = extractSessionInfo(row.sid, row.expire, row.sess, userById);
    if (info) sessions.set(row.sid, info);
  }
  return sessions;
}

class AuthLogTailer {
  private offset = 0;

  constructor(private readonly filePath: string) {
    try {
      if (fs.existsSync(filePath)) this.offset = fs.statSync(filePath).size;
    } catch {
      this.offset = 0;
    }
  }

  readNewEvents(): LiveHttpAuthEvent[] {
    try {
      if (!fs.existsSync(this.filePath)) return [];
      const stat = fs.statSync(this.filePath);
      if (stat.size < this.offset) this.offset = 0;
      if (stat.size === this.offset) return [];

      const length = Math.min(stat.size - this.offset, 256 * 1024);
      const buf = Buffer.alloc(length);
      const fd = fs.openSync(this.filePath, "r");
      try {
        fs.readSync(fd, buf, 0, length, this.offset);
      } finally {
        fs.closeSync(fd);
      }
      this.offset += length;

      const out: LiveHttpAuthEvent[] = [];
      for (const line of buf.toString("utf8").split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          out.push(JSON.parse(trimmed) as LiveHttpAuthEvent);
        } catch {
          // Ignore partial line
        }
      }
      return out;
    } catch {
      return [];
    }
  }
}

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error("DATABASE_URL is required for logins-monitor.");
  }
  return new Pool({ connectionString, max: 2, idleTimeoutMillis: 30000 });
}

async function sendTestAlert(pool: Pool): Promise<void> {
  const url = getWebhookUrl();
  if (!url) {
    throw new Error("Missing DISCORD_LOGINS_CHANNEL_WEBHOOK in Replit Secrets.");
  }
  const [sessions, actor] = await Promise.all([
    captureActiveSessions(pool),
    resolveMonitorActorContext(),
  ]);
  const payload = buildLoginActivityPayload([], sessions.size, {
    environment: ENVIRONMENT,
    host: HOST_LABEL,
    nowIso: new Date().toISOString(),
    ...actor,
  });
  payload.embeds[0].title = "[TEST] etch. Logins Monitor connected to #logins";
  payload.embeds[0].color = 0x2563eb;
  payload.embeds[0].description = [
    "Realtime user login & logout monitoring is live for **#logins**.",
    `**Currently active sessions:** ${sessions.size}`,
    "**Sources:** PostgreSQL `public.sessions` creation/removal + live HTTP OAuth callbacks & `/api/logout` events (with IP & provider).",
  ].join("\n");
  await postToDiscord(url, payload);
  console.log("PASS  Sent test alert to Discord #logins.");
}

async function runDaemon(pool: Pool): Promise<void> {
  const webhookUrl = getWebhookUrl();
  if (!webhookUrl) {
    console.warn(
      "[logins-monitor] DISCORD_LOGINS_CHANNEL_WEBHOOK is not set in Replit Secrets; standing by.",
    );
    await new Promise(() => {});
    return;
  }

  let prevSessions = await captureActiveSessions(pool);
  const tailer = new AuthLogTailer(AUTH_EVENTS_LOG_PATH);
  let polling = false;

  const pollOnce = async () => {
    if (polling) return;
    polling = true;
    try {
      const nextSessions = await captureActiveSessions(pool);
      const sessionEvents = diffSessionLoginsAndLogouts(prevSessions, nextSessions);
      const httpEvents = mapHttpAuthEvents(tailer.readNewEvents());
      prevSessions = nextSessions;

      // Prefer session-level events when both fire in the same tick; include HTTP events that carry IP detail
      const combined = sessionEvents.length > 0 ? sessionEvents : httpEvents;
      if (combined.length > 0) {
        const actor = await resolveMonitorActorContext();
        const payload = buildLoginActivityPayload(combined, nextSessions.size, {
          environment: ENVIRONMENT,
          host: HOST_LABEL,
          nowIso: new Date().toISOString(),
          ...actor,
        });
        await postToDiscord(webhookUrl, payload);
        logSentEvents(
          "logins-monitor",
          "#logins",
          combined.map((e) => ({
            what: `${e.kind} via ${e.provider} (seen in ${e.source === "http" ? `request ${e.path ?? ""}` : "session table"})`,
            initiatedBy: `user ${e.email ?? e.userId}`,
          })),
        );
      }
    } catch (err) {
      console.error("[logins-monitor] Poll error:", err);
    } finally {
      polling = false;
    }
  };

  const timer = setInterval(() => {
    void pollOnce();
  }, POLL_MS);

  console.log(
    `[logins-monitor] Watching ${prevSessions.size} active sessions + live auth callbacks/logouts (poll=${POLL_MS}ms) -> Discord #logins`,
  );

  const shutdown = () => {
    clearInterval(timer);
    void pool.end().finally(() => {
      console.log("[logins-monitor] Stopped.");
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
      const sessions = await captureActiveSessions(pool);
      console.log(`[logins-monitor] Snapshot ok: activeSessions=${sessions.size}`);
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
  console.error("[logins-monitor] Fatal error:", err);
  process.exit(1);
});
