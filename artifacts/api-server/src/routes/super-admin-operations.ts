import { Router, type IRouter, type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { asc, desc, eq, ne, sql } from "drizzle-orm";
import {
  db,
  organizationsTable,
  platformAdminAuditEventsTable,
  platformAnnouncementsTable,
  platformFeatureFlagsTable,
  platformQuotaOverridesTable,
  tenantFeatureFlagOverridesTable,
  tenantFilesTable,
  tenantStorageUsageTable,
  usersTable,
} from "@workspace/db";
import {
  currentUsageMonth,
  estimateMonthlyStorageCostCents,
  PLAN_STORAGE_QUOTA_BYTES,
  STORAGE_COST_RATES,
} from "../lib/tenant-files";
import { getGoogleDriveStatus } from "../lib/google-drive";
import { getPlatformAdminRole } from "../lib/superAdmin";
import { trustedRlsContextMiddleware } from "../middlewares/rlsContextMiddleware";
import { invalidateRateLimitOverrideCache } from "../middlewares/rateLimitMiddleware";
import {
  buildFeatureFlagScopeKey,
  evaluateFeatureFlag,
  getPlatformOperationalMetrics,
  getPlatformSystemHealth,
  type FeatureFlagRule,
  type FeatureFlagScope,
} from "../lib/platformOperations";
import {
  listPlatformJobsAndRuns,
  PlatformJobError,
  retryFailedPlatformJobRun,
} from "../lib/platformJobs";
import { listLiveStripeBillingPlans, updateStripeProductPrice } from "../lib/stripeBilling";
import "../lib/refund-window-transitions";

const router: IRouter = Router();
const platformAdminRateLimitMiddleware = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
});

async function requirePlatformAdmin(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = req.platformAdminActor ?? req.user;
    if (!req.isAuthenticated() || !actor?.id) {
      res.status(401).json({ error: "Authentication required." });
      return;
    }
    const role = req.platformAdminRole ?? await getPlatformAdminRole(actor.id, actor.email);
    if (!role) {
      res.status(403).json({ error: "Platform-admin access required." });
      return;
    }
    res.locals.platformAdminActor = actor;
    res.locals.platformAdminRole = role;
    next();
  } catch (err) {
    next(err);
  }
}

function requireAdminReason(req: Request, res: Response, next: NextFunction) {
  const raw = req.method === "GET" ? req.query.reason : req.body?.reason;
  const reason = typeof raw === "string" ? raw.trim() : "";
  if (reason.length < 5 || reason.length > 500) {
    res.status(400).json({ error: "A reason between 5 and 500 characters is required." });
    return;
  }
  res.locals.adminReason = reason;
  next();
}

function requireMasterAdminRole(_req: Request, res: Response, next: NextFunction) {
  if (res.locals.platformAdminRole !== "master_admin") {
    res.status(403).json({ error: "Master-admin privileges required." });
    return;
  }
  next();
}

function actorInfo(req: Request, res: Response) {
  const actor = (res.locals.platformAdminActor as Request["user"]) ?? req.platformAdminActor ?? req.user!;
  return {
    id: actor.id,
    email: actor.email ?? "unknown",
    role: String(res.locals.platformAdminRole),
    reason: String(res.locals.adminReason),
  };
}

function auditRow(
  req: Request,
  res: Response,
  input: { action: string; targetType: string; targetId?: string | number | null; changes?: unknown },
) {
  const actor = actorInfo(req, res);
  return {
    actorId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId == null ? null : String(input.targetId),
    reason: actor.reason,
    changes: input.changes ?? {},
  };
}

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function parseNullableNonNegativeInt(raw: unknown): { ok: true; value: number | null } | { ok: false } {
  if (raw === null || raw === undefined || raw === "") return { ok: true, value: null };
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? { ok: true, value: n } : { ok: false };
}

function parseNullablePositiveInt(raw: unknown): { ok: true; value: number | null } | { ok: false } {
  if (raw === null || raw === undefined || raw === "") return { ok: true, value: null };
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? { ok: true, value: n } : { ok: false };
}

function parseOptionalDate(raw: unknown): { ok: true; value: Date | null } | { ok: false } {
  if (raw === null || raw === undefined || raw === "") return { ok: true, value: null };
  const d = new Date(String(raw));
  return Number.isNaN(d.getTime()) ? { ok: false } : { ok: true, value: d };
}

function parseFlagScopeTarget(scopeType: FeatureFlagScope, body: Record<string, unknown>) {
  if (scopeType === "global") {
    return { organizationId: null, userId: null };
  }
  if (scopeType === "organization") {
    const organizationId = parsePositiveInt(body.organizationId);
    return organizationId ? { organizationId, userId: null } : { error: "Select a valid organization ID for an organization-scoped flag." };
  }
  const userId = typeof body.userId === "string" ? body.userId.trim() : "";
  return userId ? { organizationId: null, userId } : { error: "Provide a valid user ID for a user-scoped flag." };
}

function parseFeatureFlagBody(body: Record<string, unknown>) {
  const flagKey = typeof body.flagKey === "string" ? body.flagKey.trim().toLowerCase() : "";
  if (!/^[a-z0-9][a-z0-9._-]{1,99}$/.test(flagKey)) {
    return { error: "Flag key must be 2–100 lowercase letters, numbers, dots, underscores, or hyphens." };
  }
  const scopeType = body.scopeType as FeatureFlagScope;
  if (scopeType !== "global" && scopeType !== "organization" && scopeType !== "user") {
    return { error: "Scope must be global, organization, or user." };
  }
  const rolloutPercent = body.rolloutPercent === undefined ? 100 : Number(body.rolloutPercent);
  if (!Number.isInteger(rolloutPercent) || rolloutPercent < 0 || rolloutPercent > 100) {
    return { error: "Rollout percent must be a whole number from 0 to 100." };
  }
  const target = parseFlagScopeTarget(scopeType, body);
  if ("error" in target) return { error: target.error };
  const description = typeof body.description === "string" ? body.description.trim().slice(0, 300) || null : null;
  return {
    data: {
      flagKey,
      scopeType,
      scopeKey: buildFeatureFlagScopeKey(scopeType, target.organizationId, target.userId),
      organizationId: target.organizationId,
      userId: target.userId,
      enabled: body.enabled === undefined ? true : Boolean(body.enabled),
      killSwitch: Boolean(body.killSwitch),
      rolloutPercent,
      description,
    },
  };
}

async function verifyFlagScopeTarget(scopeType: FeatureFlagScope, organizationId: number | null, userId: string | null) {
  if (scopeType === "organization" && organizationId) {
    const [org] = await db.select({ id: organizationsTable.id }).from(organizationsTable)
      .where(eq(organizationsTable.id, organizationId)).limit(1);
    return org ? null : "Organization not found.";
  }
  if (scopeType === "user" && userId) {
    const [user] = await db.select({ id: usersTable.id }).from(usersTable)
      .where(eq(usersTable.id, userId)).limit(1);
    return user ? null : "User not found.";
  }
  return null;
}

function serializePlatformFlag(row: typeof platformFeatureFlagsTable.$inferSelect) {
  return {
    id: row.id,
    flagKey: row.flagKey,
    scopeType: row.scopeType as FeatureFlagScope,
    scopeKey: row.scopeKey,
    organizationId: null as number | null,
    userId: row.userId,
    enabled: row.enabled,
    killSwitch: row.killSwitch,
    rolloutPercent: row.rolloutPercent,
    description: row.description,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function serializeTenantFlag(row: typeof tenantFeatureFlagOverridesTable.$inferSelect) {
  return {
    id: row.id,
    flagKey: row.flagKey,
    scopeType: "organization" as FeatureFlagScope,
    scopeKey: row.scopeKey,
    organizationId: row.organizationId as number | null,
    userId: null as string | null,
    enabled: row.enabled,
    killSwitch: row.killSwitch,
    rolloutPercent: row.rolloutPercent,
    description: row.description,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function serializeAnnouncement(row: typeof platformAnnouncementsTable.$inferSelect) {
  return {
    id: row.id,
    title: row.title,
    message: row.message,
    severity: row.severity as "info" | "warning" | "critical",
    active: row.active,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt?.toISOString() ?? null,
    createdBy: row.createdBy,
    updatedAt: row.updatedAt.toISOString(),
  };
}

router.use(
  "/super-admin/operations",
  platformAdminRateLimitMiddleware,
  requirePlatformAdmin,
  trustedRlsContextMiddleware,
  requireAdminReason,
);

router.get("/super-admin/operations/feature-flags", async (_req, res, next) => {
  try {
    const [platformRows, tenantRows] = await Promise.all([
      db
        .select()
        .from(platformFeatureFlagsTable)
        .orderBy(asc(platformFeatureFlagsTable.flagKey), asc(platformFeatureFlagsTable.scopeType), asc(platformFeatureFlagsTable.id)),
      db
        .select()
        .from(tenantFeatureFlagOverridesTable)
        .orderBy(asc(tenantFeatureFlagOverridesTable.flagKey), asc(tenantFeatureFlagOverridesTable.id)),
    ]);
    const flags = [...platformRows.map(serializePlatformFlag), ...tenantRows.map(serializeTenantFlag)]
      .sort((a, b) => a.flagKey.localeCompare(b.flagKey) || a.scopeType.localeCompare(b.scopeType) || a.id - b.id);
    res.json({ flags });
  } catch (err) {
    next(err);
  }
});

router.get("/super-admin/operations/feature-flags/evaluate", async (req, res, next) => {
  try {
    const flagKey = typeof req.query.flagKey === "string" ? req.query.flagKey.trim().toLowerCase() : "";
    if (!flagKey) {
      res.status(400).json({ error: "flagKey is required." });
      return;
    }
    const organizationId = req.query.organizationId ? parsePositiveInt(req.query.organizationId) : null;
    const userId = typeof req.query.userId === "string" && req.query.userId.trim() ? req.query.userId.trim() : null;
    const [platformRows, tenantRows] = await Promise.all([
      db
        .select()
        .from(platformFeatureFlagsTable)
        .where(eq(platformFeatureFlagsTable.flagKey, flagKey)),
      db
        .select()
        .from(tenantFeatureFlagOverridesTable)
        .where(eq(tenantFeatureFlagOverridesTable.flagKey, flagKey)),
    ]);
    const rules: FeatureFlagRule[] = [
      ...platformRows.map((row) => ({
        flagKey: row.flagKey,
        scopeType: row.scopeType as FeatureFlagScope,
        organizationId: null,
        userId: row.userId,
        enabled: row.enabled,
        killSwitch: row.killSwitch,
        rolloutPercent: row.rolloutPercent,
      })),
      ...tenantRows.map((row) => ({
        flagKey: row.flagKey,
        scopeType: "organization" as FeatureFlagScope,
        organizationId: row.organizationId,
        userId: null,
        enabled: row.enabled,
        killSwitch: row.killSwitch,
        rolloutPercent: row.rolloutPercent,
      })),
    ];
    res.json(evaluateFeatureFlag({ flagKey, userId, organizationId, rules }));
  } catch (err) {
    next(err);
  }
});

router.put("/super-admin/operations/feature-flags", requireMasterAdminRole, async (req, res, next) => {
  try {
    const parsed = parseFeatureFlagBody((req.body ?? {}) as Record<string, unknown>);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const input = parsed.data;
    const missingTarget = await verifyFlagScopeTarget(input.scopeType, input.organizationId, input.userId);
    if (missingTarget) {
      res.status(404).json({ error: missingTarget });
      return;
    }
    const actor = actorInfo(req, res);
    const serialized = await db.transaction(async (tx) => {
      let result;
      if (input.scopeType === "organization" && input.organizationId !== null) {
        const [row] = await tx
          .insert(tenantFeatureFlagOverridesTable)
          .values({
            organizationId: input.organizationId,
            flagKey: input.flagKey,
            scopeKey: input.scopeKey,
            enabled: input.enabled,
            killSwitch: input.killSwitch,
            rolloutPercent: input.rolloutPercent,
            description: input.description,
            createdBy: actor.email,
            updatedBy: actor.email,
          })
          .onConflictDoUpdate({
            target: [tenantFeatureFlagOverridesTable.organizationId, tenantFeatureFlagOverridesTable.flagKey],
            set: {
              enabled: input.enabled,
              killSwitch: input.killSwitch,
              rolloutPercent: input.rolloutPercent,
              description: input.description,
              updatedBy: actor.email,
              updatedAt: new Date(),
            },
          })
          .returning();
        result = serializeTenantFlag(row!);
      } else {
        const [row] = await tx
          .insert(platformFeatureFlagsTable)
          .values({
            flagKey: input.flagKey,
            scopeType: input.scopeType,
            scopeKey: input.scopeKey,
            userId: input.userId,
            enabled: input.enabled,
            killSwitch: input.killSwitch,
            rolloutPercent: input.rolloutPercent,
            description: input.description,
            createdBy: actor.email,
            updatedBy: actor.email,
          })
          .onConflictDoUpdate({
            target: [platformFeatureFlagsTable.flagKey, platformFeatureFlagsTable.scopeKey],
            set: {
              enabled: input.enabled,
              killSwitch: input.killSwitch,
              rolloutPercent: input.rolloutPercent,
              description: input.description,
              updatedBy: actor.email,
              updatedAt: new Date(),
            },
          })
          .returning();
        result = serializePlatformFlag(row!);
      }
      await tx.insert(platformAdminAuditEventsTable).values(auditRow(req, res, {
        action: "ops.feature_flag_upsert",
        targetType: "feature_flag",
        targetId: `${input.flagKey}:${input.scopeKey}`,
        changes: input,
      }));
      return result;
    });
    res.json({ flag: serialized });
  } catch (err) {
    next(err);
  }
});

router.delete("/super-admin/operations/feature-flags/:id", requireMasterAdminRole, async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: "Invalid feature flag ID." });
      return;
    }
    const deleted = await db.transaction(async (tx) => {
      const [platformRow] = await tx
        .delete(platformFeatureFlagsTable)
        .where(eq(platformFeatureFlagsTable.id, id))
        .returning();
      const [tenantRow] = platformRow
        ? [undefined]
        : await tx
            .delete(tenantFeatureFlagOverridesTable)
            .where(eq(tenantFeatureFlagOverridesTable.id, id))
            .returning();
      const row = platformRow ?? tenantRow;
      if (!row) return null;
      await tx.insert(platformAdminAuditEventsTable).values(auditRow(req, res, {
        action: "ops.feature_flag_delete",
        targetType: "feature_flag",
        targetId: `${row.flagKey}:${row.scopeKey}`,
        changes: { id: row.id, flagKey: row.flagKey, scopeKey: row.scopeKey },
      }));
      return row;
    });
    if (!deleted) {
      res.status(404).json({ error: "Feature flag not found." });
      return;
    }
    res.json({ deletedId: deleted.id });
  } catch (err) {
    next(err);
  }
});

router.get("/super-admin/operations/quota-overrides", async (_req, res, next) => {
  try {
    const rows = await db
      .select({
        id: platformQuotaOverridesTable.id,
        organizationId: platformQuotaOverridesTable.organizationId,
        organizationName: organizationsTable.name,
        organizationSlug: organizationsTable.slug,
        maxSeats: platformQuotaOverridesTable.maxSeats,
        maxActiveSlabs: platformQuotaOverridesTable.maxActiveSlabs,
        maxMonthlyAiIngests: platformQuotaOverridesTable.maxMonthlyAiIngests,
        requestsPerMinute: platformQuotaOverridesTable.requestsPerMinute,
        expiresAt: platformQuotaOverridesTable.expiresAt,
        updatedBy: platformQuotaOverridesTable.updatedBy,
        updatedAt: platformQuotaOverridesTable.updatedAt,
      })
      .from(platformQuotaOverridesTable)
      .innerJoin(organizationsTable, eq(organizationsTable.id, platformQuotaOverridesTable.organizationId))
      .orderBy(asc(organizationsTable.name));

    res.json({
      overrides: rows.map((row) => ({
        ...row,
        expiresAt: row.expiresAt?.toISOString() ?? null,
        updatedAt: row.updatedAt.toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

function parseQuotaOverrideBody(body: Record<string, unknown>) {
  const maxSeats = parseNullableNonNegativeInt(body.maxSeats);
  const maxActiveSlabs = parseNullableNonNegativeInt(body.maxActiveSlabs);
  const maxMonthlyAiIngests = parseNullableNonNegativeInt(body.maxMonthlyAiIngests);
  const requestsPerMinute = parseNullablePositiveInt(body.requestsPerMinute);
  const expiresAt = parseOptionalDate(body.expiresAt);
  if (!maxSeats.ok || !maxActiveSlabs.ok || !maxMonthlyAiIngests.ok || !requestsPerMinute.ok || !expiresAt.ok) {
    return { error: "Quota limits must be whole numbers >= 0, rate limit > 0, and expiry a valid date." };
  }
  return {
    data: {
      maxSeats: maxSeats.value,
      maxActiveSlabs: maxActiveSlabs.value,
      maxMonthlyAiIngests: maxMonthlyAiIngests.value,
      requestsPerMinute: requestsPerMinute.value,
      expiresAt: expiresAt.value,
    },
  };
}

router.put("/super-admin/operations/quota-overrides/:orgId", requireMasterAdminRole, async (req, res, next) => {
  try {
    const organizationId = parsePositiveInt(req.params.orgId);
    if (!organizationId) {
      res.status(400).json({ error: "Invalid organization ID." });
      return;
    }
    const parsed = parseQuotaOverrideBody((req.body ?? {}) as Record<string, unknown>);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const [org] = await db.select({ id: organizationsTable.id }).from(organizationsTable)
      .where(eq(organizationsTable.id, organizationId)).limit(1);
    if (!org) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }
    const actor = actorInfo(req, res);
    const values = {
      organizationId,
      ...parsed.data,
      updatedBy: actor.email,
      updatedAt: new Date(),
    };
    const saved = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(platformQuotaOverridesTable)
        .values(values)
        .onConflictDoUpdate({
          target: platformQuotaOverridesTable.organizationId,
          set: values,
        })
        .returning();
      await tx.insert(platformAdminAuditEventsTable).values(auditRow(req, res, {
        action: "ops.quota_override_upsert",
        targetType: "organization",
        targetId: organizationId,
        changes: {
          maxSeats: values.maxSeats,
          maxActiveSlabs: values.maxActiveSlabs,
          maxMonthlyAiIngests: values.maxMonthlyAiIngests,
          requestsPerMinute: values.requestsPerMinute,
          expiresAt: values.expiresAt?.toISOString() ?? null,
        },
      }));
      return row!;
    });
    invalidateRateLimitOverrideCache(organizationId);
    res.json({
      override: {
        ...saved,
        expiresAt: saved.expiresAt?.toISOString() ?? null,
        updatedAt: saved.updatedAt.toISOString(),
      },
    });
  } catch (err) {
    next(err);
  }
});

router.delete("/super-admin/operations/quota-overrides/:orgId", requireMasterAdminRole, async (req, res, next) => {
  try {
    const organizationId = parsePositiveInt(req.params.orgId);
    if (!organizationId) {
      res.status(400).json({ error: "Invalid organization ID." });
      return;
    }
    const deleted = await db.transaction(async (tx) => {
      const [row] = await tx
        .delete(platformQuotaOverridesTable)
        .where(eq(platformQuotaOverridesTable.organizationId, organizationId))
        .returning();
      if (!row) return null;
      await tx.insert(platformAdminAuditEventsTable).values(auditRow(req, res, {
        action: "ops.quota_override_delete",
        targetType: "organization",
        targetId: organizationId,
        changes: { organizationId },
      }));
      return row;
    });
    if (!deleted) {
      res.status(404).json({ error: "Quota override not found for this organization." });
      return;
    }
    invalidateRateLimitOverrideCache(organizationId);
    res.json({ organizationId });
  } catch (err) {
    next(err);
  }
});

router.get("/super-admin/operations/announcements", async (_req, res, next) => {
  try {
    const rows = await db
      .select()
      .from(platformAnnouncementsTable)
      .orderBy(desc(platformAnnouncementsTable.createdAt));
    res.json({ announcements: rows.map(serializeAnnouncement) });
  } catch (err) {
    next(err);
  }
});

const ANNOUNCEMENT_SEVERITIES = new Set(["info", "warning", "critical"]);

function parseAnnouncementWindow(startsRaw: unknown, endsRaw: unknown) {
  const startsAt = parseOptionalDate(startsRaw);
  const endsAt = parseOptionalDate(endsRaw);
  if (!startsAt.ok || !endsAt.ok) return { error: "Invalid start or end timestamp." };
  const effectiveStart = startsAt.value ?? new Date();
  if (endsAt.value && endsAt.value <= effectiveStart) return { error: "End time must be after start time." };
  return { startsAt: effectiveStart, endsAt: endsAt.value };
}

function parseAnnouncementBody(body: Record<string, unknown>) {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (title.length < 2 || title.length > 120 || message.length < 2 || message.length > 2000) {
    return { error: "Title (2–120 chars) and message (2–2000 chars) are required." };
  }
  const severity = String(body.severity ?? "info");
  if (!ANNOUNCEMENT_SEVERITIES.has(severity)) {
    return { error: "Severity must be info, warning, or critical." };
  }
  const window = parseAnnouncementWindow(body.startsAt, body.endsAt);
  if ("error" in window) return { error: window.error };
  return {
    data: {
      title,
      message,
      severity,
      active: body.active === undefined ? true : Boolean(body.active),
      startsAt: window.startsAt,
      endsAt: window.endsAt,
    },
  };
}

router.post("/super-admin/operations/announcements", requireMasterAdminRole, async (req, res, next) => {
  try {
    const parsed = parseAnnouncementBody((req.body ?? {}) as Record<string, unknown>);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const actor = actorInfo(req, res);
    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(platformAnnouncementsTable)
        .values({ ...parsed.data, createdBy: actor.email })
        .returning();
      await tx.insert(platformAdminAuditEventsTable).values(auditRow(req, res, {
        action: "ops.announcement_create",
        targetType: "announcement",
        targetId: row!.id,
        changes: { title: parsed.data.title, severity: parsed.data.severity, active: parsed.data.active },
      }));
      return row!;
    });
    res.status(201).json({ announcement: serializeAnnouncement(created) });
  } catch (err) {
    next(err);
  }
});

router.patch("/super-admin/operations/announcements/:id", requireMasterAdminRole, async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: "Invalid announcement ID." });
      return;
    }
    const active = typeof req.body?.active === "boolean" ? req.body.active : undefined;
    if (active === undefined) {
      res.status(400).json({ error: "Provide an active boolean to update this announcement." });
      return;
    }
    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(platformAnnouncementsTable)
        .set({ active, updatedAt: new Date() })
        .where(eq(platformAnnouncementsTable.id, id))
        .returning();
      if (!row) return null;
      await tx.insert(platformAdminAuditEventsTable).values(auditRow(req, res, {
        action: "ops.announcement_update",
        targetType: "announcement",
        targetId: row.id,
        changes: { active },
      }));
      return row;
    });
    if (!updated) {
      res.status(404).json({ error: "Announcement not found." });
      return;
    }
    res.json({ announcement: serializeAnnouncement(updated) });
  } catch (err) {
    next(err);
  }
});

router.delete("/super-admin/operations/announcements/:id", requireMasterAdminRole, async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: "Invalid announcement ID." });
      return;
    }
    const deleted = await db.transaction(async (tx) => {
      const [row] = await tx
        .delete(platformAnnouncementsTable)
        .where(eq(platformAnnouncementsTable.id, id))
        .returning();
      if (!row) return null;
      await tx.insert(platformAdminAuditEventsTable).values(auditRow(req, res, {
        action: "ops.announcement_delete",
        targetType: "announcement",
        targetId: row.id,
        changes: { title: row.title },
      }));
      return row;
    });
    if (!deleted) {
      res.status(404).json({ error: "Announcement not found." });
      return;
    }
    res.json({ deletedId: deleted.id });
  } catch (err) {
    next(err);
  }
});

router.get("/super-admin/operations/metrics", async (req, res, next) => {
  try {
    const rawRange = String(req.query.range ?? "30d");
    const rangeDays = rawRange === "7d" ? 7 : rawRange === "90d" ? 90 : 30;
    const metrics = await getPlatformOperationalMetrics(rangeDays);
    res.json(metrics);
  } catch (err) {
    next(err);
  }
});

router.get("/super-admin/operations/jobs", async (_req, res, next) => {
  try {
    res.json(await listPlatformJobsAndRuns(50));
  } catch (err) {
    next(err);
  }
});

router.post("/super-admin/operations/jobs/:runId/retry", requireMasterAdminRole, async (req, res, next) => {
  try {
    const runId = parsePositiveInt(req.params.runId);
    if (!runId) {
      res.status(400).json({ error: "Invalid job run ID." });
      return;
    }
    const actor = actorInfo(req, res);
    const result = await retryFailedPlatformJobRun({ runId, initiatedBy: actor.email });
    await db.insert(platformAdminAuditEventsTable).values(auditRow(req, res, {
      action: "ops.job_retry",
      targetType: "platform_job_run",
      targetId: result.id,
      changes: { retryOfId: runId, status: result.status, details: result.details },
    }));
    res.json({ run: result });
  } catch (err) {
    if (err instanceof PlatformJobError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    next(err);
  }
});

router.get("/super-admin/operations/health", async (_req, res, next) => {
  try {
    res.json(await getPlatformSystemHealth());
  } catch (err) {
    next(err);
  }
});

router.get("/super-admin/operations/database-role", requireMasterAdminRole, async (_req, res, next) => {
  try {
    const result = await db.execute(sql`
      SELECT current_user::text AS role,
             pg_roles.rolsuper AS "isSuperuser",
             pg_roles.rolbypassrls AS "bypassesRls"
      FROM pg_roles
      WHERE pg_roles.rolname = current_user
    `);
    const row = result.rows[0] as {
      role: string;
      isSuperuser: boolean;
      bypassesRls: boolean;
    } | undefined;

    if (!row) {
      res.status(503).json({ error: "The database runtime role could not be resolved." });
      return;
    }

    res.json({ ...row, checkedAt: new Date().toISOString() });
  } catch (err) {
    next(err);
  }
});

router.get("/super-admin/operations/pricing", async (_req, res, next) => {
  try {
    res.json(await listLiveStripeBillingPlans());
  } catch (err) {
    next(err);
  }
});

function parsePricingUpdateBody(body: Record<string, unknown>) {
  const productId = typeof body.productId === "string" ? body.productId.trim() : "";
  const unitAmountCents = Number(body.unitAmountCents);
  const currency = typeof body.currency === "string" ? body.currency.trim().toLowerCase() : "usd";
  const interval: "month" | "year" | null = body.interval === "year" ? "year" : body.interval === "month" ? "month" : null;
  const nickname = typeof body.nickname === "string" ? body.nickname.trim().slice(0, 120) : null;
  if (!productId || !interval || !Number.isInteger(unitAmountCents) || unitAmountCents < 0 || unitAmountCents > 100_000_000) {
    return { error: "Provide a valid Stripe productId, interval (month or year), and amount in cents." };
  }
  if (!/^[a-z]{3}$/.test(currency)) {
    return { error: "Currency must be a 3-letter ISO code (e.g. usd)." };
  }
  return { data: { productId, unitAmountCents, currency, interval, nickname } };
}

router.post("/super-admin/operations/pricing/update", requireMasterAdminRole, async (req, res, next) => {
  try {
    const parsed = parsePricingUpdateBody((req.body ?? {}) as Record<string, unknown>);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const updated = await updateStripeProductPrice(parsed.data);
    await db.insert(platformAdminAuditEventsTable).values(auditRow(req, res, {
      action: "ops.pricing_update",
      targetType: "stripe_product",
      targetId: parsed.data.productId,
      changes: updated,
    }));
    res.json({ pricing: updated });
  } catch (err) {
    next(err);
  }
});

const EMPTY_USAGE = { storageBytes: 0, egressBytes: 0, requests: 0, processingUnits: 0 };
const EMPTY_FILES = { activeFiles: 0, activeBytes: 0, driveSyncedFiles: 0 };

function formatTenantStorageCostRow(
  org: { id: number; slug: string; name: string; planTier: string; storageBucket: string | null; status: string },
  usage = EMPTY_USAGE,
  files = EMPTY_FILES,
) {
  const storageBytes = Math.max(Number(usage.storageBytes), Number(files.activeBytes));
  const egressBytes = Number(usage.egressBytes);
  const requests = Number(usage.requests);
  const processingUnits = Number(usage.processingUnits);
  const quotaBytes = PLAN_STORAGE_QUOTA_BYTES[org.planTier] ?? PLAN_STORAGE_QUOTA_BYTES.trial;
  return {
    organizationId: org.id,
    slug: org.slug,
    name: org.name,
    planTier: org.planTier,
    status: org.status,
    storageBucket: org.storageBucket || "shared (tenants/{id}/...)",
    activeFiles: Number(files.activeFiles),
    driveSyncedFiles: Number(files.driveSyncedFiles),
    storageBytes,
    egressBytes,
    requests,
    processingUnits,
    quotaBytes,
    costCents: estimateMonthlyStorageCostCents({ storageBytes, egressBytes, requests, processingUnits }),
  };
}

router.get("/super-admin/operations/storage-costs", async (req, res, next) => {
  try {
    const rawMonth = typeof req.query.month === "string" ? req.query.month.trim() : "";
    const month = /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : currentUsageMonth();

    const [orgs, usageRows, fileStats, googleDrive] = await Promise.all([
      db
        .select({
          id: organizationsTable.id,
          slug: organizationsTable.slug,
          name: organizationsTable.name,
          planTier: organizationsTable.planTier,
          storageBucket: organizationsTable.storageBucket,
          status: organizationsTable.status,
        })
        .from(organizationsTable)
        .orderBy(asc(organizationsTable.id)),
      db
        .select()
        .from(tenantStorageUsageTable)
        .where(eq(tenantStorageUsageTable.month, month)),
      db
        .select({
          organizationId: tenantFilesTable.organizationId,
          activeFiles: sql<number>`COUNT(*)::integer`,
          activeBytes: sql<number>`COALESCE(SUM(${tenantFilesTable.sizeBytes}), 0)::bigint`,
          driveSyncedFiles: sql<number>`COUNT(${tenantFilesTable.googleDriveFileId})::integer`,
        })
        .from(tenantFilesTable)
        .where(ne(tenantFilesTable.status, "deleted"))
        .groupBy(tenantFilesTable.organizationId),
      getGoogleDriveStatus(),
    ]);

    const usageByOrg = new Map(usageRows.map((row) => [row.organizationId, row]));
    const filesByOrg = new Map(fileStats.map((row) => [row.organizationId, row]));
    const tenants = orgs.map((org) => formatTenantStorageCostRow(org, usageByOrg.get(org.id), filesByOrg.get(org.id)));

    const totals = tenants.reduce(
      (acc, t) => {
        acc.activeFiles += t.activeFiles;
        acc.driveSyncedFiles += t.driveSyncedFiles;
        acc.storageBytes += t.storageBytes;
        acc.egressBytes += t.egressBytes;
        acc.requests += t.requests;
        acc.processingUnits += t.processingUnits;
        acc.totalCostCents += t.costCents.totalCents;
        return acc;
      },
      { activeFiles: 0, driveSyncedFiles: 0, storageBytes: 0, egressBytes: 0, requests: 0, processingUnits: 0, totalCostCents: 0 },
    );

    res.json({
      month,
      rates: STORAGE_COST_RATES,
      googleDrive,
      totals,
      tenants,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
