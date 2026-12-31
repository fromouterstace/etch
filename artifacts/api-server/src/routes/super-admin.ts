import { Router, type IRouter, type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { and, asc, desc, eq, gte, ilike, inArray, or, sql } from "drizzle-orm";
import { normalizePublicHttpUrl } from "../lib/safe-public-fetch";
import {
  aiExecutionLogsTable,
  aiProviderConfigsTable,
  birthstonesTable,
  tenantFilesTable,
  tenantStorageUsageTable,
  bundlePhotosTable,
  bundlesTable,
  clientsTable,
  containersTable,
  db,
  emailProviderConfigsTable,
  materialOrderCodesTable,
  materialOrdersTable,
  movementMemosTable,
  organizationFacilitiesTable,
  organizationInvitationsTable,
  organizationMembershipsTable,
  organizationsTable,
  organizationUsageEventsTable,
  platformAdminAccountControlsTable,
  platformAdminAuditEventsTable,
  platformAdminRolesTable,
  physicalContainersTable,
  procurementPlanLinesTable,
  procurementPlansTable,
  salesQuotesTable,
  slabsTable,
  stoneSuppliersTable,
  superAdminSeoAuditsTable,
  tenantSeoAuditsTable,
  supplierInvoicesTable,
  supplierInvoiceItemsTable,
  supplierPackingListItemsTable,
  supplierPackingListsTable,
  ordersTable,
  slabCostLedgerTable,
  paymentTransactionsTable,
  salesInvoiceItemsTable,
  salesInvoicesTable,
  warehouseDensTable,
  suppliersTable,
  systemUsersTable,
  userActivityEventsTable,
  usersTable,
  PLAN_TIERS,
  type PlanTier,
  type PlatformAdminRole,
} from "@workspace/db";
import { listMaterialCatalog } from "../lib/material-catalog";
import { runSeoAeoGeoAudit } from "../lib/seoAeoGeoAudit";
import { isValidEmailAddress } from "../lib/email-validation";
import {
  AdminStripeBillingError,
  createAdminFullInvoiceRefund,
  getOrganizationAdminBilling,
} from "../lib/stripeAdminBilling";
import {
  computeActiveUserMetrics,
  formatUtcDate,
  getPlatformAdminRole,
  isMasterAdminIdentity,
  isAbandonedCart,
  SUPER_ADMIN_EMAIL,
} from "../lib/superAdmin";
import { trustedRlsContextMiddleware } from "../middlewares/rlsContextMiddleware";
import {
  computeTrialDaysRemaining,
  isTrialExpired,
  PLAN_LIMITS,
  resolveEffectivePlanTier,
} from "../lib/usageQuotas";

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

function requireMasterAdminRole(req: Request, res: Response, next: NextFunction) {
  if (res.locals.platformAdminRole !== "master_admin") {
    res.status(403).json({ error: "Master-admin privileges required." });
    return;
  }
  next();
}

function requireMasterAdmin(req: Request, res: Response, next: NextFunction) {
  if (!isMasterAdminIdentity((res.locals.platformAdminActor as Request["user"])?.email ?? req.user?.email)) {
    res.status(403).json({ error: "Master-admin privileges required." });
    return;
  }
  next();
}

function auditValues(
  req: Request,
  res: Response,
  input: { action: string; targetType: string; targetId?: string | number | null; changes?: unknown },
) {
  const actor = (res.locals.platformAdminActor as Request["user"]) ?? req.platformAdminActor ?? req.user!;
  return {
    actorId: actor.id,
    actorEmail: actor.email ?? "unknown",
    actorRole: String(res.locals.platformAdminRole),
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId == null ? null : String(input.targetId),
    reason: String(res.locals.adminReason),
    changes: input.changes ?? {},
  };
}

async function recordAdminAction(
  req: Request,
  res: Response,
  input: { action: string; targetType: string; targetId?: string | number | null; changes?: unknown },
) {
  await db.insert(platformAdminAuditEventsTable).values(auditValues(req, res, input));
}

router.use(
  "/super-admin",
  platformAdminRateLimitMiddleware,
  requirePlatformAdmin,
  trustedRlsContextMiddleware,
);
router.use("/super-admin", requireAdminReason);

router.get("/super-admin/admin-roles", requireMasterAdminRole, async (req, res, next) => {
  try {
    await recordAdminAction(req, res, {
      action: "admin_roles.list",
      targetType: "platform_admin",
    });
    const roles = await db
      .select({
        userId: platformAdminRolesTable.userId,
        email: platformAdminRolesTable.email,
        role: platformAdminRolesTable.role,
        assignedBy: platformAdminRolesTable.assignedBy,
        createdAt: platformAdminRolesTable.createdAt,
      })
      .from(platformAdminRolesTable)
      .orderBy(asc(platformAdminRolesTable.email));
    res.json({
      masterAdminEmail: SUPER_ADMIN_EMAIL,
      roles: roles.map((role) => ({ ...role, createdAt: role.createdAt.toISOString() })),
    });
  } catch (err) {
    next(err);
  }
});

router.post("/super-admin/admin-roles", requireMasterAdmin, async (req, res, next) => {
  try {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const role = req.body?.role as PlatformAdminRole;
    if (!isValidEmailAddress(email)) {
      res.status(400).json({ error: "Enter a valid admin email address." });
      return;
    }
    if (email === SUPER_ADMIN_EMAIL) {
      res.status(400).json({ error: "The master-admin account is managed by the root identity." });
      return;
    }
    if (role !== "master_admin" && role !== "support" && role !== "read_only") {
      res.status(400).json({ error: "Role must be master_admin, support, or read_only." });
      return;
    }
    const [user] = await db
      .select({ id: usersTable.id, email: usersTable.email })
      .from(usersTable)
      .where(ilike(usersTable.email, email))
      .limit(1);
    if (!user) {
      res.status(404).json({ error: "That user must sign in before receiving a platform role." });
      return;
    }

    await db.transaction(async (tx) => {
      await tx
        .insert(platformAdminRolesTable)
        .values({
          userId: user.id,
          email: user.email ?? email,
          role,
          assignedBy: (res.locals.platformAdminActor as Request["user"])?.email ?? req.user?.email ?? req.user!.id,
        })
        .onConflictDoUpdate({
          target: platformAdminRolesTable.userId,
          set: {
            email: user.email ?? email,
            role,
            assignedBy: (res.locals.platformAdminActor as Request["user"])?.email ?? req.user?.email ?? req.user!.id,
            updatedAt: new Date(),
          },
        });
      await tx.insert(platformAdminAuditEventsTable).values(
        auditValues(req, res, {
          action: "admin_roles.assign",
          targetType: "platform_admin",
          targetId: user.id,
          changes: { email: user.email ?? email, role },
        }),
      );
    });
    res.status(201).json({ userId: user.id, email: user.email ?? email, role });
  } catch (err) {
    next(err);
  }
});

router.delete("/super-admin/admin-roles/:userId", requireMasterAdmin, async (req, res, next) => {
  try {
    const userId = typeof req.params.userId === "string" ? req.params.userId.trim() : "";
    const [existing] = await db
      .select({
        userId: platformAdminRolesTable.userId,
        email: platformAdminRolesTable.email,
        role: platformAdminRolesTable.role,
      })
      .from(platformAdminRolesTable)
      .where(eq(platformAdminRolesTable.userId, userId))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: "Platform admin role not found." });
      return;
    }
    await db.transaction(async (tx) => {
      await tx.delete(platformAdminRolesTable).where(eq(platformAdminRolesTable.userId, userId));
      await tx.insert(platformAdminAuditEventsTable).values(
        auditValues(req, res, {
          action: "admin_roles.remove",
          targetType: "platform_admin",
          targetId: userId,
          changes: { email: existing.email, previousRole: existing.role },
        }),
      );
    });
    res.json({ removed: true, userId });
  } catch (err) {
    next(err);
  }
});

router.get("/super-admin/audit-events", async (req, res, next) => {
  try {
    const rawLimit = Number(req.query.limit);
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 50;
    await recordAdminAction(req, res, {
      action: "audit_log.view",
      targetType: "platform_admin_audit",
      changes: { limit },
    });
    const events = await db
      .select()
      .from(platformAdminAuditEventsTable)
      .orderBy(desc(platformAdminAuditEventsTable.createdAt))
      .limit(limit);
    res.json({
      events: events.map((event) => ({
        ...event,
        createdAt: event.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

type AdminLookupUserRow = {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  createdAt: Date;
};
type AdminLookupOrgRow = {
  id: number;
  slug: string;
  name: string;
  domain: string | null;
  websiteUrl: string | null;
  status: string;
  planTier: string;
  stripeSubscriptionId: string | null;
  createdAt: Date;
};
type AdminLookupMembershipRow = {
  userId: string;
  organizationId: number;
  role: string;
  isActive: boolean;
  organizationName: string;
  organizationSlug: string;
  planTier: string;
  stripeSubscriptionId: string | null;
  organizationCreatedAt: Date;
  userEmail: string | null;
  userFirstName: string | null;
  userLastName: string | null;
  userCode: string | null;
  team: string | null;
};
type AdminLookupRecords = {
  users: AdminLookupUserRow[];
  organizations: AdminLookupOrgRow[];
  memberships: AdminLookupMembershipRow[];
};
type AdminLookupStats = {
  latestByUser: Map<string, Date>;
  latestByOrg: Map<number, Date>;
  seatsByOrg: Map<number, number>;
  slabsByOrg: Map<number, number>;
  usageByOrg: Map<number, Record<string, number>>;
  linkedOrganizationsByUser: Map<string, AdminLookupMembershipRow[]>;
  usersByOrg: Map<number, AdminLookupMembershipRow[]>;
};

async function fetchAdminLookupRecords(query: string): Promise<AdminLookupRecords> {
  const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
  const numericId = /^\d+$/.test(query) ? Number(query) : null;
  const users = await db
    .select({
      id: usersTable.id,
      email: usersTable.email,
      firstName: usersTable.firstName,
      lastName: usersTable.lastName,
      createdAt: usersTable.createdAt,
    })
    .from(usersTable)
    .where(or(eq(usersTable.id, query), ilike(usersTable.email, pattern)))
    .orderBy(desc(usersTable.createdAt))
    .limit(30);
  const organizations = await db
    .select({
      id: organizationsTable.id,
      slug: organizationsTable.slug,
      name: organizationsTable.name,
      domain: organizationsTable.ownerEmailDomain,
      websiteUrl: organizationsTable.websiteUrl,
      status: organizationsTable.status,
      planTier: organizationsTable.planTier,
      stripeSubscriptionId: organizationsTable.stripeSubscriptionId,
      createdAt: organizationsTable.createdAt,
    })
    .from(organizationsTable)
    .where(
      or(
        ...(numericId == null ? [] : [eq(organizationsTable.id, numericId)]),
        ilike(organizationsTable.slug, pattern),
        ilike(organizationsTable.name, pattern),
        ilike(organizationsTable.ownerEmailDomain, pattern),
        ilike(organizationsTable.websiteUrl, pattern),
      ),
    )
    .orderBy(desc(organizationsTable.createdAt))
    .limit(30);
  const userIds = users.map((user) => user.id);
  const organizationIds = organizations.map((org) => org.id);
  const filters = [
    ...(userIds.length ? [inArray(organizationMembershipsTable.userId, userIds)] : []),
    ...(organizationIds.length ? [inArray(organizationMembershipsTable.organizationId, organizationIds)] : []),
  ];
  const memberships = filters.length
    ? await db
        .select({
          userId: organizationMembershipsTable.userId,
          organizationId: organizationMembershipsTable.organizationId,
          role: organizationMembershipsTable.role,
          isActive: organizationMembershipsTable.isActive,
          organizationName: organizationsTable.name,
          organizationSlug: organizationsTable.slug,
          planTier: organizationsTable.planTier,
          stripeSubscriptionId: organizationsTable.stripeSubscriptionId,
          organizationCreatedAt: organizationsTable.createdAt,
          userEmail: usersTable.email,
          userFirstName: usersTable.firstName,
          userLastName: usersTable.lastName,
          userCode: systemUsersTable.userCode,
          team: systemUsersTable.team,
        })
        .from(organizationMembershipsTable)
        .innerJoin(usersTable, eq(organizationMembershipsTable.userId, usersTable.id))
        .innerJoin(organizationsTable, eq(organizationMembershipsTable.organizationId, organizationsTable.id))
        .leftJoin(systemUsersTable, eq(organizationMembershipsTable.systemUserId, systemUsersTable.id))
        .where(or(...filters))
    : [];
  return { users, organizations, memberships };
}

async function loadAdminLookupActivity(userIds: string[], organizationIds: number[]) {
  const filters = [
    ...(userIds.length ? [inArray(userActivityEventsTable.userId, userIds)] : []),
    ...(organizationIds.length ? [inArray(userActivityEventsTable.organizationId, organizationIds)] : []),
  ];
  const byUser = new Map<string, Date>();
  const byOrg = new Map<number, Date>();
  if (!filters.length) return { byUser, byOrg };
  const rows = await db
    .select({
      userId: userActivityEventsTable.userId,
      organizationId: userActivityEventsTable.organizationId,
      lastSeenAt: sql<Date>`max(${userActivityEventsTable.lastSeenAt})`,
    })
    .from(userActivityEventsTable)
    .where(or(...filters))
    .groupBy(userActivityEventsTable.userId, userActivityEventsTable.organizationId);
  for (const row of rows) {
    const seenAt = row.lastSeenAt instanceof Date ? row.lastSeenAt : new Date(row.lastSeenAt);
    if (!Number.isFinite(seenAt.getTime())) continue;
    if (!byUser.has(row.userId) || seenAt > byUser.get(row.userId)!) byUser.set(row.userId, seenAt);
    if (!byOrg.has(row.organizationId) || seenAt > byOrg.get(row.organizationId)!) byOrg.set(row.organizationId, seenAt);
  }
  return { byUser, byOrg };
}

async function loadAdminLookupUsage(organizationIds: number[]) {
  const usageByOrg = new Map<number, Record<string, number>>();
  const seatsByOrg = new Map<number, number>();
  const slabsByOrg = new Map<number, number>();
  if (!organizationIds.length) return { usageByOrg, seatsByOrg, slabsByOrg };
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const [usage, seats, slabs] = await Promise.all([
    db
      .select({
        organizationId: organizationUsageEventsTable.organizationId,
        metric: organizationUsageEventsTable.metric,
        units: sql<number>`coalesce(sum(${organizationUsageEventsTable.units}), 0)::int`,
      })
      .from(organizationUsageEventsTable)
      .where(and(inArray(organizationUsageEventsTable.organizationId, organizationIds), gte(organizationUsageEventsTable.createdAt, monthStart)))
      .groupBy(organizationUsageEventsTable.organizationId, organizationUsageEventsTable.metric),
    db
      .select({ organizationId: systemUsersTable.organizationId, count: sql<number>`count(*)::int` })
      .from(systemUsersTable)
      .where(and(inArray(systemUsersTable.organizationId, organizationIds), eq(systemUsersTable.isActive, true)))
      .groupBy(systemUsersTable.organizationId),
    db
      .select({ organizationId: slabsTable.organizationId, count: sql<number>`count(*)::int` })
      .from(slabsTable)
      .where(and(inArray(slabsTable.organizationId, organizationIds), eq(slabsTable.status, 1)))
      .groupBy(slabsTable.organizationId),
  ]);
  for (const row of usage) {
    const metrics = usageByOrg.get(row.organizationId) ?? {};
    metrics[row.metric] = Number(row.units);
    usageByOrg.set(row.organizationId, metrics);
  }
  for (const row of seats) seatsByOrg.set(row.organizationId, Number(row.count));
  for (const row of slabs) slabsByOrg.set(row.organizationId, Number(row.count));
  return { usageByOrg, seatsByOrg, slabsByOrg };
}

function groupAdminLookupMemberships(memberships: AdminLookupMembershipRow[]) {
  const linkedOrganizationsByUser = new Map<string, AdminLookupMembershipRow[]>();
  const usersByOrg = new Map<number, AdminLookupMembershipRow[]>();
  for (const membership of memberships) {
    const linked = linkedOrganizationsByUser.get(membership.userId) ?? [];
    linked.push(membership);
    linkedOrganizationsByUser.set(membership.userId, linked);
    const users = usersByOrg.get(membership.organizationId) ?? [];
    users.push(membership);
    usersByOrg.set(membership.organizationId, users);
  }
  return { linkedOrganizationsByUser, usersByOrg };
}

function buildAdminLookupStats(
  activity: { byUser: Map<string, Date>; byOrg: Map<number, Date> },
  usage: Awaited<ReturnType<typeof loadAdminLookupUsage>>,
  records: AdminLookupRecords,
): AdminLookupStats {
  return {
    latestByUser: activity.byUser,
    latestByOrg: activity.byOrg,
    ...usage,
    ...groupAdminLookupMemberships(records.memberships),
  };
}

function lookupOrgUsage(stats: AdminLookupStats, organizationId: number) {
  return {
    activeSeats: stats.seatsByOrg.get(organizationId) ?? 0,
    activeSlabs: stats.slabsByOrg.get(organizationId) ?? 0,
    monthToDateAiUsage: stats.usageByOrg.get(organizationId) ?? {},
  };
}

function mapAdminLookupUsers(
  users: AdminLookupUserRow[],
  stats: AdminLookupStats,
  accountControls: Map<string, typeof platformAdminAccountControlsTable.$inferSelect>,
) {
  return users.map((user) => ({
    ...user,
    accountStatus: accountControls.get(user.id)?.status ?? "active",
    emailVerifiedByAdmin: accountControls.get(user.id)?.emailVerifiedOverrideAt != null,
    recoverUntil: accountControls.get(user.id)?.recoverUntil?.toISOString() ?? null,
    mergedIntoUserId: accountControls.get(user.id)?.mergedIntoUserId ?? null,
    createdAt: user.createdAt.toISOString(),
    lastActiveAt: stats.latestByUser.get(user.id)?.toISOString() ?? null,
    linkedAccounts: (stats.linkedOrganizationsByUser.get(user.id) ?? []).map((membership) => ({
      organizationId: membership.organizationId,
      organizationName: membership.organizationName,
      organizationSlug: membership.organizationSlug,
      membershipRole: membership.role,
      membershipActive: membership.isActive,
      userCode: membership.userCode,
      team: membership.team,
      authProvider: user.id.includes(":") ? user.id.split(":", 1)[0] : "Replit",
      planTier: resolveEffectivePlanTier({
        storedTier: membership.planTier,
        stripeSubscriptionId: membership.stripeSubscriptionId,
      }),
      signupDate: membership.organizationCreatedAt.toISOString(),
      usage: lookupOrgUsage(stats, membership.organizationId),
    })),
  }));
}

function mapAdminLookupOrganizations(organizations: AdminLookupOrgRow[], stats: AdminLookupStats) {
  return organizations.map((organization) => ({
    ...organization,
    planTier: resolveEffectivePlanTier({
      storedTier: organization.planTier,
      stripeSubscriptionId: organization.stripeSubscriptionId,
    }),
    createdAt: organization.createdAt.toISOString(),
    lastActiveAt: stats.latestByOrg.get(organization.id)?.toISOString() ?? null,
    usage: lookupOrgUsage(stats, organization.id),
    linkedAccounts: (stats.usersByOrg.get(organization.id) ?? []).map((membership) => ({
      userId: membership.userId,
      email: membership.userEmail,
      firstName: membership.userFirstName,
      lastName: membership.userLastName,
      membershipRole: membership.role,
      membershipActive: membership.isActive,
      userCode: membership.userCode,
      team: membership.team,
      authProvider: membership.userId.includes(":") ? membership.userId.split(":", 1)[0] : "Replit",
    })),
  }));
}

router.get("/super-admin/lookup", async (req, res, next) => {
  try {
    const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (query.length < 2 || query.length > 200) {
      res.status(400).json({ error: "Search must be between 2 and 200 characters." });
      return;
    }
    const records = await fetchAdminLookupRecords(query);
    const userIds = records.users.map((user) => user.id);
    const organizationIds = [...new Set([
      ...records.organizations.map((org) => org.id),
      ...records.memberships.map((membership) => membership.organizationId),
    ])];
    const [activity, usage, accountControlRows] = await Promise.all([
      loadAdminLookupActivity(userIds, organizationIds),
      loadAdminLookupUsage(organizationIds),
      userIds.length
        ? db.select().from(platformAdminAccountControlsTable).where(inArray(platformAdminAccountControlsTable.userId, userIds))
        : Promise.resolve([]),
    ]);
    const accountControls = new Map(accountControlRows.map((row) => [row.userId, row]));
    const stats = buildAdminLookupStats(activity, usage, records);
    await recordAdminAction(req, res, {
      action: "lookup.search",
      targetType: "user_or_organization",
      targetId: query,
      changes: { userCount: records.users.length, organizationCount: records.organizations.length },
    });
    res.json({
      query,
      users: mapAdminLookupUsers(records.users, stats, accountControls),
      organizations: mapAdminLookupOrganizations(records.organizations, stats),
    });
  } catch (err) {
    next(err);
  }
});

async function loadOrganizationOwnersMap() {
  const ownerMembers = await db
    .select({
      organizationId: organizationMembershipsTable.organizationId,
      role: organizationMembershipsTable.role,
      email: usersTable.email,
      firstName: usersTable.firstName,
      lastName: usersTable.lastName,
    })
    .from(organizationMembershipsTable)
    .innerJoin(usersTable, eq(usersTable.id, organizationMembershipsTable.userId));

  const ownerByOrg = new Map<number, { ownerEmail: string | null; ownerName: string | null }>();
  for (const m of ownerMembers) {
    if (!ownerByOrg.has(m.organizationId) || m.role === "owner") {
      const fullName = [m.firstName, m.lastName].filter(Boolean).join(" ").trim() || null;
      ownerByOrg.set(m.organizationId, { ownerEmail: m.email ?? null, ownerName: fullName });
    }
  }
  return ownerByOrg;
}

router.get("/super-admin/overview", async (req, res, next) => {
  try {
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
    const activityCutoff = formatUtcDate(new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000));

    const [orgs, seats, invites, slabs, usageEvents, activityEvents, quotes] = await Promise.all([
      db.select().from(organizationsTable).orderBy(asc(organizationsTable.id)),
      db
        .select({
          organizationId: systemUsersTable.organizationId,
          total: sql<number>`count(*)::int`,
        })
        .from(systemUsersTable)
        .where(eq(systemUsersTable.isActive, true))
        .groupBy(systemUsersTable.organizationId),
      db
        .select({
          organizationId: organizationInvitationsTable.organizationId,
          total: sql<number>`count(*)::int`,
        })
        .from(organizationInvitationsTable)
        .where(eq(organizationInvitationsTable.status, "pending"))
        .groupBy(organizationInvitationsTable.organizationId),
      db
        .select({
          organizationId: slabsTable.organizationId,
          total: sql<number>`count(*)::int`,
        })
        .from(slabsTable)
        .where(eq(slabsTable.status, 1))
        .groupBy(slabsTable.organizationId),
      db
        .select({
          organizationId: organizationUsageEventsTable.organizationId,
          total: sql<number>`coalesce(sum(${organizationUsageEventsTable.units}), 0)::int`,
        })
        .from(organizationUsageEventsTable)
        .where(gte(organizationUsageEventsTable.createdAt, monthStart))
        .groupBy(organizationUsageEventsTable.organizationId),
      db
        .select({
          organizationId: userActivityEventsTable.organizationId,
          userId: userActivityEventsTable.userId,
          activityDate: userActivityEventsTable.activityDate,
        })
        .from(userActivityEventsTable)
        .where(gte(userActivityEventsTable.activityDate, activityCutoff)),
      db
        .select({
          organizationId: salesQuotesTable.organizationId,
          status: salesQuotesTable.status,
          stage: salesQuotesTable.stage,
          totalAmount: salesQuotesTable.totalAmount,
          paidAt: salesQuotesTable.paidAt,
          cancelledAt: salesQuotesTable.cancelledAt,
          createdAt: salesQuotesTable.createdAt,
        })
        .from(salesQuotesTable)
        .where(eq(salesQuotesTable.status, 1)),
    ]);

    const ownerByOrg = await loadOrganizationOwnersMap();

    const seatMap = new Map<number, number>();
    for (const r of seats) seatMap.set(r.organizationId, (seatMap.get(r.organizationId) ?? 0) + Number(r.total));
    for (const r of invites) seatMap.set(r.organizationId, (seatMap.get(r.organizationId) ?? 0) + Number(r.total));

    const slabMap = new Map(slabs.map((r) => [r.organizationId, Number(r.total)]));
    const aiMap = new Map(usageEvents.map((r) => [r.organizationId, Number(r.total)]));
    const completedOrgs = orgs.filter((org) => org.onboardingComplete);
    const completedOrganizationIds = new Set(completedOrgs.map((org) => org.id));
    const incompleteSignups = orgs
      .filter((org) => !org.onboardingComplete)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((org) => {
        const owner = ownerByOrg.get(org.id);
        return {
          id: org.id,
          slug: org.slug,
          name: org.name,
          ownerEmail: owner?.ownerEmail ?? null,
          ownerName: owner?.ownerName ?? null,
          createdAt: org.createdAt.toISOString(),
        };
      });
    const activeMetrics = computeActiveUserMetrics(
      activityEvents.filter((event) => completedOrganizationIds.has(event.organizationId)),
      now,
    );

    const abandonedByOrg = new Map<number, { count: number; valueUsd: number }>();
    let totalAbandonedCount = 0;
    let totalAbandonedValueUsd = 0;

    for (const q of quotes) {
      if (!completedOrganizationIds.has(q.organizationId)) continue;
      if (!isAbandonedCart(q, now)) continue;
      totalAbandonedCount += 1;
      totalAbandonedValueUsd += q.totalAmount ?? 0;
      const cur = abandonedByOrg.get(q.organizationId) ?? { count: 0, valueUsd: 0 };
      cur.count += 1;
      cur.valueUsd += q.totalAmount ?? 0;
      abandonedByOrg.set(q.organizationId, cur);
    }

    const organizationRows = completedOrgs.map((org) => {
      const planTier = resolveEffectivePlanTier({
        storedTier: org.planTier,
        stripeSubscriptionId: org.stripeSubscriptionId,
      });
      const act = activeMetrics.byOrganization.get(org.id) ?? { dau: 0, wau: 0, mau: 0 };
      const ab = abandonedByOrg.get(org.id) ?? { count: 0, valueUsd: 0 };
      return {
        id: org.id,
        slug: org.slug,
        name: org.name,
        status: org.status,
        planTier,
        planLabel: PLAN_LIMITS[planTier].label,
        stripeSubscriptionId: org.stripeSubscriptionId,
        trialEndsAt: org.trialEndsAt ? org.trialEndsAt.toISOString() : null,
        trialExpired: isTrialExpired(org, now),
        trialDaysRemaining:
          planTier === "trial" ? computeTrialDaysRemaining(org.trialEndsAt, now) : null,
        seats: seatMap.get(org.id) ?? 0,
        activeSlabs: slabMap.get(org.id) ?? 0,
        monthlyAiIngests: aiMap.get(org.id) ?? 0,
        dau: act.dau,
        wau: act.wau,
        mau: act.mau,
        abandonedCartsCount: ab.count,
        abandonedCartsValueUsd: Math.round(ab.valueUsd * 100) / 100,
        createdAt: org.createdAt.toISOString(),
      };
    });

    await recordAdminAction(req, res, {
      action: "overview.view",
      targetType: "platform",
      changes: { organizationCount: organizationRows.length },
    });
    res.json({
      generatedAt: now.toISOString(),
      summary: {
        dau: activeMetrics.overall.dau,
        wau: activeMetrics.overall.wau,
        mau: activeMetrics.overall.mau,
        totalOrganizations: organizationRows.length,
        activeOrganizations: completedOrgs.filter((o) => o.status === "active").length,
        suspendedOrganizations: completedOrgs.filter((o) => o.status === "suspended").length,
        incompleteOrganizations: incompleteSignups.length,
        totalActiveSlabs: organizationRows.reduce((s, o) => s + o.activeSlabs, 0),
        totalMonthlyAiIngests: organizationRows.reduce((s, o) => s + o.monthlyAiIngests, 0),
        abandonedCartsCount: totalAbandonedCount,
        abandonedCartsValueUsd: Math.round(totalAbandonedValueUsd * 100) / 100,
      },
      organizations: organizationRows,
      incompleteSignups,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/super-admin/organizations/:orgId/status", requireMasterAdminRole, async (req, res, next) => {
  try {
    const orgId = Number(req.params.orgId);
    const nextStatus = req.body?.status;
    if (!Number.isInteger(orgId) || orgId <= 0) {
      res.status(400).json({ error: "Invalid organization ID." });
      return;
    }
    if (nextStatus !== "active" && nextStatus !== "suspended") {
      res.status(400).json({ error: "status must be 'active' or 'suspended'." });
      return;
    }

    const updated = await db.transaction(async (tx) => {
      const [org] = await tx
        .select({ id: organizationsTable.id, slug: organizationsTable.slug, status: organizationsTable.status })
        .from(organizationsTable)
        .where(eq(organizationsTable.id, orgId))
        .limit(1);
      if (!org) return null;
      const [row] = await tx
        .update(organizationsTable)
        .set({ status: nextStatus, updatedAt: new Date() })
        .where(eq(organizationsTable.id, orgId))
        .returning();
      if (!row) return null;
      await tx.insert(platformAdminAuditEventsTable).values(
        auditValues(req, res, {
          action: "organization.status_change",
          targetType: "organization",
          targetId: orgId,
          changes: { before: { status: org.status }, after: { status: row.status } },
        }),
      );
      return row;
    });

    if (!updated) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }

    res.json({
      id: updated.id,
      slug: updated.slug,
      name: updated.name,
      status: updated.status,
    });
  } catch (err) {
    next(err);
  }
});

router.get("/super-admin/organization-billing", async (req, res, next) => {
  try {
    const organizationId = Number(req.query.orgId);
    if (!Number.isInteger(organizationId) || organizationId <= 0) {
      res.status(400).json({ error: "Invalid organization ID." });
      return;
    }
    const [organization] = await db
      .select({
        id: organizationsTable.id,
        slug: organizationsTable.slug,
        name: organizationsTable.name,
        planTier: organizationsTable.planTier,
        trialEndsAt: organizationsTable.trialEndsAt,
        stripeCustomerId: organizationsTable.stripeCustomerId,
        stripeSubscriptionId: organizationsTable.stripeSubscriptionId,
      })
      .from(organizationsTable)
      .where(eq(organizationsTable.id, organizationId))
      .limit(1);
    if (!organization) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }
    const billing = await getOrganizationAdminBilling(organization.id);
    await recordAdminAction(req, res, {
      action: "billing.view",
      targetType: "organization",
      targetId: organization.id,
      changes: { invoiceCount: billing?.invoices.length ?? 0 },
    });
    res.json({
      organization: {
        id: organization.id,
        slug: organization.slug,
        name: organization.name,
        planTier: organization.planTier as PlanTier,
        planLabel: PLAN_LIMITS[organization.planTier as PlanTier]?.label ?? organization.planTier,
        trialEndsAt: organization.trialEndsAt?.toISOString() ?? null,
        stripeCustomerId: organization.stripeCustomerId,
        stripeSubscriptionId: organization.stripeSubscriptionId,
      },
      billing,
    });
  } catch (err) {
    next(err);
  }
});

function parseOrganizationId(raw: unknown): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

type AdminOrganization = typeof organizationsTable.$inferSelect;

async function findAdminOrganization(organizationId: number): Promise<AdminOrganization | null> {
  const [organization] = await db
    .select()
    .from(organizationsTable)
    .where(eq(organizationsTable.id, organizationId))
    .limit(1);
  return organization ?? null;
}

function trialAccessBlockReason(
  organization: AdminOrganization,
  billing: Awaited<ReturnType<typeof getOrganizationAdminBilling>>,
): string | null {
  const hasStripeRelationship = Boolean(organization.stripeCustomerId || organization.stripeSubscriptionId);
  if (!hasStripeRelationship) return null;
  if (!billing?.stripeDataAvailable) return "Stripe subscription status is not available; review billing before changing trial access.";
  if (billing.hasActiveSubscription) return "Cancel active Stripe subscriptions before changing trial access.";
  if (organization.stripeSubscriptionId && billing.subscription?.status !== "canceled") {
    return "Verify the linked Stripe subscription is canceled before changing trial access.";
  }
  return null;
}

async function saveOrganizationPlan(
  organization: AdminOrganization,
  planTier: PlanTier,
  clearCanceledSubscription: boolean,
  req: Request,
  res: Response,
) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(organizationsTable)
      .set({
        planTier,
        ...(clearCanceledSubscription ? { stripeSubscriptionId: null } : {}),
        updatedAt: new Date(),
      })
      .where(eq(organizationsTable.id, organization.id))
      .returning();
    if (!row) return null;
    await tx.insert(platformAdminAuditEventsTable).values(auditValues(req, res, {
      action: "billing.plan_change",
      targetType: "organization",
      targetId: organization.id,
      changes: {
        before: { planTier: organization.planTier },
        after: { planTier: row.planTier },
        entitlementOnly: true,
        stripePriceChanged: false,
        clearedCanceledSubscription: clearCanceledSubscription,
      },
    }));
    return row;
  });
}

async function handleOrganizationPlanChange(req: Request, res: Response, next: NextFunction) {
  try {
    const organizationId = parseOrganizationId(req.params.orgId);
    if (!organizationId) {
      res.status(400).json({ error: "Invalid organization ID." });
      return;
    }
    const rawPlanTier = req.body?.planTier;
    if (typeof rawPlanTier !== "string" || !PLAN_TIERS.includes(rawPlanTier as PlanTier)) {
      res.status(400).json({ error: "Choose trial, starter, pro, or enterprise." });
      return;
    }
    const planTier = rawPlanTier as PlanTier;
    const organization = await findAdminOrganization(organizationId);
    if (!organization) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }
    const billing = planTier === "trial" ? await getOrganizationAdminBilling(organizationId) : null;
    const blockReason = planTier === "trial" ? trialAccessBlockReason(organization, billing) : null;
    if (blockReason) {
      res.status(409).json({ error: blockReason });
      return;
    }
    const clearCanceledSubscription = planTier === "trial" && billing?.subscription?.status === "canceled";
    const updated = await saveOrganizationPlan(organization, planTier, clearCanceledSubscription, req, res);
    if (!updated) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }
    res.json({ organizationId, planTier: updated.planTier });
  } catch (err) {
    next(err);
  }
}

async function saveTrialExtension(
  organization: AdminOrganization,
  days: number,
  clearCanceledSubscription: boolean,
  req: Request,
  res: Response,
) {
  const now = new Date();
  const priorTrialEnd = organization.trialEndsAt;
  const base = priorTrialEnd && priorTrialEnd > now ? priorTrialEnd : now;
  const nextTrialEnd = new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(organizationsTable)
      .set({
        trialEndsAt: nextTrialEnd,
        ...(clearCanceledSubscription ? { stripeSubscriptionId: null } : {}),
        updatedAt: now,
      })
      .where(eq(organizationsTable.id, organization.id))
      .returning();
    if (!row) return null;
    await tx.insert(platformAdminAuditEventsTable).values(auditValues(req, res, {
      action: "billing.trial_extend",
      targetType: "organization",
      targetId: organization.id,
      changes: {
        days,
        before: { trialEndsAt: priorTrialEnd?.toISOString() ?? null },
        after: { trialEndsAt: row.trialEndsAt?.toISOString() ?? null },
        clearedCanceledSubscription: clearCanceledSubscription,
      },
    }));
    return row;
  });
}

async function handleTrialExtension(req: Request, res: Response, next: NextFunction) {
  try {
    const organizationId = parseOrganizationId(req.params.orgId);
    if (!organizationId) {
      res.status(400).json({ error: "Invalid organization ID." });
      return;
    }
    const days = req.body?.days;
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      res.status(400).json({ error: "Trial extension must be a whole number of days from 1 to 365." });
      return;
    }
    const organization = await findAdminOrganization(organizationId);
    if (!organization) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }
    if (organization.planTier !== "trial") {
      res.status(409).json({ error: "Only organizations on the trial plan can have their trial extended." });
      return;
    }
    const billing = await getOrganizationAdminBilling(organizationId);
    const blockReason = trialAccessBlockReason(organization, billing);
    if (blockReason) {
      res.status(409).json({ error: blockReason });
      return;
    }
    const clearCanceledSubscription = billing?.subscription?.status === "canceled";
    const updated = await saveTrialExtension(organization, days, clearCanceledSubscription, req, res);
    if (!updated) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }
    res.json({ organizationId, trialEndsAt: updated.trialEndsAt?.toISOString() ?? null });
  } catch (err) {
    next(err);
  }
}

async function executeOrganizationRefund(
  organizationId: number,
  invoiceId: string,
  req: Request,
  res: Response,
) {
  const [organization] = await db
    .select({
      id: organizationsTable.id,
      stripeCustomerId: organizationsTable.stripeCustomerId,
      stripeSubscriptionId: organizationsTable.stripeSubscriptionId,
    })
    .from(organizationsTable)
    .where(eq(organizationsTable.id, organizationId))
    .limit(1);
  if (!organization) throw new AdminStripeBillingError("Organization not found.", 404);
  const billing = await getOrganizationAdminBilling(organizationId);
  const invoice = billing?.invoices.find((item) => item.id === invoiceId);
  if (!billing?.stripeDataAvailable || !invoice) {
    throw new AdminStripeBillingError("Invoice not found in this organization's billing records.", 404);
  }
  if (!invoice.canRefund) {
    throw new AdminStripeBillingError("This invoice is not eligible for a full refund.", 409);
  }
  const refund = await createAdminFullInvoiceRefund({
    organizationId,
    invoiceId,
    stripeCustomerId: organization.stripeCustomerId,
    stripeSubscriptionId: organization.stripeSubscriptionId,
    onRequest: async (details) => {
      await recordAdminAction(req, res, {
        action: "billing.refund_requested",
        targetType: "organization_invoice",
        targetId: invoiceId,
        changes: { organizationId, amount: details.amount, currency: details.currency, chargeId: details.chargeId },
      });
    },
  });
  await recordAdminAction(req, res, {
    action: "billing.refund_submitted",
    targetType: "organization_invoice",
    targetId: invoiceId,
    changes: { organizationId, refundId: refund.id, status: refund.status, amount: refund.amount, currency: refund.currency },
  });
  return { invoiceId, refundId: refund.id, status: refund.status, amount: refund.amount, currency: refund.currency };
}

async function handleStripeRefundError(error: unknown, req: Request, res: Response, next: NextFunction) {
  if (!(error instanceof AdminStripeBillingError)) {
    next(error);
    return;
  }
  if (error.refundRequested) {
    try {
      await recordAdminAction(req, res, {
        action: "billing.refund_failed",
        targetType: "organization_invoice",
        targetId: typeof req.body?.invoiceId === "string" ? req.body.invoiceId : null,
        changes: { organizationId: Number(req.params.orgId), message: error.message },
      });
    } catch (auditError) {
      next(auditError);
      return;
    }
  }
  res.status(error.statusCode).json({ error: error.message });
}

async function handleOrganizationRefund(req: Request, res: Response, next: NextFunction) {
  const organizationId = parseOrganizationId(req.params.orgId);
  const invoiceId = typeof req.body?.invoiceId === "string" ? req.body.invoiceId.trim() : "";
  if (!organizationId || !invoiceId) {
    res.status(400).json({ error: "A valid organization ID and invoice ID are required." });
    return;
  }
  if (req.body?.confirmation !== "REFUND") {
    res.status(400).json({ error: "Type REFUND to confirm this action." });
    return;
  }
  try {
    res.json(await executeOrganizationRefund(organizationId, invoiceId, req, res));
  } catch (err) {
    await handleStripeRefundError(err, req, res, next);
  }
}

router.post("/super-admin/organizations/:orgId/plan", requireMasterAdminRole, handleOrganizationPlanChange);
router.post("/super-admin/organizations/:orgId/trial-extension", requireMasterAdminRole, handleTrialExtension);
router.post("/super-admin/organizations/:orgId/refunds", requireMasterAdminRole, handleOrganizationRefund);

router.get("/super-admin/organizations/:orgId/export", requireMasterAdminRole, async (req, res, next) => {
  try {
    const orgId = Number(req.params.orgId);
    if (!Number.isInteger(orgId) || orgId <= 0) {
      res.status(400).json({ error: "Invalid organization ID." });
      return;
    }

    const [org] = await db
      .select()
      .from(organizationsTable)
      .where(eq(organizationsTable.id, orgId))
      .limit(1);
    if (!org) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }

    const [
      facilities,
      memberships,
      systemUsers,
      clients,
      suppliers,
      birthstones,
      materialCatalog,
      physicalContainers,
      materialOrders,
      containers,
      bundles,
      slabs,
      quotes,
      memos,
      usageEvents,
    ] = await Promise.all([
      db.select().from(organizationFacilitiesTable).where(eq(organizationFacilitiesTable.organizationId, orgId)),
      db.select().from(organizationMembershipsTable).where(eq(organizationMembershipsTable.organizationId, orgId)),
      db.select().from(systemUsersTable).where(eq(systemUsersTable.organizationId, orgId)),
      db.select().from(clientsTable).where(eq(clientsTable.organizationId, orgId)),
      db.select().from(suppliersTable).where(eq(suppliersTable.organizationId, orgId)),
      db.select().from(birthstonesTable).where(eq(birthstonesTable.organizationId, orgId)),
      listMaterialCatalog(orgId),
      db.select().from(physicalContainersTable).where(eq(physicalContainersTable.organizationId, orgId)),
      db.select().from(materialOrdersTable).where(eq(materialOrdersTable.organizationId, orgId)),
      db.select().from(containersTable).where(eq(containersTable.organizationId, orgId)),
      db.select().from(bundlesTable).where(eq(bundlesTable.organizationId, orgId)),
      db.select().from(slabsTable).where(eq(slabsTable.organizationId, orgId)),
      db.select().from(salesQuotesTable).where(eq(salesQuotesTable.organizationId, orgId)),
      db.select().from(movementMemosTable).where(eq(movementMemosTable.organizationId, orgId)),
      db.select().from(organizationUsageEventsTable).where(eq(organizationUsageEventsTable.organizationId, orgId)),
    ]);

    await recordAdminAction(req, res, {
      action: "organization.export",
      targetType: "organization",
      targetId: orgId,
      changes: { slug: org.slug, exported: true },
    });
    res.setHeader("Content-Disposition", `attachment; filename="${org.slug}-tenant-export.json"`);
    res.json({
      exportedAt: new Date().toISOString(),
      organization: org,
      facilities,
      memberships,
      systemUsers,
      clients,
      suppliers,
      birthstones,
      materialCatalog,
      physicalContainers,
      materialOrders,
      containers,
      bundles,
      slabs,
      salesQuotes: quotes,
      movementMemos: memos,
      usageEvents,
    });
  } catch (err) {
    next(err);
  }
});

router.delete("/super-admin/organizations/:orgId", requireMasterAdminRole, async (req, res, next) => {
  try {
    const orgId = Number(req.params.orgId);
    const confirmSlug = typeof req.body?.confirmSlug === "string" ? req.body.confirmSlug.trim() : "";
    if (!Number.isInteger(orgId) || orgId <= 0) {
      res.status(400).json({ error: "Invalid organization ID." });
      return;
    }

    const [org] = await db
      .select()
      .from(organizationsTable)
      .where(eq(organizationsTable.id, orgId))
      .limit(1);
    if (!org) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }
    if (org.slug === "tcf") {
      res.status(400).json({ error: "The primary anchor organization cannot be deleted." });
      return;
    }
    if (confirmSlug !== org.slug) {
      res.status(400).json({ error: `Confirmation slug must match "${org.slug}".` });
      return;
    }

    await db.transaction(async (tx) => {
      await tx.delete(movementMemosTable).where(eq(movementMemosTable.organizationId, orgId));
      await tx.delete(paymentTransactionsTable).where(eq(paymentTransactionsTable.organizationId, orgId));
      await tx.delete(salesInvoiceItemsTable).where(eq(salesInvoiceItemsTable.organizationId, orgId));
      await tx.delete(salesInvoicesTable).where(eq(salesInvoicesTable.organizationId, orgId));
      await tx.delete(salesQuotesTable).where(eq(salesQuotesTable.organizationId, orgId));
      await tx.delete(slabCostLedgerTable).where(eq(slabCostLedgerTable.organizationId, orgId));
      await tx.delete(supplierPackingListItemsTable).where(eq(supplierPackingListItemsTable.organizationId, orgId));
      await tx.delete(supplierPackingListsTable).where(eq(supplierPackingListsTable.organizationId, orgId));
      await tx.delete(bundlePhotosTable).where(eq(bundlePhotosTable.organizationId, orgId));
      await tx.delete(slabsTable).where(eq(slabsTable.organizationId, orgId));
      await tx.delete(bundlesTable).where(eq(bundlesTable.organizationId, orgId));
      await tx.delete(supplierInvoiceItemsTable).where(eq(supplierInvoiceItemsTable.organizationId, orgId));
      await tx.delete(materialOrdersTable).where(eq(materialOrdersTable.organizationId, orgId));
      await tx.delete(physicalContainersTable).where(eq(physicalContainersTable.organizationId, orgId));
      await tx.delete(containersTable).where(eq(containersTable.organizationId, orgId));
      await tx.delete(supplierInvoicesTable).where(eq(supplierInvoicesTable.organizationId, orgId));
      await tx.delete(ordersTable).where(eq(ordersTable.organizationId, orgId));
      await tx.delete(procurementPlanLinesTable).where(eq(procurementPlanLinesTable.organizationId, orgId));
      await tx.delete(procurementPlansTable).where(eq(procurementPlansTable.organizationId, orgId));
      await tx.delete(materialOrderCodesTable).where(eq(materialOrderCodesTable.organizationId, orgId));
      await tx.delete(stoneSuppliersTable).where(eq(stoneSuppliersTable.organizationId, orgId));
      await tx.delete(birthstonesTable).where(eq(birthstonesTable.organizationId, orgId));
      await tx.delete(suppliersTable).where(eq(suppliersTable.organizationId, orgId));
      await tx.delete(clientsTable).where(eq(clientsTable.organizationId, orgId));
      await tx.delete(emailProviderConfigsTable).where(eq(emailProviderConfigsTable.organizationId, orgId));
      await tx.delete(aiProviderConfigsTable).where(eq(aiProviderConfigsTable.organizationId, orgId));
      await tx.delete(aiExecutionLogsTable).where(eq(aiExecutionLogsTable.organizationId, orgId));
      await tx.delete(tenantFilesTable).where(eq(tenantFilesTable.organizationId, orgId));
      await tx.delete(tenantStorageUsageTable).where(eq(tenantStorageUsageTable.organizationId, orgId));
      await tx.delete(organizationInvitationsTable).where(eq(organizationInvitationsTable.organizationId, orgId));
      await tx.delete(warehouseDensTable).where(eq(warehouseDensTable.organizationId, orgId));
      await tx.delete(organizationFacilitiesTable).where(eq(organizationFacilitiesTable.organizationId, orgId));
      await tx.delete(organizationUsageEventsTable).where(eq(organizationUsageEventsTable.organizationId, orgId));
      await tx.delete(userActivityEventsTable).where(eq(userActivityEventsTable.organizationId, orgId));
      await tx.delete(organizationMembershipsTable).where(eq(organizationMembershipsTable.organizationId, orgId));
      await tx.delete(systemUsersTable).where(eq(systemUsersTable.organizationId, orgId));
      await tx.insert(platformAdminAuditEventsTable).values(
        auditValues(req, res, {
          action: "organization.delete",
          targetType: "organization",
          targetId: orgId,
          changes: {
            before: {
              id: org.id,
              name: org.name,
              slug: org.slug,
              status: org.status,
              planTier: org.planTier,
            },
            deleted: true,
          },
        }),
      );
      await tx.delete(organizationsTable).where(and(eq(organizationsTable.id, orgId)));
    });

    res.json({ deleted: true, id: org.id, slug: org.slug });
  } catch (err) {
    next(err);
  }
});

router.get("/super-admin/seo-audits", async (req, res, next) => {
  try {
    const [platformAudits, tenantAudits] = await Promise.all([
      db
        .select()
        .from(superAdminSeoAuditsTable)
        .orderBy(desc(superAdminSeoAuditsTable.auditedAt))
        .limit(40),
      db
        .select()
        .from(tenantSeoAuditsTable)
        .orderBy(desc(tenantSeoAuditsTable.auditedAt))
        .limit(40),
    ]);
    const audits = [
      ...platformAudits.map((a) => ({ ...a, organizationId: null as number | null })),
      ...tenantAudits,
    ]
      .sort((a, b) => b.auditedAt.getTime() - a.auditedAt.getTime())
      .slice(0, 40);

    const avgSeo =
      audits.length > 0
        ? Math.round(audits.reduce((s, a) => s + a.seoScore, 0) / audits.length)
        : null;
    const avgAeo =
      audits.length > 0
        ? Math.round(audits.reduce((s, a) => s + a.aeoScore, 0) / audits.length)
        : null;
    const avgGeo =
      audits.length > 0
        ? Math.round(audits.reduce((s, a) => s + a.geoScore, 0) / audits.length)
        : null;

    await recordAdminAction(req, res, {
      action: "seo_audits.list",
      targetType: "platform",
      changes: { count: audits.length },
    });
    res.json({
      summary: {
        totalAudits: audits.length,
        averageSeoScore: avgSeo,
        averageAeoScore: avgAeo,
        averageGeoScore: avgGeo,
      },
      audits: audits.map((a) => ({
        id: a.id,
        organizationId: a.organizationId,
        targetUrl: a.targetUrl,
        seoScore: a.seoScore,
        aeoScore: a.aeoScore,
        geoScore: a.geoScore,
        checks: a.checksJson,
        recommendations: a.recommendationsJson,
        claudeSummary: a.claudeSummary,
        auditedAt: a.auditedAt.toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

function parsePositiveOrgId(raw: unknown): number | null {
  const num = Number(raw);
  return raw != null && Number.isInteger(num) && num > 0 ? num : null;
}

function validateHttpUrl(rawUrl: string): string | null {
  return normalizePublicHttpUrl(rawUrl)
    ? null
    : "targetUrl must use HTTP(S), a standard web port, and a public website address.";
}

function getRequestOrigin(req: { headers: Record<string, unknown>; protocol?: string }): string {
  const proto = req.headers["x-forwarded-proto"] || req.protocol || "http";
  const host = req.headers["x-forwarded-host"] || req.headers.host || "127.0.0.1:8080";
  const p = Array.isArray(proto) ? proto[0] : proto;
  const h = Array.isArray(host) ? host[0] : host;
  return `${String(p)}://${String(h)}`;
}

router.post("/super-admin/seo-audits/run", requireMasterAdminRole, async (req, res, next) => {
  try {
    const organizationId = parsePositiveOrgId(req.body?.organizationId);
    const useClaude = req.body?.useClaude !== false;
    const origin = getRequestOrigin(req);

    let targetUrl = typeof req.body?.targetUrl === "string" ? req.body.targetUrl.trim() : "";
    let orgName: string | null = null;

    if (organizationId != null) {
      const [org] = await db
        .select()
        .from(organizationsTable)
        .where(eq(organizationsTable.id, organizationId))
        .limit(1);
      if (!org) {
        res.status(404).json({ error: "Organization not found." });
        return;
      }
      orgName = org.name;
      targetUrl = targetUrl || org.websiteUrl || `${origin}/showroom/${org.slug}`;
    }

    targetUrl = targetUrl || `${origin}/`;
    const urlError = validateHttpUrl(targetUrl);
    if (urlError) {
      res.status(400).json({ error: urlError });
      return;
    }
    targetUrl = normalizePublicHttpUrl(targetUrl)!.toString();

    const analysis = await runSeoAeoGeoAudit({ targetUrl, orgName, useClaude });

    const saved = await db.transaction(async (tx) => {
      const row = organizationId != null
        ? (await tx
            .insert(tenantSeoAuditsTable)
            .values({
              organizationId,
              targetUrl,
              seoScore: analysis.seoScore,
              aeoScore: analysis.aeoScore,
              geoScore: analysis.geoScore,
              checksJson: analysis.checks,
              recommendationsJson: analysis.recommendations,
              claudeSummary: analysis.claudeSummary,
            })
            .returning())[0]!
        : {
            ...(await tx
              .insert(superAdminSeoAuditsTable)
              .values({
                targetUrl,
                seoScore: analysis.seoScore,
                aeoScore: analysis.aeoScore,
                geoScore: analysis.geoScore,
                checksJson: analysis.checks,
                recommendationsJson: analysis.recommendations,
                claudeSummary: analysis.claudeSummary,
              })
              .returning())[0]!,
            organizationId: null as number | null,
          };
      await tx.insert(platformAdminAuditEventsTable).values(
        auditValues(req, res, {
          action: "seo_audit.run",
          targetType: organizationId == null ? "platform" : "organization",
          targetId: organizationId,
          changes: { targetUrl, seoScore: analysis.seoScore, aeoScore: analysis.aeoScore, geoScore: analysis.geoScore },
        }),
      );
      return row;
    });

    res.status(201).json({
      id: saved.id,
      organizationId: saved.organizationId,
      targetUrl: saved.targetUrl,
      seoScore: saved.seoScore,
      aeoScore: saved.aeoScore,
      geoScore: saved.geoScore,
      checks: saved.checksJson,
      recommendations: saved.recommendationsJson,
      claudeSummary: saved.claudeSummary,
      auditedAt: saved.auditedAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
