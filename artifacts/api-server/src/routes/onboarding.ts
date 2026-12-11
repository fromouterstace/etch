import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import {
  appSettingsTable,
  db,
  emailProviderConfigsTable,
  organizationFacilitiesTable,
  organizationInvitationsTable,
  organizationMembershipsTable,
  organizationsTable,
  systemUsersTable,
} from "@workspace/db";
import { requireAuth } from "../middlewares/tenantMiddleware";
import { DEFAULT_TRIAL_DAYS } from "../lib/usageQuotas";
import { validateFacilityInput } from "../lib/facilities";
import { hashInviteToken, slugifyOrganizationName } from "../lib/invitations";

const router: IRouter = Router();

// Public preview of an invitation link (never exposes tokenHash or internal IDs)
router.get("/onboarding/invitations/:token", async (req, res, next) => {
  try {
    const rawToken = String(req.params.token ?? "").trim();
    if (!rawToken) {
      res.status(400).json({ error: "Invitation token is required." });
      return;
    }

    const tokenHash = hashInviteToken(rawToken);
    const [row] = await db
      .select({
        id: organizationInvitationsTable.id,
        email: organizationInvitationsTable.email,
        role: organizationInvitationsTable.role,
        team: organizationInvitationsTable.team,
        seatRole: organizationInvitationsTable.seatRole,
        invitedByName: organizationInvitationsTable.invitedByName,
        status: organizationInvitationsTable.status,
        expiresAt: organizationInvitationsTable.expiresAt,
        organizationName: organizationsTable.name,
        organizationSlug: organizationsTable.slug,
      })
      .from(organizationInvitationsTable)
      .innerJoin(
        organizationsTable,
        eq(organizationInvitationsTable.organizationId, organizationsTable.id),
      )
      .where(eq(organizationInvitationsTable.tokenHash, tokenHash))
      .limit(1);

    if (!row) {
      res.status(404).json({ error: "Invitation not found." });
      return;
    }

    const expired = row.expiresAt.getTime() < Date.now();
    res.json({
      organizationName: row.organizationName,
      organizationSlug: row.organizationSlug,
      email: row.email,
      role: row.role,
      team: row.team,
      invitedByName: row.invitedByName ?? "Team Admin",
      status: expired && row.status === "pending" ? "expired" : row.status,
      expiresAt: row.expiresAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

// Self-serve organization creation for authenticated users who don't belong to an org yet
router.post("/onboarding/organization", requireAuth, async (req, res, next) => {
  try {
    const user = req.user!;
    const body = req.body as {
      companyName?: unknown;
      slug?: unknown;
      websiteUrl?: unknown;
      warehouseName?: unknown;
      warehouseCode?: unknown;
      warehouseZones?: unknown;
      showroomName?: unknown;
      showroomCode?: unknown;
      showroomZones?: unknown;
    };

    const companyName = typeof body.companyName === "string" ? body.companyName.trim() : "";
    if (!companyName || companyName.length > 160) {
      res.status(400).json({ error: "Company name must be between 1 and 160 characters." });
      return;
    }

    const desiredSlug =
      typeof body.slug === "string" && body.slug.trim()
        ? slugifyOrganizationName(body.slug)
        : slugifyOrganizationName(companyName);

    const [existingSlug] = await db
      .select({ id: organizationsTable.id })
      .from(organizationsTable)
      .where(eq(organizationsTable.slug, desiredSlug))
      .limit(1);

    if (existingSlug) {
      res.status(409).json({ error: `The showroom URL slug "${desiredSlug}" is already taken.` });
      return;
    }

    const wh1Check = validateFacilityInput({
      whId: 1,
      code: typeof body.warehouseCode === "string" && body.warehouseCode.trim() ? body.warehouseCode : "WH1",
      name:
        typeof body.warehouseName === "string" && body.warehouseName.trim()
          ? body.warehouseName
          : `${companyName} Warehouse`,
      zoneCount: body.warehouseZones != null ? Number(body.warehouseZones) : 10,
      baysPerZone: 10,
      isShowroom: false,
    });
    if (!wh1Check.ok) {
      res.status(400).json({ error: wh1Check.error });
      return;
    }

    const wh2Check = validateFacilityInput({
      whId: 2,
      code: typeof body.showroomCode === "string" && body.showroomCode.trim() ? body.showroomCode : "SHW",
      name:
        typeof body.showroomName === "string" && body.showroomName.trim()
          ? body.showroomName
          : `${companyName} Showroom`,
      zoneCount: body.showroomZones != null ? Number(body.showroomZones) : 10,
      baysPerZone: 10,
      isShowroom: true,
    });
    if (!wh2Check.ok) {
      res.status(400).json({ error: wh2Check.error });
      return;
    }

    let websiteUrl: string | null = null;
    if (typeof body.websiteUrl === "string" && body.websiteUrl.trim()) {
      try {
        const u = new URL(body.websiteUrl.trim());
        if (u.protocol === "http:" || u.protocol === "https:") websiteUrl = u.toString();
      } catch {
        res.status(400).json({ error: "Website URL must be a valid http(s) URL." });
        return;
      }
    }

    const trialEndsAt = new Date(Date.now() + DEFAULT_TRIAL_DAYS * 24 * 60 * 60 * 1000);
    const [org] = await db
      .insert(organizationsTable)
      .values({
        slug: desiredSlug,
        name: companyName,
        websiteUrl,
        planTier: "trial",
        trialEndsAt,
        status: "active",
      })
      .returning();

    await db.insert(organizationFacilitiesTable).values([
      { organizationId: org!.id, ...wh1Check.value },
      { organizationId: org!.id, ...wh2Check.value },
    ]);

    const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || user.email || "Owner";
    const initials =
      fullName
        .split(/\s+/)
        .map((p) => p[0]?.toUpperCase() ?? "")
        .join("")
        .slice(0, 3) || "OWN";

    const [seat] = await db
      .insert(systemUsersTable)
      .values({
        organizationId: org!.id,
        userCode: `EXEC_${initials}_DIR`,
        fullName,
        firstName: user.firstName ?? null,
        lastName: user.lastName ?? null,
        email: user.email ?? null,
        team: "EXEC",
        initials,
        role: "DIR",
        canApproveDeletionKey: "owner",
        isActive: true,
      })
      .returning();

    await db.insert(organizationMembershipsTable).values({
      organizationId: org!.id,
      userId: user.id,
      systemUserId: seat!.id,
      role: "owner",
      isActive: true,
    });

    await db
      .insert(appSettingsTable)
      .values({ organizationId: org!.id, key: "default", salesTaxRatePercent: 8.25, paymentProcessingFeePercent: 3.0 })
      .onConflictDoNothing();

    await db
      .insert(emailProviderConfigsTable)
      .values({ organizationId: org!.id, organizationKey: org!.slug, provider: "workspace_gmail", enabled: true })
      .onConflictDoNothing();

    res.status(201).json({
      organization: {
        id: org!.id,
        slug: org!.slug,
        name: org!.name,
        websiteUrl: org!.websiteUrl ?? null,
      },
      facilities: [wh1Check.value, wh2Check.value],
    });
  } catch (err) {
    next(err);
  }
});

// Accept an invitation as the signed-in user
router.post("/onboarding/invitations/:token/accept", requireAuth, async (req, res, next) => {
  try {
    const user = req.user!;
    const rawToken = String(req.params.token ?? "").trim();
    const tokenHash = hashInviteToken(rawToken);

    const [invite] = await db
      .select()
      .from(organizationInvitationsTable)
      .where(eq(organizationInvitationsTable.tokenHash, tokenHash))
      .limit(1);

    if (!invite) {
      res.status(404).json({ error: "Invitation not found." });
      return;
    }
    if (invite.status !== "pending") {
      res.status(409).json({ error: `This invitation has already been ${invite.status}.` });
      return;
    }
    if (invite.expiresAt.getTime() < Date.now()) {
      res.status(410).json({ error: "This invitation has expired." });
      return;
    }

    const [existingMembership] = await db
      .select()
      .from(organizationMembershipsTable)
      .where(
        and(
          eq(organizationMembershipsTable.organizationId, invite.organizationId),
          eq(organizationMembershipsTable.userId, user.id),
        ),
      )
      .limit(1);

    const memberRole = (
      invite.role === "admin"
        ? "admin"
        : invite.role === "manager"
          ? invite.team === "WAREHOUSE"
            ? "warehouse_lead"
            : "sales_director"
          : "member"
    ) as "admin" | "warehouse_lead" | "sales_director" | "member";

    if (!existingMembership) {
      const fullName =
        [user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
        user.email ||
        invite.email;
      const initials =
        fullName
          .split(/\s+/)
          .map((p) => p[0]?.toUpperCase() ?? "")
          .join("")
          .slice(0, 3) || "MBR";
      const suffix = String(Date.now()).slice(-3);

      const [seat] = await db
        .insert(systemUsersTable)
        .values({
          organizationId: invite.organizationId,
          userCode: `${invite.team}_${initials}${suffix}_${invite.seatRole}`,
          fullName,
          firstName: user.firstName ?? null,
          lastName: user.lastName ?? null,
          email: user.email ?? invite.email,
          team: invite.team,
          initials,
          role: invite.seatRole,
          canApproveDeletionKey: invite.role === "admin" ? "finance_admin" : "none",
          isActive: true,
        })
        .returning();

      await db.insert(organizationMembershipsTable).values({
        organizationId: invite.organizationId,
        userId: user.id,
        systemUserId: seat!.id,
        role: memberRole,
        isActive: true,
      });
    } else if (!existingMembership.isActive) {
      await db
        .update(organizationMembershipsTable)
        .set({ isActive: true, role: memberRole })
        .where(eq(organizationMembershipsTable.id, existingMembership.id));
    }

    await db
      .update(organizationInvitationsTable)
      .set({ status: "accepted", acceptedAt: new Date() })
      .where(eq(organizationInvitationsTable.id, invite.id));

    const [org] = await db
      .select()
      .from(organizationsTable)
      .where(eq(organizationsTable.id, invite.organizationId))
      .limit(1);

    res.json({
      accepted: true,
      organization: org ? { id: org.id, slug: org.slug, name: org.name } : null,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
