import type { NextFunction, Request, Response } from "express";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { db, platformQuotaOverridesTable, platformRateLimitWindowsTable } from "@workspace/db";

function currentMinuteBucket(now: Date = new Date()): { windowStart: Date; retryAfterSeconds: number } {
  const ms = now.getTime();
  const minuteStartMs = Math.floor(ms / 60_000) * 60_000;
  const retryAfterSeconds = Math.max(1, Math.ceil((minuteStartMs + 60_000 - ms) / 1000));
  return { windowStart: new Date(minuteStartMs), retryAfterSeconds };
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
    const [override] = await db
      .select({ requestsPerMinute: platformQuotaOverridesTable.requestsPerMinute })
      .from(platformQuotaOverridesTable)
      .where(
        and(
          eq(platformQuotaOverridesTable.organizationId, organizationId),
          or(isNull(platformQuotaOverridesTable.expiresAt), gt(platformQuotaOverridesTable.expiresAt, now)),
        ),
      )
      .limit(1);

    const limit = override?.requestsPerMinute;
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
