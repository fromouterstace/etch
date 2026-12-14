import type { NextFunction, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { db, organizationsTable } from "@workspace/db";
import { isTrialExpired } from "../lib/usageQuotas";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const EXEMPT_PREFIXES = [
  "/billing",
  "/settings",
  "/auth",
  "/onboarding",
  "/invitations/accept",
];

/**
 * Enforces read-only mode on operational write routes once a tenant's free trial
 * has expired without an active paid subscription. Reads and billing/settings
 * routes remain accessible so the organization can inspect data and upgrade.
 */
export async function requireActiveTrialForWrites(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }
    if (!req.tenant?.organizationId) {
      next();
      return;
    }
    if (EXEMPT_PREFIXES.some((prefix) => req.path === prefix || req.path.startsWith(`${prefix}/`))) {
      next();
      return;
    }

    const org =
      req.tenant.planTier !== undefined
        ? {
            planTier: req.tenant.planTier,
            stripeSubscriptionId: req.tenant.stripeSubscriptionId,
            trialEndsAt: req.tenant.trialEndsAt,
          }
        : (
            await db
              .select({
                planTier: organizationsTable.planTier,
                stripeSubscriptionId: organizationsTable.stripeSubscriptionId,
                trialEndsAt: organizationsTable.trialEndsAt,
              })
              .from(organizationsTable)
              .where(eq(organizationsTable.id, req.tenant.organizationId))
              .limit(1)
          )[0];

    if (org && isTrialExpired(org)) {
      res.status(402).json({
        code: "TRIAL_EXPIRED",
        error:
          "Your 14-day free trial has ended. Your workspace is in read-only mode until you upgrade in Settings → Billing.",
      });
      return;
    }

    next();
  } catch (err) {
    next(err);
  }
}
