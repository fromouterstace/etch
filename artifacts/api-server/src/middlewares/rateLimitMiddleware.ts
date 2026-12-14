import type { NextFunction, Request, Response } from "express";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { db, platformQuotaOverridesTable, platformRateLimitWindowsTable } from "@workspace/db";

function currentMinuteBucket(now: Date = new Date()): { windowStart: Date; retryAfterSeconds: number } {
  const ms = now.getTime();
  const minuteStartMs = Math.floor(ms / 60_000) * 60_000;
  const retryAfterSeconds = Math.max(1, Math.ceil((minuteStartMs + 60_000 - ms) / 1000));
  return { windowStart: new Date(minuteStartMs), retryAfterSeconds };
}

const RATE_LIMIT_OVERRIDE_CACHE_TTL_MS = 30_000;
const RATE_LIMIT_OVERRIDE_CACHE_MAX = 2_000;
const rateLimitOverrideCache = new Map<
  number,
  { requestsPerMinute: number | null; overrideExpiresAt: Date | null; cachedUntil: number }
>();

export function invalidateRateLimitOverrideCache(organizationId?: number): void {
  if (organizationId === undefined) {
    rateLimitOverrideCache.clear();
    return;
  }
  rateLimitOverrideCache.delete(organizationId);
}

async function getOrganizationRateLimit(organizationId: number, now: Date): Promise<number | null> {
  const nowMs = now.getTime();
  const cached = rateLimitOverrideCache.get(organizationId);
  if (cached && cached.cachedUntil > nowMs) {
    if (cached.overrideExpiresAt != null && cached.overrideExpiresAt.getTime() <= nowMs) {
      return null;
    }
    return cached.requestsPerMinute;
  }

  const [override] = await db
    .select({
      requestsPerMinute: platformQuotaOverridesTable.requestsPerMinute,
      expiresAt: platformQuotaOverridesTable.expiresAt,
    })
    .from(platformQuotaOverridesTable)
    .where(
      and(
        eq(platformQuotaOverridesTable.organizationId, organizationId),
        or(isNull(platformQuotaOverridesTable.expiresAt), gt(platformQuotaOverridesTable.expiresAt, now)),
      ),
    )
    .limit(1);

  const requestsPerMinute = override?.requestsPerMinute ?? null;
  const overrideExpiresAt = override?.expiresAt ?? null;
  if (rateLimitOverrideCache.size >= RATE_LIMIT_OVERRIDE_CACHE_MAX) {
    rateLimitOverrideCache.clear();
  }
  rateLimitOverrideCache.set(organizationId, {
    requestsPerMinute,
    overrideExpiresAt,
    cachedUntil: nowMs + RATE_LIMIT_OVERRIDE_CACHE_TTL_MS,
  });
  return requestsPerMinute;
}

export async function organizationRateLimitMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const organizationId = req.tenant?.organizationId;
  if (!organizationId) {
    next();
    return;
  }

  try {
    const now = new Date();
    const limit = await getOrganizationRateLimit(organizationId, now);
    if (limit == null || limit <= 0) {
      next();
      return;
    }

    const { windowStart, retryAfterSeconds } = currentMinuteBucket(now);
    const [windowRow] = await db
      .insert(platformRateLimitWindowsTable)
      .values({ organizationId, windowStart, requestCount: 1 })
      .onConflictDoUpdate({
        target: [platformRateLimitWindowsTable.organizationId, platformRateLimitWindowsTable.windowStart],
        set: { requestCount: sql`${platformRateLimitWindowsTable.requestCount} + 1` },
      })
      .returning({ requestCount: platformRateLimitWindowsTable.requestCount });

    const count = Number(windowRow?.requestCount ?? 1);
    res.setHeader("X-RateLimit-Limit", String(limit));
    res.setHeader("X-RateLimit-Remaining", String(Math.max(0, limit - count)));
    if (count > limit) {
      res.setHeader("Retry-After", String(retryAfterSeconds));
      res.status(429).json({
        code: "RATE_LIMIT_EXCEEDED",
        error: `Rate limit exceeded (${limit} requests per minute). Try again in ${retryAfterSeconds}s.`,
      });
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
}
