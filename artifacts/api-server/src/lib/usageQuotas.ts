import { and, count, eq, gt, gte, isNull, or, sql } from "drizzle-orm";
import {
  db,
  organizationInvitationsTable,
  organizationsTable,
  organizationUsageEventsTable,
  platformQuotaOverridesTable,
  slabsTable,
  systemUsersTable,
  type PlanTier,
  type UsageMetric,
} from "@workspace/db";

export interface PlanLimits {
  label: string;
  maxSeats: number | null;
  maxActiveSlabs: number | null;
  maxMonthlyAiIngests: number | null;
}

export const PLAN_LIMITS: Record<PlanTier, PlanLimits> = {
  trial: {
    label: "30-Day Free Trial (1 Seat)",
    maxSeats: 1,
    maxActiveSlabs: 250,
    maxMonthlyAiIngests: 20,
  },
  starter: {
    label: "etch Yard Starter",
    maxSeats: 15,
    maxActiveSlabs: 2500,
    maxMonthlyAiIngests: 150,
  },
  pro: {
    label: "etch Distributor Pro",
    maxSeats: 100,
    maxActiveSlabs: 25000,
    maxMonthlyAiIngests: 1000,
  },
  enterprise: {
    label: "etch Enterprise",
    maxSeats: null,
    maxActiveSlabs: null,
    maxMonthlyAiIngests: null,
  },
};

export const DEFAULT_TRIAL_DAYS = 30;

export function normalizePlanTier(raw: string | null | undefined): PlanTier {
  if (raw === "starter" || raw === "pro" || raw === "enterprise" || raw === "trial") {
    return raw;
  }
  return "trial";
}

export function resolveEffectivePlanTier(input: {
  storedTier: string | null | undefined;
  stripeSubscriptionId: string | null | undefined;
  stripeProductName?: string | null;
}): PlanTier {
  const stored = normalizePlanTier(input.storedTier);
  if (stored === "enterprise") return "enterprise";
  if (input.stripeSubscriptionId) {
    const prod = (input.stripeProductName ?? "").toLowerCase();
    if (prod.includes("pro")) return "pro";
    if (prod.includes("starter")) return "starter";
    return stored === "trial" ? "starter" : stored;
  }
  return stored;
}

export function isTrialExpired(
  org: {
    planTier: string | null | undefined;
    stripeSubscriptionId: string | null | undefined;
    trialEndsAt: Date | null | undefined;
  },
  now: Date = new Date(),
): boolean {
  const tier = resolveEffectivePlanTier({
    storedTier: org.planTier,
    stripeSubscriptionId: org.stripeSubscriptionId,
  });
  if (tier !== "trial") return false;
  if (!org.trialEndsAt) return false;
  return now.getTime() > org.trialEndsAt.getTime();
}

export function computeTrialDaysRemaining(
  trialEndsAt: Date | null | undefined,
  now: Date = new Date(),
): number | null {
  if (!trialEndsAt) return null;
  const diffMs = trialEndsAt.getTime() - now.getTime();
  return Math.max(0, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
}

export interface QuotaCheckResult {
  allowed: boolean;
  code?: "TRIAL_EXPIRED" | "SEAT_LIMIT_REACHED" | "SLAB_LIMIT_REACHED" | "AI_INGEST_LIMIT_REACHED";
  error?: string;
  current?: number;
  limit?: number | null;
}

export function evaluateQuota(input: {
  current: number;
  delta: number;
  limit: number | null;
  code: NonNullable<QuotaCheckResult["code"]>;
  resourceLabel: string;
}): QuotaCheckResult {
  if (input.limit === null) return { allowed: true, current: input.current, limit: null };
  if (input.current + input.delta > input.limit) {
    return {
      allowed: false,
      code: input.code,
      current: input.current,
      limit: input.limit,
      error: `${input.resourceLabel} limit reached (${input.current}/${input.limit}). Upgrade your plan in Settings → Billing to add more.`,
    };
  }
  return { allowed: true, current: input.current, limit: input.limit };
}

export interface OrganizationUsageSnapshot {
  organizationId: number;
  planTier: PlanTier;
  planLabel: string;
  trialEndsAt: string | null;
  trialExpired: boolean;
  trialDaysRemaining: number | null;
  limits: PlanLimits;
  usage: {
    seats: number;
    activeSlabs: number;
    monthlyAiIngests: number;
    billingPeriodStart: string;
  };
}

function applyQuotaOverrides(
  baseLimits: PlanLimits,
  override?: {
    maxSeats: number | null;
    maxActiveSlabs: number | null;
    maxMonthlyAiIngests: number | null;
  },
): PlanLimits {
  return {
    label: baseLimits.label,
    maxSeats: override?.maxSeats ?? baseLimits.maxSeats,
    maxActiveSlabs: override?.maxActiveSlabs ?? baseLimits.maxActiveSlabs,
    maxMonthlyAiIngests: override?.maxMonthlyAiIngests ?? baseLimits.maxMonthlyAiIngests,
  };
}

export async function getOrganizationUsageSnapshot(
  organizationId: number,
  now: Date = new Date(),
): Promise<OrganizationUsageSnapshot | null> {
  const [org] = await db
    .select()
    .from(organizationsTable)
    .where(eq(organizationsTable.id, organizationId))
    .limit(1);
  if (!org) return null;

  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));

  const [seatRows, pendingInviteRows, slabRows, aiRows, overrideRows] = await Promise.all([
    db
      .select({ total: count() })
      .from(systemUsersTable)
      .where(
        and(eq(systemUsersTable.organizationId, organizationId), eq(systemUsersTable.isActive, true)),
      ),
    db
      .select({ total: count() })
      .from(organizationInvitationsTable)
      .where(
        and(
          eq(organizationInvitationsTable.organizationId, organizationId),
          eq(organizationInvitationsTable.status, "pending"),
        ),
      ),
    db
      .select({ total: count() })
      .from(slabsTable)
      .where(and(eq(slabsTable.organizationId, organizationId), eq(slabsTable.status, 1))),
    db
      .select({
        total: sql<number>`coalesce(sum(${organizationUsageEventsTable.units}), 0)::int`,
      })
      .from(organizationUsageEventsTable)
      .where(
        and(
          eq(organizationUsageEventsTable.organizationId, organizationId),
          gte(organizationUsageEventsTable.createdAt, periodStart),
        ),
      ),
    db
      .select()
      .from(platformQuotaOverridesTable)
      .where(
        and(
          eq(platformQuotaOverridesTable.organizationId, organizationId),
          or(isNull(platformQuotaOverridesTable.expiresAt), gt(platformQuotaOverridesTable.expiresAt, now)),
        ),
      )
      .limit(1),
  ]);

  const planTier = resolveEffectivePlanTier({
    storedTier: org.planTier,
    stripeSubscriptionId: org.stripeSubscriptionId,
  });
  const limits = applyQuotaOverrides(PLAN_LIMITS[planTier], overrideRows[0]);
  const trialExpired = isTrialExpired(org, now);
  const trialDaysRemaining =
    planTier === "trial" ? computeTrialDaysRemaining(org.trialEndsAt, now) : null;

  return {
    organizationId,
    planTier,
    planLabel: limits.label,
    trialEndsAt: org.trialEndsAt ? org.trialEndsAt.toISOString() : null,
    trialExpired,
    trialDaysRemaining,
    limits,
    usage: {
      seats: Number(seatRows[0]?.total ?? 0) + Number(pendingInviteRows[0]?.total ?? 0),
      activeSlabs: Number(slabRows[0]?.total ?? 0),
      monthlyAiIngests: Number(aiRows[0]?.total ?? 0),
      billingPeriodStart: periodStart.toISOString(),
    },
  };
}

export async function recordUsageEvent(
  organizationId: number,
  metric: UsageMetric,
  units: number = 1,
  reference?: string,
): Promise<void> {
  await db.insert(organizationUsageEventsTable).values({
    organizationId,
    metric,
    units,
    reference: reference ?? null,
  });
}

export async function checkSeatQuota(
  organizationId: number,
  additionalSeats: number = 1,
): Promise<QuotaCheckResult> {
  const snapshot = await getOrganizationUsageSnapshot(organizationId);
  if (!snapshot) return { allowed: true };
  if (snapshot.trialExpired) {
    return {
      allowed: false,
      code: "TRIAL_EXPIRED",
      error: "Your free trial has expired. Upgrade in Settings → Billing to continue.",
    };
  }
  return evaluateQuota({
    current: snapshot.usage.seats,
    delta: additionalSeats,
    limit: snapshot.limits.maxSeats,
    code: "SEAT_LIMIT_REACHED",
    resourceLabel: "Seat",
  });
}

export async function checkSlabQuota(
  organizationId: number,
  additionalSlabs: number,
): Promise<QuotaCheckResult> {
  const snapshot = await getOrganizationUsageSnapshot(organizationId);
  if (!snapshot) return { allowed: true };
  if (snapshot.trialExpired) {
    return {
      allowed: false,
      code: "TRIAL_EXPIRED",
      error: "Your free trial has expired. Upgrade in Settings → Billing to continue.",
    };
  }
  return evaluateQuota({
    current: snapshot.usage.activeSlabs,
    delta: additionalSlabs,
    limit: snapshot.limits.maxActiveSlabs,
    code: "SLAB_LIMIT_REACHED",
    resourceLabel: "Active slab",
  });
}

export async function checkAiIngestQuota(
  organizationId: number,
  units: number = 1,
): Promise<QuotaCheckResult> {
  const snapshot = await getOrganizationUsageSnapshot(organizationId);
  if (!snapshot) return { allowed: true };
  if (snapshot.trialExpired) {
    return {
      allowed: false,
      code: "TRIAL_EXPIRED",
      error: "Your free trial has expired. Upgrade in Settings → Billing to continue.",
    };
  }
  return evaluateQuota({
    current: snapshot.usage.monthlyAiIngests,
    delta: units,
    limit: snapshot.limits.maxMonthlyAiIngests,
    code: "AI_INGEST_LIMIT_REACHED",
    resourceLabel: "Monthly AI ingestion",
  });
}
