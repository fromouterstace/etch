import os from "node:os";
import { Pool } from "pg";
import {
  buildNewSignupsAlertPayload,
  diffNewOrganizations,
  diffNewUsers,
  type DiscordNewEmbedPayload,
  type OrgSignupRow,
  type SignupRunningCounts,
  type UserSignupRow,
} from "./new-signups-monitor-core.js";
import { logSentEvents } from "./monitor-event-log.js";
import { resolveMonitorActorContext } from "./monitor-context.js";

const POLL_MS = Math.max(
  3000,
  Number(process.env.NEW_SIGNUPS_MONITOR_POLL_MS ?? 5000) || 5000,
);
const ENVIRONMENT =
  process.env.REPLIT_DEPLOYMENT === "1"
    ? "production"
    : process.env.NODE_ENV || "development";
const HOST_LABEL =
  process.env.REPLIT_DEV_DOMAIN || os.hostname() || "replit-workspace";

function getWebhookUrl(): string | null {
  const url = process.env.DISCORD_NEW_CHANNEL_WEBHOOK?.trim();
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

async function postToDiscord(url: string, payload: DiscordNewEmbedPayload): Promise<void> {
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
    throw new Error(`Discord #new alert failed (HTTP ${res.status}): ${detail}`);
  }
}

interface SignupsSnapshot {
  users: UserSignupRow[];
  orgs: OrgSignupRow[];
  todayUsers: number;
  todayOrgs: number;
}

async function captureSignupsSnapshot(pool: Pool): Promise<SignupsSnapshot> {
  const [usersRes, orgsRes, todayRes] = await Promise.all([
    pool.query<{
      id: string;
      email: string | null;
      first_name: string | null;
      last_name: string | null;
      created_at: string;
    }>(`
      SELECT id, email, first_name, last_name, created_at::text
      FROM users.users
      ORDER BY created_at ASC
    `),
    pool.query<{
      id: number;
      name: string;
      slug: string;
      plan_tier: string;
      status: string;
      owner_email_domain: string | null;
      created_at: string;
    }>(`
      SELECT id, name, slug, plan_tier, status, owner_email_domain, created_at::text
      FROM tenants.organizations
      ORDER BY id ASC
    `),
    pool.query<{ today_users: string; today_orgs: string }>(`
      SELECT
        (SELECT COUNT(*) FROM users.users WHERE created_at >= now() - interval '24 hours')::text AS today_users,
        (SELECT COUNT(*) FROM tenants.organizations WHERE created_at >= now() - interval '24 hours')::text AS today_orgs
    `),
  ]);

  return {
    users: usersRes.rows.map((r) => ({
      id: r.id,
      email: r.email,
      firstName: r.first_name,
      lastName: r.last_name,
      createdAt: r.created_at,
    })),
    orgs: orgsRes.rows.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      planTier: r.plan_tier,
      status: r.status,
      ownerEmailDomain: r.owner_email_domain,
      createdAt: r.created_at,
    })),
    todayUsers: Number(todayRes.rows[0]?.today_users) || 0,
    todayOrgs: Number(todayRes.rows[0]?.today_orgs) || 0,
  };
}

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error("DATABASE_URL is required for new-signups-monitor.");
  }
  return new Pool({ connectionString, max: 2, idleTimeoutMillis: 30000 });
}

async function sendTestAlert(pool: Pool): Promise<void> {
  const url = getWebhookUrl();
  if (!url) {
    throw new Error("Missing DISCORD_NEW_CHANNEL_WEBHOOK in Replit Secrets.");
  }
  const [snap, actor] = await Promise.all([
    captureSignupsSnapshot(pool),
    resolveMonitorActorContext(),
  ]);
  const counts: SignupRunningCounts = {
    sessionNewUsers: 0,
    sessionNewOrgs: 0,
    totalUsers: snap.users.length,
    totalOrgs: snap.orgs.length,
    todayUsers: snap.todayUsers,
    todayOrgs: snap.todayOrgs,
  };
  const payload = buildNewSignupsAlertPayload([], [], counts, {
    environment: ENVIRONMENT,
    host: HOST_LABEL,
    nowIso: new Date().toISOString(),
    ...actor,
  });
  payload.embeds[0].title = "[TEST] etch. New Users & Orgs Monitor connected to #new";
  payload.embeds[0].color = 0x2563eb;
  payload.embeds[0].description =
    "Realtime new-user and new-organization monitoring with running totals is live for **#new**.";
  await postToDiscord(url, payload);
  console.log("PASS  Sent test alert to Discord #new.");
}

async function runDaemon(pool: Pool): Promise<void> {
  const webhookUrl = getWebhookUrl();
  if (!webhookUrl) {
    console.warn(
      "[new-signups-monitor] DISCORD_NEW_CHANNEL_WEBHOOK is not set in Replit Secrets; standing by.",
    );
    await new Promise(() => {});
    return;
  }

  const initial = await captureSignupsSnapshot(pool);
  let seenUserIds = new Set(initial.users.map((u) => u.id));
  let seenOrgIds = new Set(initial.orgs.map((o) => o.id));
  let sessionNewUsers = 0;
  let sessionNewOrgs = 0;
  let polling = false;

  const pollOnce = async () => {
    if (polling) return;
    polling = true;
    try {
      const next = await captureSignupsSnapshot(pool);
      const newUsers = diffNewUsers(seenUserIds, next.users);
      const newOrgs = diffNewOrganizations(seenOrgIds, next.orgs);

      if (newUsers.length > 0 || newOrgs.length > 0) {
        sessionNewUsers += newUsers.length;
        sessionNewOrgs += newOrgs.length;
        const actor = await resolveMonitorActorContext();
        const counts: SignupRunningCounts = {
          sessionNewUsers,
          sessionNewOrgs,
          totalUsers: next.users.length,
          totalOrgs: next.orgs.length,
          todayUsers: next.todayUsers,
          todayOrgs: next.todayOrgs,
        };
        const payload = buildNewSignupsAlertPayload(newUsers, newOrgs, counts, {
          environment: ENVIRONMENT,
          host: HOST_LABEL,
          nowIso: new Date().toISOString(),
          ...actor,
        });
        await postToDiscord(webhookUrl, payload);
        logSentEvents("new-signups-monitor", "#new", [
          ...newUsers.map((u) => ({ what: "new user account", initiatedBy: `user ${u.email ?? u.id}` })),
          ...newOrgs.map((o) => ({
            what: `new organization "${o.name}" (${o.planTier})`,
            initiatedBy: `owner at ${o.ownerEmailDomain ?? "unknown domain"}`,
          })),
        ]);
      }

      seenUserIds = new Set(next.users.map((u) => u.id));
      seenOrgIds = new Set(next.orgs.map((o) => o.id));
    } catch (err) {
      console.error("[new-signups-monitor] Poll error:", err);
    } finally {
      polling = false;
    }
  };

  const timer = setInterval(() => {
    void pollOnce();
  }, POLL_MS);

  console.log(
    `[new-signups-monitor] Tracking ${initial.users.length} users & ${initial.orgs.length} organizations (poll=${POLL_MS}ms) -> Discord #new`,
  );

  const shutdown = () => {
    clearInterval(timer);
    void pool.end().finally(() => {
      console.log("[new-signups-monitor] Stopped.");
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
      const snap = await captureSignupsSnapshot(pool);
      console.log(
        `[new-signups-monitor] Snapshot ok: totalUsers=${snap.users.length} (24h=${snap.todayUsers}), totalOrgs=${snap.orgs.length} (24h=${snap.todayOrgs})`,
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
  console.error("[new-signups-monitor] Fatal error:", err);
  process.exit(1);
});
