import { Router, type IRouter, type Request } from "express";
import { and, desc, eq } from "drizzle-orm";
import { db, organizationInvitationsTable } from "@workspace/db";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { isValidEmailAddress } from "../lib/email-validation";
import {
  buildInvitationEmailRaw,
  generateInviteToken,
  hashInviteToken,
} from "../lib/invitations";
import { deliverTenantEmail } from "../lib/gmail-sender";
import { checkSeatQuota } from "../lib/usageQuotas";

const router: IRouter = Router();

function seatRoleForInvitation(role: string): "DIR" | "LDR" | "REP" {
  if (role === "admin") return "DIR";
  return role === "manager" ? "LDR" : "REP";
}

const ALLOWED_INVITE_ROLES = new Set(["admin", "manager", "member"]);
const ALLOWED_TEAMS = new Set(["SALES", "WAREHOUSE", "FINANCE", "EXEC"]);

function getAppOrigin(req: Request): string {
  const proto = req.headers["x-forwarded-proto"] || req.protocol || "https";
  const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost:8080";
  return `${Array.isArray(proto) ? proto[0] : proto}://${Array.isArray(host) ? host[0] : host}`;
}

router.get("/invitations", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const rows = await db
      .select({
        id: organizationInvitationsTable.id,
        email: organizationInvitationsTable.email,
        role: organizationInvitationsTable.role,
        team: organizationInvitationsTable.team,
        seatRole: organizationInvitationsTable.seatRole,
        invitedByName: organizationInvitationsTable.invitedByName,
        status: organizationInvitationsTable.status,
        expiresAt: organizationInvitationsTable.expiresAt,
        acceptedAt: organizationInvitationsTable.acceptedAt,
        createdAt: organizationInvitationsTable.createdAt,
      })
      .from(organizationInvitationsTable)
      .where(eq(organizationInvitationsTable.organizationId, orgId))
      .orderBy(desc(organizationInvitationsTable.createdAt));

    res.json({
      invitations: rows.map((r) => ({
        ...r,
        status:
          r.status === "pending" && r.expiresAt.getTime() < Date.now()
            ? "expired"
            : r.status,
        expiresAt: r.expiresAt.toISOString(),
        acceptedAt: r.acceptedAt ? r.acceptedAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.post("/invitations", async (req, res, next) => {
  try {
    const tenant = req.tenant!;
    if (tenant.role !== "owner" && tenant.role !== "admin") {
      res.status(403).json({ error: "Only organization owners and admins can send invitations." });
      return;
    }

    const body = req.body as {
      email?: unknown;
      role?: unknown;
      team?: unknown;
      seatRole?: unknown;
    };

    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!isValidEmailAddress(email)) {
      res.status(400).json({ error: "Enter a valid staff email address." });
      return;
    }

    const role = typeof body.role === "string" ? body.role.trim().toLowerCase() : "member";
    if (!ALLOWED_INVITE_ROLES.has(role)) {
      res.status(400).json({ error: "Role must be admin, manager, or member." });
      return;
    }

    const team = typeof body.team === "string" ? body.team.trim().toUpperCase() : "SALES";
    const resolvedTeam = ALLOWED_TEAMS.has(team) ? team : "SALES";
    const seatRole = seatRoleForInvitation(role);

    const seatQuota = await checkSeatQuota(tenant.organizationId, 1);
    if (!seatQuota.allowed) {
      res.status(402).json({ code: seatQuota.code, error: seatQuota.error });
      return;
    }

    const rawToken = generateInviteToken();
    const tokenHash = hashInviteToken(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const [created] = await db
      .insert(organizationInvitationsTable)
      .values({
        organizationId: tenant.organizationId,
        email,
        role,
        team: resolvedTeam,
        seatRole,
        tokenHash,
        invitedByUserId: req.user?.id ?? null,
        invitedByName: tenant.fullName,
        status: "pending",
        expiresAt,
      })
      .returning();

    const acceptUrl = `${getAppOrigin(req)}/invite/${rawToken}`;
    const rawEmail = buildInvitationEmailRaw({
      companyName: tenant.organizationName,
      toEmail: email,
      invitedByName: tenant.fullName,
      role,
      acceptUrl,
    });
    const emailResult = await deliverTenantEmail({
      organizationId: tenant.organizationId,
      toEmail: email,
      rawBase64Url: rawEmail,
    });

    res.status(201).json({
      invitation: {
        id: created!.id,
        email: created!.email,
        role: created!.role,
        team: created!.team,
        seatRole: created!.seatRole,
        status: created!.status,
        expiresAt: created!.expiresAt.toISOString(),
        createdAt: created!.createdAt.toISOString(),
      },
      acceptUrl,
      emailSent: emailResult.sent,
      emailError: emailResult.error,
    });
  } catch (err) {
    next(err);
  }
});

router.delete("/invitations/:id", async (req, res, next) => {
  try {
    const tenant = req.tenant!;
    if (tenant.role !== "owner" && tenant.role !== "admin") {
      res.status(403).json({ error: "Only organization owners and admins can revoke invitations." });
      return;
    }

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid invitation id." });
      return;
    }

    const [updated] = await db
      .update(organizationInvitationsTable)
      .set({ status: "revoked" })
      .where(
        and(
          eq(organizationInvitationsTable.id, id),
          eq(organizationInvitationsTable.organizationId, tenant.organizationId),
        ),
      )
      .returning();

    if (!updated) {
      res.status(404).json({ error: "Invitation not found." });
      return;
    }

    res.json({ revoked: true, id: updated.id });
  } catch (err) {
    next(err);
  }
});

export default router;
