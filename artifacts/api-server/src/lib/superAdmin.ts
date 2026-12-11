import { eq } from "drizzle-orm";
import { db, userActivityEventsTable, usersTable, withTenantTransaction } from "@workspace/db";

export const SUPER_ADMIN_EMAIL = "etch.rocks@gmail.com";
const ABANDONED_CART_AGE_MS = 24 * 60 * 60 * 1000;

export async function isSuperAdminUser(
  userId: string,
  email?: string | null,
): Promise<boolean> {
  if (email && email.trim().toLowerCase() === SUPER_ADMIN_EMAIL) {
    return true;
  }
  const [row] = await db
    .select({ email: usersTable.email, isSuperAdmin: usersTable.isSuperAdmin })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!row) return false;
  return Boolean(
    row.isSuperAdmin ||
      (row.email && row.email.trim().toLowerCase() === SUPER_ADMIN_EMAIL),
  );
}

const recentActivityCache = new Set<string>();

export function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export async function recordUserDailyActivity(
  organizationId: number,
  userId: string,
  now: Date = new Date(),
): Promise<void> {
  const day = formatUtcDate(now);
  const key = `${organizationId}:${userId}:${day}`;
  if (recentActivityCache.has(key)) return;
  if (recentActivityCache.size > 10_000) {
    recentActivityCache.clear();
  }
  recentActivityCache.add(key);

  await withTenantTransaction(organizationId, async () =>
    db
      .insert(userActivityEventsTable)
      .values({
        organizationId,
        userId,
        activityDate: day,
        lastSeenAt: now,
      })
      .onConflictDoUpdate({
        target: [
          userActivityEventsTable.organizationId,
          userActivityEventsTable.userId,
          userActivityEventsTable.activityDate,
        ],
        set: { lastSeenAt: now },
      }),
  );
}

export interface ActiveUserCounts {
  dau: number;
  wau: number;
  mau: number;
}

export function computeActiveUserMetrics(
  events: Array<{ organizationId: number; userId: string; activityDate: string }>,
  now: Date = new Date(),
): {
  overall: ActiveUserCounts;
  byOrganization: Map<number, ActiveUserCounts>;
} {
  const dayStart = formatUtcDate(now);
  const weekCutoff = formatUtcDate(new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000));
  const monthCutoff = formatUtcDate(new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000));

  const allDau = new Set<string>();
  const allWau = new Set<string>();
  const allMau = new Set<string>();
  const orgSets = new Map<
    number,
    { dau: Set<string>; wau: Set<string>; mau: Set<string> }
  >();

  for (const e of events) {
    if (e.activityDate < monthCutoff || e.activityDate > dayStart) continue;
    let bucket = orgSets.get(e.organizationId);
    if (!bucket) {
      bucket = { dau: new Set(), wau: new Set(), mau: new Set() };
      orgSets.set(e.organizationId, bucket);
    }
    allMau.add(e.userId);
    bucket.mau.add(e.userId);
    if (e.activityDate >= weekCutoff) {
      allWau.add(e.userId);
      bucket.wau.add(e.userId);
    }
    if (e.activityDate === dayStart) {
      allDau.add(e.userId);
      bucket.dau.add(e.userId);
    }
  }

  const byOrganization = new Map<number, ActiveUserCounts>();
  for (const [orgId, b] of orgSets.entries()) {
    byOrganization.set(orgId, {
      dau: b.dau.size,
      wau: b.wau.size,
      mau: b.mau.size,
    });
  }

  return {
    overall: { dau: allDau.size, wau: allWau.size, mau: allMau.size },
    byOrganization,
  };
}

export function isAbandonedCart(
  quote: {
    status: number;
    stage: number;
    paidAt: Date | null;
    cancelledAt: Date | null;
    createdAt: Date;
  },
  now: Date = new Date(),
): boolean {
  if (quote.status !== 1) return false;
  if (quote.paidAt != null || quote.cancelledAt != null) return false;
  if (quote.stage >= 4) return false;
  return now.getTime() - quote.createdAt.getTime() >= ABANDONED_CART_AGE_MS;
}
