import { type NextFunction, type Request, type Response } from "express";
import { and, eq } from "drizzle-orm";
import {
  db,
  organizationMembershipsTable,
  organizationsTable,
  systemUsersTable,
  usersTable,
  withTenantTransaction,
  type OrganizationRole,
} from "@workspace/db";
import { recordUserDailyActivity } from "../lib/superAdmin";

export type TenantContext = {
  organizationId: number;
  organizationSlug: string;
  organizationName: string;
  organizationLogoUrl: string | null;
  organizationWebsiteUrl: string | null;
  membershipId: number;
  role: OrganizationRole;
  systemUserId: number | null;
  userCode: string;
  fullName: string;
  team: string;
  seatRole: string;
};

declare global {
  namespace Express {
    interface Request {
      tenant?: TenantContext;
    }
  }
}

const ROLE_DEFAULTS: Record<OrganizationRole, { team: string; seatRole: string }> = {
  owner: { team: "EXEC", seatRole: "OWN" },
  admin: { team: "FIN", seatRole: "ADM" },
  sales_director: { team: "SALES", seatRole: "DIR" },
  sales_rep: { team: "SALES", seatRole: "REP" },
  warehouse_lead: { team: "WH", seatRole: "LEAD" },
  operations: { team: "OPS", seatRole: "MGR" },
  member: { team: "OPS", seatRole: "MEM" },
};

export const ACTIVE_ORG_COOKIE = "etch_active_org";

export function getPreferredOrgIdFromRequest(req: Request): number | undefined {
  const raw = req.cookies?.[ACTIVE_ORG_COOKIE];
  if (raw == null || raw === "") return undefined;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export async function listUserOrganizations(userId: string) {
  const rows = await db
    .select({
      id: organizationsTable.id,
      slug: organizationsTable.slug,
      name: organizationsTable.name,
      logoUrl: organizationsTable.logoUrl,
      status: organizationsTable.status,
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
    );

  // Every associated email must have a linked, active system_users seat in that org
  const visible: Array<{ id: number; slug: string; name: string; logoUrl: string | null; role: string }> = [];
  for (const r of rows) {
    if (r.status !== "active" || r.systemUserId == null) continue;
    const [seat] = await withTenantTransaction(r.id, async () =>
      db
        .select({ id: systemUsersTable.id, isActive: systemUsersTable.isActive })
        .from(systemUsersTable)
        .where(
          and(
            eq(systemUsersTable.id, r.systemUserId!),
            eq(systemUsersTable.organizationId, r.id),
          ),
        )
        .limit(1),
    );
    if (!seat?.isActive) continue;
    visible.push({
      id: r.id,
      slug: r.slug,
      name: r.name,
      logoUrl: r.logoUrl ?? null,
      role: r.role,
    });
  }
  return visible;
}

export async function resolveTenantContextForUser(
  userId: string,
  preferredOrgId?: number,
): Promise<TenantContext | null> {
  const rows = await db
    .select({
      membershipId: organizationMembershipsTable.id,
      organizationId: organizationsTable.id,
      organizationSlug: organizationsTable.slug,
      organizationName: organizationsTable.name,
      organizationLogoUrl: organizationsTable.logoUrl,
      organizationWebsiteUrl: organizationsTable.websiteUrl,
      organizationStatus: organizationsTable.status,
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
    );

  const activeRows = rows.filter(
    (r) => r.organizationStatus === "active" && r.systemUserId != null,
  );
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

  return {
    organizationId: match.organizationId,
    organizationSlug: match.organizationSlug,
    organizationName: match.organizationName,
    organizationLogoUrl: match.organizationLogoUrl ?? null,
    organizationWebsiteUrl: match.organizationWebsiteUrl ?? null,
    membershipId: match.membershipId,
    role: match.role,
    systemUserId: seat.id,
    userCode: seat.userCode,
    fullName: seat.fullName,
    team: seat.team,
    seatRole: seat.role,
  };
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

    const tenant = await resolveTenantContextForUser(
      req.user.id,
      getPreferredOrgIdFromRequest(req),
    );
    if (!tenant) {
      res.status(403).json({
        error: "Active organization membership required.",
      });
      return;
    }

    req.tenant = tenant;
    void recordUserDailyActivity(tenant.organizationId, req.user.id).catch(() => {});
    next();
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
