import { and, eq, sql } from "drizzle-orm";
import type { Request } from "express";
import { db, systemUsersTable } from "@workspace/db";

export type AuthenticatedSeat = {
  userCode: string;
  fullName: string;
  initials: string;
  email: string | null;
  role: string;
  team: string;
};

export async function resolveAuthenticatedSeat(
  req: Request,
): Promise<AuthenticatedSeat | null> {
  const orgId = req.tenant?.organizationId;
  const email = req.user?.email?.trim().toLowerCase();
  if (!orgId || !email) return null;

  const [seat] = await db
    .select({
      userCode: systemUsersTable.userCode,
      fullName: systemUsersTable.fullName,
      initials: systemUsersTable.initials,
      email: systemUsersTable.email,
      role: systemUsersTable.role,
      team: systemUsersTable.team,
    })
    .from(systemUsersTable)
    .where(
      and(
        eq(systemUsersTable.organizationId, orgId),
        eq(systemUsersTable.isActive, true),
        sql`lower(${systemUsersTable.email}) = ${email}`,
      ),
    )
    .limit(1);

  return seat ?? null;
}

export async function assertSalesObjectOwner(
  req: Request,
  ownerUserCode: string | null | undefined,
  objectLabel: "sales quote" | "sales invoice",
): Promise<
  | { ok: true; seat: AuthenticatedSeat }
  | { ok: false; status: 403; error: string }
> {
  const seat = await resolveAuthenticatedSeat(req);
  if (!seat) {
    return {
      ok: false,
      status: 403,
      error: "Your account is not linked to an active team seat in this organization.",
    };
  }
  if (ownerUserCode && ownerUserCode !== seat.userCode) {
    return {
      ok: false,
      status: 403,
      error: `Only the creator of this ${objectLabel} can modify, convert, or record actions on it.`,
    };
  }
  return { ok: true, seat };
}
