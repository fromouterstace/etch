import { createHash } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

type RateLimitBucket = { count: number; resetAt: number };

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  resetAt: number;
};

export class InMemoryFixedWindowRateLimiter {
  private readonly buckets = new Map<string, RateLimitBucket>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxBuckets = 10_000,
  ) {
    if (!Number.isInteger(limit) || limit < 1) throw new Error("Rate limit must be a positive integer.");
    if (!Number.isInteger(windowMs) || windowMs < 1) throw new Error("Rate-limit window must be positive.");
    if (!Number.isInteger(maxBuckets) || maxBuckets < 1) throw new Error("Rate-limit capacity must be positive.");
  }

  consume(key: string, now = Date.now()): RateLimitResult {
    const bucket = this.buckets.get(key);
    if (bucket && bucket.resetAt > now) {
      bucket.count += 1;
      return {
        allowed: bucket.count <= this.limit,
        remaining: Math.max(0, this.limit - bucket.count),
        resetAt: bucket.resetAt,
      };
    }

    if (this.buckets.size >= this.maxBuckets) {
      for (const [candidate, value] of this.buckets) {
        if (value.resetAt <= now) this.buckets.delete(candidate);
      }
      if (this.buckets.size >= this.maxBuckets) {
        const oldest = this.buckets.keys().next().value as string | undefined;
        if (oldest !== undefined) this.buckets.delete(oldest);
      }
    }

    const resetAt = now + this.windowMs;
    this.buckets.set(key, { count: 1, resetAt });
    return { allowed: true, remaining: this.limit - 1, resetAt };
  }
}

function rateLimitKey(req: Request, scope: string): string {
  const address = req.ip || req.socket.remoteAddress || "unknown";
  const userId = req.platformAdminActor?.id ?? req.user?.id ?? "";
  return createHash("sha256").update(`${scope}:${userId}:${address}`).digest("base64url");
}

function createRateLimitMiddleware(scope: string, limit: number, windowMs: number) {
  const limiter = new InMemoryFixedWindowRateLimiter(limit, windowMs);
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = limiter.consume(rateLimitKey(req, scope));
    res.setHeader("RateLimit-Limit", String(limit));
    res.setHeader("RateLimit-Remaining", String(result.remaining));
    res.setHeader("RateLimit-Reset", String(Math.ceil(result.resetAt / 1000)));
    if (!result.allowed) {
      res.setHeader("Retry-After", String(Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000))));
      res.status(429).json({ code: "RATE_LIMIT_EXCEEDED", error: "Too many requests. Try again later." });
      return;
    }
    next();
  };
}

export const authRateLimitMiddleware = createRateLimitMiddleware("auth", 60, 60_000);
export const platformAdminRateLimitMiddleware = createRateLimitMiddleware("platform-admin", 300, 60_000);
