import { type NextFunction, type Request, type Response } from "express";
import { and, asc, eq, or } from "drizzle-orm";
import {
  db,
  organizationMembershipsTable,
  organizationsTable,
  runOutsideDbContext,
  systemUsersTable,
  withTenantTransaction,
  withTrustedRlsTransaction,
  type OrganizationRole,
} from "@workspace/db";
import { recordUserDailyActivity } from "../lib/superAdmin";
import { holdRequestInTransaction } from "./rlsContextMiddleware";

export type TenantContext = {
  organizationId: number;
  organizationSlug: string;
  organizationName: string;
  organizationLogoUrl: string | null;
  organizationWebsiteUrl: string | null;
  organizationTimeZone: string;
  planTier: string;
  stripeSubscriptionId: string | null;
  trialEndsAt: Date | null;
  membershipId: number;
  role: OrganizationRole;
  systemUserId: number | null;
  userCode: string;
  fullName: string;
  team: string;
  seatRole: string;
};

export type UserOrganizationSummary = {
  id: number;
  slug: string;
  name: string;
  logoUrl: string | null;
  role: string;
};

declare global {
  namespace Express {
    interface Request {
      tenant?: TenantContext;
    }
  }
}

export const ACTIVE_ORG_COOKIE = "etch_active_org";

export function getPreferredOrgIdFromRequest(req: Request): number | undefined {
  if (req.supportImpersonation?.targetOrganizationId != null) {
    return req.supportImpersonation.targetOrganizationId;
  }
  const raw = req.cookies?.[ACTIVE_ORG_COOKIE];
  if (raw == null || raw === "") return undefined;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

type MembershipOrgRow = {
  membershipId: number;
  organizationId: number;
  organizationSlug: string;
  organizationName: string;
  organizationLogoUrl: string | null;
  organizationWebsiteUrl: string | null;
  organizationTimeZone: string;
  organizationStatus: string;
  planTier: string;
  stripeSubscriptionId: string | null;
  trialEndsAt: Date | null;
  role: OrganizationRole;
  systemUserId: number | null;
};

async function fetchActiveMembershipRows(userId: string): Promise<MembershipOrgRow[]> {
  const rows = await db
    .select({
      membershipId: organizationMembershipsTable.id,
      organizationId: organizationsTable.id,
      organizationSlug: organizationsTable.slug,
      organizationName: organizationsTable.name,
      organizationLogoUrl: organizationsTable.logoUrl,
      organizationWebsiteUrl: organizationsTable.websiteUrl,
      organizationTimeZone: organizationsTable.timeZone,
      organizationStatus: organizationsTable.status,
      planTier: organizationsTable.planTier,
      stripeSubscriptionId: organizationsTable.stripeSubscriptionId,
      trialEndsAt: organizationsTable.trialEndsAt,
      role: organizationMembershipsTable.role,
      systemUserId: organizationMembershipsTable.systemUserId,
    })
    .from(organizationMembershipsTable)
    .innerJoin(
      organizationsTable,
      eq(organizationMembershipsTable.organizationId, organizationsTable.id),
    )
    .where(
      and(
        eq(organizationMembershipsTable.userId, userId),
        eq(organizationMembershipsTable.isActive, true),
      ),
    )
    .orderBy(asc(organizationMembershipsTable.id));
  return rows.filter((r) => r.organizationStatus === "active" && r.systemUserId != null);
}

function buildTenantContext(
  match: MembershipOrgRow,
  seat: typeof systemUsersTable.$inferSelect,
): TenantContext {
  return {
    organizationId: match.organizationId,
    organizationSlug: match.organizationSlug,
    organizationName: match.organizationName,
    organizationLogoUrl: match.organizationLogoUrl ?? null,
    organizationWebsiteUrl: match.organizationWebsiteUrl ?? null,
    organizationTimeZone: match.organizationTimeZone,
    planTier: match.planTier,
    stripeSubscriptionId: match.stripeSubscriptionId ?? null,
    trialEndsAt: match.trialEndsAt ?? null,
    membershipId: match.membershipId,
    role: match.role,
    systemUserId: seat.id,
    userCode: seat.userCode,
    fullName: seat.fullName,
    team: seat.team,
    seatRole: seat.role,
  };
}

/**
 * Resolves both the active TenantContext and the full list of visible organizations
 * for a user in two total queries (one membership/org join + one batched system_users
 * lookup inside a single trusted RLS transaction) without nested savepoints.
 */
export async function resolveUserAuthTenantState(
  userId: string,
  preferredOrgId?: number,
): Promise<{ tenant: TenantContext | null; organizations: UserOrganizationSummary[] }> {
  const activeRows = await fetchActiveMembershipRows(userId);
  if (activeRows.length === 0) {
    return { tenant: null, organizations: [] };
  }

  const seatPredicates = activeRows.map((r) =>
    and(
      eq(systemUsersTable.organizationId, r.organizationId),
      eq(systemUsersTable.id, r.systemUserId!),
    ),
  );
  const seats = await withTrustedRlsTransaction(async () =>
    db
      .select()
      .from(systemUsersTable)
      .where(seatPredicates.length === 1 ? seatPredicates[0]! : or(...seatPredicates)),
  );
  const seatByKey = new Map<string, typeof systemUsersTable.$inferSelect>();
  for (const s of seats) {
    if (s.isActive) {
      seatByKey.set(`${s.organizationId}:${s.id}`, s);
    }
  }

  const organizations: UserOrganizationSummary[] = [];
  let selectedMatch: { row: MembershipOrgRow; seat: typeof systemUsersTable.$inferSelect } | null = null;

  for (const r of activeRows) {
    const seat = seatByKey.get(`${r.organizationId}:${r.systemUserId!}`);
    if (!seat) continue;
    organizations.push({
      id: r.organizationId,
      slug: r.organizationSlug,
      name: r.organizationName,
      logoUrl: r.organizationLogoUrl ?? null,
      role: r.role,
    });
    if (preferredOrgId != null && r.organizationId === preferredOrgId) {
      selectedMatch = { row: r, seat };
    } else if (!selectedMatch) {
      selectedMatch = { row: r, seat };
    }
  }

  return {
    tenant: selectedMatch ? buildTenantContext(selectedMatch.row, selectedMatch.seat) : null,
    organizations,
  };
}

export async function listUserOrganizations(userId: string): Promise<UserOrganizationSummary[]> {
  const { organizations } = await resolveUserAuthTenantState(userId);
  return organizations;
}

export async function resolveTenantContextForUser(
  userId: string,
  preferredOrgId?: number,
): Promise<TenantContext | null> {
  const activeRows = await fetchActiveMembershipRows(userId);
  const match =
    (preferredOrgId != null
      ? activeRows.find((r) => r.organizationId === preferredOrgId)
      : undefined) ?? activeRows[0];
  if (!match || match.systemUserId == null) {
    return null;
  }

  const [seat] = await withTenantTransaction(match.organizationId, async () =>
    db
      .select()
      .from(systemUsersTable)
      .where(
        and(
          eq(systemUsersTable.id, match.systemUserId!),
          eq(systemUsersTable.organizationId, match.organizationId),
        ),
      )
      .limit(1),
  );

  // Strict seat enforcement: no ghost memberships without an active visible system_users seat
  if (!seat || !seat.isActive) {
    return null;
  }

  return buildTenantContext(match, seat);
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.isAuthenticated() || !req.user?.id) {
    res.status(401).json({ error: "Authentication required." });
    return;
  }
  next();
}

export async function requireTenant(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    if (!req.isAuthenticated() || !req.user?.id) {
      res.status(401).json({ error: "Authentication required." });
      return;
    }

    const userId = req.user.id;
    const preferredOrgId = getPreferredOrgIdFromRequest(req);
    const activeRows = await fetchActiveMembershipRows(userId);
    const match =
      (preferredOrgId != null
        ? activeRows.find((r) => r.organizationId === preferredOrgId)
        : undefined) ?? activeRows[0];
    if (!match || match.systemUserId == null) {
      res.status(403).json({
        error: "Active organization membership required.",
      });
      return;
    }

    holdRequestInTransaction(req, res, next, (work) =>
      withTenantTransaction(match.organizationId, async () => {
        const [seat] = await db
          .select()
          .from(systemUsersTable)
          .where(
            and(
              eq(systemUsersTable.id, match.systemUserId!),
              eq(systemUsersTable.organizationId, match.organizationId),
            ),
          )
          .limit(1);

        // Strict seat enforcement: no ghost memberships without an active visible system_users seat
        if (!seat || !seat.isActive) {
          res.status(403).json({
            error: "Active organization membership required.",
          });
          return;
        }

        const tenant = buildTenantContext(match, seat);
        req.tenant = tenant;
        runOutsideDbContext(() => {
          void recordUserDailyActivity(tenant.organizationId, userId).catch(() => {});
        });
        await work();
      }),
    );
  } catch (err) {
    next(err);
  }
}

export function getTenantOrgId(req: Request): number {
  if (!req.tenant) {
    throw new Error("Tenant context missing on protected request.");
  }
  return req.tenant.organizationId;
}

export function getTenantActorCode(req: Request): string {
  if (!req.tenant) {
    throw new Error("Tenant context missing on protected request.");
  }
  return req.tenant.userCode;
}
