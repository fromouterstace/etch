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

  return rows
    .filter((r) => r.status === "active")
    .map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      logoUrl: r.logoUrl ?? null,
      role: r.role,
    }));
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

  const activeRows = rows.filter((r) => r.organizationStatus === "active");
  const match =
    (preferredOrgId != null
      ? activeRows.find((r) => r.organizationId === preferredOrgId)
      : undefined) ?? activeRows[0];
  if (!match) {
    return null;
  }

  let seat: typeof systemUsersTable.$inferSelect | undefined;
  if (match.systemUserId != null) {
    const [seatRow] = await withTenantTransaction(match.organizationId, async () =>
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
    seat = seatRow;
  }

  if (seat) {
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

  const [authUser] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);

  const fullName =
    [authUser?.firstName, authUser?.lastName].filter(Boolean).join(" ").trim() ||
    authUser?.email ||
    "Organization Member";
  const initials =
    fullName
      .split(/\s+/)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("")
      .slice(0, 3) || "USR";
  const defaults = ROLE_DEFAULTS[match.role] ?? ROLE_DEFAULTS.member;

  return {
    organizationId: match.organizationId,
    organizationSlug: match.organizationSlug,
    organizationName: match.organizationName,
    organizationLogoUrl: match.organizationLogoUrl ?? null,
    organizationWebsiteUrl: match.organizationWebsiteUrl ?? null,
    membershipId: match.membershipId,
    role: match.role,
    systemUserId: null,
    userCode: `${defaults.team}_${initials}_${defaults.seatRole}`,
    fullName,
    team: defaults.team,
    seatRole: defaults.seatRole,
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
