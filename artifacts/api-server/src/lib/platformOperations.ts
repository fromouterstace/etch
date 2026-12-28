import { createHash } from "node:crypto";
import { and, desc, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import {
  db,
  organizationsTable,
  platformAnnouncementsTable,
  platformApplicationErrorsTable,
  userActivityEventsTable,
  usersTable,
} from "@workspace/db";
import { logger } from "./logger";
import { computeActiveUserMetrics, formatUtcDate, isSyntheticTestUserId } from "./superAdmin";

export const PROCESS_STARTED_AT = new Date();

export type FeatureFlagScope = "global" | "organization" | "user";

export interface FeatureFlagRule {
  flagKey: string;
  scopeType: FeatureFlagScope;
  organizationId: number | null;
  userId: string | null;
  enabled: boolean;
  killSwitch: boolean;
  rolloutPercent: number;
}

export interface FeatureFlagEvaluation {
  flagKey: string;
  enabled: boolean;
  reason: "kill_switch" | "user_rule" | "organization_rule" | "global_rule" | "rollout_excluded" | "not_configured";
  matchedScope: FeatureFlagScope | null;
  bucket: number | null;
}

export function buildFeatureFlagScopeKey(
  scopeType: FeatureFlagScope,
  organizationId: number | null,
  userId: string | null,
): string {
  if (scopeType === "global") return "global";
  if (scopeType === "organization") return `org:${organizationId}`;
  return `user:${userId}`;
}

export function computeRolloutBucket(flagKey: string, subjectKey: string): number {
  const digest = createHash("sha256").update(`${flagKey}:${subjectKey}`).digest();
  return digest.readUInt32BE(0) % 100;
}

function findScopedRule(
  rules: FeatureFlagRule[],
  flagKey: string,
  userId: string | null,
  organizationId: number | null,
): FeatureFlagRule | null {
  const matching = rules.filter((rule) => rule.flagKey === flagKey);
  const userRule = userId ? matching.find((r) => r.scopeType === "user" && r.userId === userId) : undefined;
  if (userRule) return userRule;
  const orgRule = organizationId != null
    ? matching.find((r) => r.scopeType === "organization" && r.organizationId === organizationId)
    : undefined;
  if (orgRule) return orgRule;
  return matching.find((r) => r.scopeType === "global") ?? null;
}

function hasKillSwitch(
  rules: FeatureFlagRule[],
  flagKey: string,
  userId: string | null,
  organizationId: number | null,
): boolean {
  return rules.some((rule) => {
    if (rule.flagKey !== flagKey || !rule.killSwitch) return false;
    if (rule.scopeType === "global") return true;
    if (rule.scopeType === "organization") return organizationId != null && rule.organizationId === organizationId;
    return userId != null && rule.userId === userId;
  });
}

export function evaluateFeatureFlag(input: {
  flagKey: string;
  userId?: string | null;
  organizationId?: number | null;
  rules: FeatureFlagRule[];
}): FeatureFlagEvaluation {
  const userId = input.userId ?? null;
  const organizationId = input.organizationId ?? null;
  if (hasKillSwitch(input.rules, input.flagKey, userId, organizationId)) {
    return { flagKey: input.flagKey, enabled: false, reason: "kill_switch", matchedScope: null, bucket: null };
  }
  const rule = findScopedRule(input.rules, input.flagKey, userId, organizationId);
  if (!rule) {
    return { flagKey: input.flagKey, enabled: false, reason: "not_configured", matchedScope: null, bucket: null };
  }
  const scopeReason = rule.scopeType === "user"
    ? "user_rule"
    : rule.scopeType === "organization"
      ? "organization_rule"
      : "global_rule";
  if (!rule.enabled || rule.rolloutPercent <= 0) {
    return { flagKey: input.flagKey, enabled: false, reason: scopeReason, matchedScope: rule.scopeType, bucket: null };
  }
  if (rule.rolloutPercent >= 100) {
    return { flagKey: input.flagKey, enabled: true, reason: scopeReason, matchedScope: rule.scopeType, bucket: null };
  }
  const subject = userId ?? (organizationId != null ? `org:${organizationId}` : "anonymous");
  const bucket = computeRolloutBucket(input.flagKey, subject);
  return {
    flagKey: input.flagKey,
    enabled: bucket < rule.rolloutPercent,
    reason: bucket < rule.rolloutPercent ? scopeReason : "rollout_excluded",
    matchedScope: rule.scopeType,
    bucket,
  };
}

export async function recordApplicationError(input: {
  requestId: string;
  method: string;
  route: string;
  statusCode: number;
}): Promise<void> {
  if (input.statusCode < 500 || input.statusCode > 599) return;
  try {
    await db.insert(platformApplicationErrorsTable).values({
      requestId: input.requestId.slice(0, 120),
      method: input.method.slice(0, 16),
      route: input.route.split("?")[0]!.slice(0, 200),
      statusCode: input.statusCode,
    });
  } catch {
    logger.warn(
      {
        requestId: input.requestId.slice(0, 120),
        method: input.method.slice(0, 16),
        route: input.route.split("?")[0]!.slice(0, 200),
        statusCode: input.statusCode,
      },
      "Could not persist application error telemetry",
    );
  }
}

export async function listActiveAnnouncements(now: Date = new Date()) {
  const rows = await db
    .select()
    .from(platformAnnouncementsTable)
    .where(
      and(
        eq(platformAnnouncementsTable.active, true),
        lte(platformAnnouncementsTable.startsAt, now),
        or(isNull(platformAnnouncementsTable.endsAt), gte(platformAnnouncementsTable.endsAt, now)),
      ),
    )
    .orderBy(desc(platformAnnouncementsTable.createdAt))
    .limit(10);

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    message: row.message,
    severity: row.severity as "info" | "warning" | "critical",
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt?.toISOString() ?? null,
  }));
}

async function queryStripeRevenueAndChurn(windowStartUnix: number) {
  try {
    const [revRes, churnRes] = await Promise.all([
      db.execute(sql`
        SELECT
          coalesce(sum(amount_paid), 0)::bigint AS paid_cents,
          count(*)::int AS paid_invoice_count
        FROM stripe.invoices
        WHERE paid = true AND created >= ${windowStartUnix}
      `),
      db.execute(sql`
        SELECT
          count(*) FILTER (WHERE status = 'canceled' AND coalesce(canceled_at, ended_at, created) >= ${windowStartUnix})::int AS canceled_in_range,
          count(*) FILTER (WHERE status IN ('active', 'trialing', 'past_due'))::int AS active_subscriptions
        FROM stripe.subscriptions
      `),
    ]);
    const revRow = revRes.rows[0] as Record<string, unknown> | undefined;
    const churnRow = churnRes.rows[0] as Record<string, unknown> | undefined;
    return {
      stripeDataAvailable: true,
      collectedRevenueCents: Number(revRow?.paid_cents ?? 0),
      paidInvoiceCount: Number(revRow?.paid_invoice_count ?? 0),
      canceledSubscriptionsInRange: Number(churnRow?.canceled_in_range ?? 0),
      activeSubscriptions: Number(churnRow?.active_subscriptions ?? 0),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/relation "stripe\.(invoices|subscriptions)" does not exist/i.test(message)) {
      return {
        stripeDataAvailable: false,
        collectedRevenueCents: 0,
        paidInvoiceCount: 0,
        canceledSubscriptionsInRange: 0,
        activeSubscriptions: 0,
      };
    }
    throw error;
  }
}

export async function getPlatformOperationalMetrics(rangeDays: 7 | 30 | 90, now: Date = new Date()) {
  const windowStart = new Date(now.getTime() - rangeDays * 24 * 60 * 60 * 1000);
  const windowStartDate = formatUtcDate(windowStart);
  const activityCutoff = formatUtcDate(new Date(now.getTime() - Math.max(rangeDays, 30) * 24 * 60 * 60 * 1000));
  const windowStartUnix = Math.floor(windowStart.getTime() / 1000);

  const [orgSignups, userSignups, suspendedOrgs, activityRows, stripeMetrics, errorSummary, recentErrors] = await Promise.all([
    db.select({ count: sql<number>`count(*)::int` }).from(organizationsTable).where(gte(organizationsTable.createdAt, windowStart)),
    db.select({ count: sql<number>`count(*)::int` }).from(usersTable).where(gte(usersTable.createdAt, windowStart)),
    db.select({ count: sql<number>`count(*)::int` }).from(organizationsTable).where(eq(organizationsTable.status, "suspended")),
    db.select({
      organizationId: userActivityEventsTable.organizationId,
      userId: userActivityEventsTable.userId,
      activityDate: userActivityEventsTable.activityDate,
    }).from(userActivityEventsTable).where(gte(userActivityEventsTable.activityDate, activityCutoff)),
    queryStripeRevenueAndChurn(windowStartUnix),
    db.select({
      route: platformApplicationErrorsTable.route,
      count: sql<number>`count(*)::int`,
    })
      .from(platformApplicationErrorsTable)
      .where(gte(platformApplicationErrorsTable.createdAt, windowStart))
      .groupBy(platformApplicationErrorsTable.route)
      .orderBy(desc(sql`count(*)`))
      .limit(10),
    db.select()
      .from(platformApplicationErrorsTable)
      .where(gte(platformApplicationErrorsTable.createdAt, windowStart))
      .orderBy(desc(platformApplicationErrorsTable.createdAt))
      .limit(20),
  ]);

  const active = computeActiveUserMetrics(activityRows, now);
  const activeInRange = new Set(
    activityRows
      .filter((row) => !isSyntheticTestUserId(row.userId) && row.activityDate >= windowStartDate)
      .map((row) => row.userId),
  ).size;
  const totalErrors = errorSummary.reduce((sum, row) => sum + Number(row.count), 0);

  return {
    rangeDays,
    windowStart: windowStart.toISOString(),
    windowEnd: now.toISOString(),
    signups: {
      organizations: Number(orgSignups[0]?.count ?? 0),
      users: Number(userSignups[0]?.count ?? 0),
    },
    activeUsers: {
      dau: active.overall.dau,
      wau: active.overall.wau,
      mau: active.overall.mau,
      activeInRange,
    },
    revenue: {
      stripeDataAvailable: stripeMetrics.stripeDataAvailable,
      collectedCents: stripeMetrics.collectedRevenueCents,
      paidInvoiceCount: stripeMetrics.paidInvoiceCount,
      currency: "usd",
    },
    churn: {
      stripeDataAvailable: stripeMetrics.stripeDataAvailable,
      canceledSubscriptionsInRange: stripeMetrics.canceledSubscriptionsInRange,
      activeSubscriptions: stripeMetrics.activeSubscriptions,
      suspendedOrganizations: Number(suspendedOrgs[0]?.count ?? 0),
    },
    errors: {
      total5xxInRange: totalErrors,
      byRoute: errorSummary.map((row) => ({ route: row.route, count: Number(row.count) })),
      recent: recentErrors.map((row) => ({
        id: row.id,
        requestId: row.requestId,
        method: row.method,
        route: row.route,
        statusCode: row.statusCode,
        createdAt: row.createdAt.toISOString(),
      })),
    },
  };
}

function resolveDeployTimestamp(): { status: "known" | "unknown"; timestamp: string | null; source: string | null } {
  const candidates: Array<[string, string | undefined]> = [
    ["REPLIT_DEPLOYMENT_TIMESTAMP", process.env.REPLIT_DEPLOYMENT_TIMESTAMP],
    ["DEPLOYED_AT", process.env.DEPLOYED_AT],
  ];
  for (const [source, raw] of candidates) {
    if (!raw?.trim()) continue;
    const parsed = new Date(raw.trim());
    if (!Number.isNaN(parsed.getTime())) {
      return { status: "known", timestamp: parsed.toISOString(), source };
    }
  }
  return { status: "unknown", timestamp: null, source: null };
}

async function resolveLastMigrationTimestamp(): Promise<{
  status: "known" | "unknown";
  timestamp: string | null;
  source: string | null;
}> {
  const tables = [
    { schema: "drizzle", table: "__drizzle_migrations" },
    { schema: "public", table: "__drizzle_migrations" },
  ];
  for (const target of tables) {
    try {
      const exists = await db.execute(sql`
        SELECT to_regclass(${`${target.schema}.${target.table}`}) AS reg
      `);
      if (!(exists.rows[0] as Record<string, unknown> | undefined)?.reg) continue;
      const latest = await db.execute(
        sql.raw(`SELECT max(created_at) AS latest_ms FROM "${target.schema}"."${target.table}"`),
      );
      const raw = (latest.rows[0] as Record<string, unknown> | undefined)?.latest_ms;
      if (raw == null) continue;
      const parsed = typeof raw === "number" || /^\d+$/.test(String(raw))
        ? new Date(Number(raw))
        : new Date(String(raw));
      if (!Number.isNaN(parsed.getTime())) {
        return { status: "known", timestamp: parsed.toISOString(), source: `${target.schema}.${target.table}` };
      }
    } catch {
      continue;
    }
  }
  return { status: "unknown", timestamp: null, source: null };
}

export async function getPlatformSystemHealth(now: Date = new Date()) {
  const dbStart = Date.now();
  let databaseStatus: "ok" | "error" = "ok";
  let databaseLatencyMs: number;
  try {
    await db.execute(sql`SELECT 1`);
    databaseLatencyMs = Date.now() - dbStart;
  } catch {
    databaseStatus = "error";
    databaseLatencyMs = Date.now() - dbStart;
  }

  const lastDeploy = resolveDeployTimestamp();
  const lastMigration = await resolveLastMigrationTimestamp();

  return {
    checkedAt: now.toISOString(),
    app: {
      status: "ok" as const,
      startedAt: PROCESS_STARTED_AT.toISOString(),
      uptimeSeconds: Math.max(0, Math.floor((now.getTime() - PROCESS_STARTED_AT.getTime()) / 1000)),
      nodeVersion: process.version,
      environment: process.env.NODE_ENV ?? "development",
    },
    database: {
      status: databaseStatus,
      latencyMs: databaseLatencyMs,
    },
    lastDeploy,
    lastMigration,
  };
}
