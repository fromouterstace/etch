import { Router, type IRouter } from "express";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { checkSeatQuota } from "../lib/usageQuotas";
import { and, desc, eq, ne, or } from "drizzle-orm";
import {
  db,
  systemUsersTable,
  deletionRequestsTable,
  containersTable,
  bundlesTable,
  slabsTable,
  salesQuotesTable,
  movementMemosTable,
  salesGoalsTable,
  supplierInvoicesTable,
  supplierPackingListsTable,
  supplierPackingListItemsTable,
  appSettingsTable,
  paymentProviderConfigsTable,
} from "@workspace/db";
import {
  RequestSoftDeleteBody,
  ApproveDeletionKeyParams,
  ApproveDeletionKeyBody,
  CreateSystemUserBody,
  UpdateSystemUserParams,
  UpdateSystemUserBody,
  UpdateSystemUserResponse,
  DeactivateSystemUserParams,
  DeactivateSystemUserBody,
  DeactivateSystemUserResponse,
  ReactivateSystemUserParams,
  ReactivateSystemUserBody,
  ReactivateSystemUserResponse,
  PermanentlyDeleteSystemUserParams,
  PermanentlyDeleteSystemUserBody,
  ListSystemUsersResponse,
  CreateSystemUserResponse,
} from "@workspace/api-zod";

const router: IRouter = Router();

const SYSTEM_USER_ASSIGNMENTS = new Set([
  "SALES:REP",
  "SALES:LEAD",
  "SALES:DIR",
  "WH:LEAD",
  "OPS:MGR",
  "FIN:ADM",
  "EXEC:OWN",
]);

function mapSystemUser(u: typeof systemUsersTable.$inferSelect) {
  return {
    id: u.id,
    userCode: u.userCode,
    fullName: u.fullName,
    firstName: u.firstName ?? null,
    middleName: u.middleName ?? null,
    lastName: u.lastName ?? null,
    email: u.email ?? null,
    team: u.team,
    initials: u.initials,
    role: u.role,
    canApproveDeletionKey: u.canApproveDeletionKey as "none" | "finance_admin" | "owner",
    createdBy: u.createdBy ?? null,
    updatedBy: u.updatedBy ?? null,
    updatedAt: u.updatedAt.toISOString(),
    isActive: u.isActive,
    deactivatedBy: u.deactivatedBy ?? null,
    deactivatedAt: u.deactivatedAt?.toISOString() ?? null,
  };
}

function isSystemAdmin(user: typeof systemUsersTable.$inferSelect): boolean {
  return user.isActive &&
    (user.canApproveDeletionKey === "owner" || user.canApproveDeletionKey === "finance_admin");
}

function canCreateSeat(
  actor: typeof systemUsersTable.$inferSelect,
  seatTeam: string,
  destinationTeam = seatTeam,
): boolean {
  if (!actor.isActive) return false;
  if (isSystemAdmin(actor)) return true;
  return actor.team === "SALES" &&
    (actor.role === "LEAD" || actor.role === "DIR") &&
    seatTeam === "SALES" &&
    destinationTeam === "SALES";
}

function canManageSeat(
  actor: typeof systemUsersTable.$inferSelect,
  seatTeam: string,
  destinationTeam = seatTeam,
): boolean {
  if (!actor.isActive) return false;
  if (isSystemAdmin(actor)) return true;
  if (
    (actor.team === "WH" && actor.role === "LEAD") ||
    (actor.team === "OPS" && actor.role === "MGR")
  ) return true;
  return actor.team === "SALES" &&
    (actor.role === "LEAD" || actor.role === "DIR") &&
    seatTeam === "SALES" &&
    destinationTeam === "SALES";
}

function deletionKeyForAssignment(team: string, role: string): "none" | "finance_admin" | "owner" {
  if (team === "FIN" && role === "ADM") return "finance_admin";
  if (team === "EXEC" && role === "OWN") return "owner";
  return "none";
}

function mapDeletionRow(r: typeof deletionRequestsTable.$inferSelect) {
  return {
    id: r.id,
    entityType: r.entityType as "container" | "bundle" | "slab" | "quote" | "paid_sale_void",
    entityId: r.entityId,
    entityRef: r.entityRef,
    requestedBy: r.requestedBy,
    reason: r.reason,
    financeAdminApprovedBy: r.financeAdminApprovedBy ?? null,
    ownerApprovedBy: r.ownerApprovedBy ?? null,
    status: r.status as "pending_keys" | "completed" | "rejected",
    createdAt: r.createdAt.toISOString(),
  };
}

router.get("/governance/users", async (req, res, next) => {
  try {
    const users = await db
      .select()
      .from(systemUsersTable)
      .where(eq(systemUsersTable.organizationId, req.tenant!.organizationId));
    res.json(ListSystemUsersResponse.parse(users.map(mapSystemUser)));
  } catch (err) {
    next(err);
  }
});

router.post("/governance/users", async (req, res, next): Promise<void> => {
  try {
    const parsed = CreateSystemUserBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const input = parsed.data;
    const firstName = input.firstName.trim();
    const middleName = input.middleName?.trim() || null;
    const lastName = input.lastName.trim();
    const email = input.email.trim().toLowerCase();
    if (!firstName || !lastName) {
      res.status(400).json({ error: "First and last name are required." });
      return;
    }
    if (!SYSTEM_USER_ASSIGNMENTS.has(`${input.team}:${input.role}`)) {
      res.status(400).json({ error: "The selected role is not available for that team." });
      return;
    }

    const [creator] = await db
      .select()
      .from(systemUsersTable)
      .where(eq(systemUsersTable.userCode, input.createdBy))
      .limit(1);
    if (!creator) {
      res.status(403).json({ error: "Select an authorized operator before adding a seat." });
      return;
    }

    if (!canCreateSeat(creator, input.team)) {
      res.status(403).json({ error: "Only system admins or Sales Leaders and Directors can add this seat." });
      return;
    }

    const orgId = getTenantOrgId(req);
    const seatQuota = await checkSeatQuota(orgId, 1);
    if (!seatQuota.allowed) {
      res.status(402).json({ code: seatQuota.code, error: seatQuota.error });
      return;
    }

    const initials = `${firstName[0]}${lastName[0]}`.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
    const userCode = `${input.team}_${initials}_${input.role}`;
    const [created] = await db
      .insert(systemUsersTable)
      .values({
        organizationId: orgId,
        userCode,
        fullName: [firstName, middleName, lastName].filter(Boolean).join(" "),
        firstName,
        middleName,
        lastName,
        email,
        team: input.team,
        initials,
        role: input.role,
        canApproveDeletionKey: deletionKeyForAssignment(input.team, input.role),
        createdBy: creator.userCode,
      })
      .onConflictDoNothing()
      .returning();

    if (!created) {
      res.status(409).json({ error: "A system-user code or email for this seat already exists." });
      return;
    }

    res.status(201).json(CreateSystemUserResponse.parse(mapSystemUser(created)));
  } catch (err) {
    next(err);
  }
});

router.patch("/governance/users/:id", async (req, res, next): Promise<void> => {
  try {
    const params = UpdateSystemUserParams.safeParse(req.params);
    const parsed = UpdateSystemUserBody.safeParse(req.body);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const input = parsed.data;
    const firstName = input.firstName.trim();
    const middleName = input.middleName?.trim() || null;
    const lastName = input.lastName.trim();
    const email = input.email?.trim().toLowerCase() || null;
    if (!firstName || !lastName || !SYSTEM_USER_ASSIGNMENTS.has(`${input.team}:${input.role}`)) {
      res.status(400).json({ error: "Provide a valid name and supported team/role assignment." });
      return;
    }

    const [seat] = await db
      .select()
      .from(systemUsersTable)
      .where(eq(systemUsersTable.id, params.data.id))
      .limit(1);
    if (!seat) {
      res.status(404).json({ error: "System-user profile not found." });
      return;
    }
    if (input.team !== seat.team) {
      res.status(400).json({ error: "A seat's team cannot be changed; create a new profile and deactivate the old one." });
      return;
    }
    const [actor] = await db
      .select()
      .from(systemUsersTable)
      .where(eq(systemUsersTable.userCode, input.updatedBy))
      .limit(1);
    if (!actor || !canManageSeat(actor, seat.team, input.team)) {
      res.status(403).json({ error: "You cannot edit this seat or assign that role." });
      return;
    }

    const [emailOwner] = email
      ? await db
          .select({ id: systemUsersTable.id })
          .from(systemUsersTable)
          .where(and(eq(systemUsersTable.email, email), ne(systemUsersTable.id, seat.id)))
          .limit(1)
      : [];
    if (emailOwner) {
      res.status(409).json({ error: "That email already belongs to another system-user profile." });
      return;
    }

    const initials = `${firstName[0]}${lastName[0]}`
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase();
    const [updated] = await db
      .update(systemUsersTable)
      .set({
        firstName,
        middleName,
        lastName,
        fullName: [firstName, middleName, lastName].filter(Boolean).join(" "),
        email,
        team: input.team,
        role: input.role,
        initials,
        canApproveDeletionKey: deletionKeyForAssignment(input.team, input.role),
        updatedBy: actor.userCode,
        updatedAt: new Date(),
      })
      .where(eq(systemUsersTable.id, seat.id))
      .returning();

    res.json(UpdateSystemUserResponse.parse(mapSystemUser(updated!)));
  } catch (err) {
    next(err);
  }
});

router.delete("/governance/users/:id", async (req, res, next): Promise<void> => {
  try {
    const params = PermanentlyDeleteSystemUserParams.safeParse(req.params);
    const parsed = PermanentlyDeleteSystemUserBody.safeParse(req.body);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const [actor] = await db
      .select()
      .from(systemUsersTable)
      .where(eq(systemUsersTable.userCode, parsed.data.deletedBy))
      .limit(1);
    if (!actor || !isSystemAdmin(actor)) {
      res.status(403).json({ error: "Only Finance Admins and Owners can permanently delete seats." });
      return;
    }

    const [seat] = await db
      .select()
      .from(systemUsersTable)
      .where(eq(systemUsersTable.id, params.data.id))
      .limit(1);
    if (!seat) {
      res.status(404).json({ error: "System-user profile not found." });
      return;
    }
    if (seat.userCode === actor.userCode) {
      res.status(403).json({ error: "You cannot permanently delete your selected operator profile." });
      return;
    }
    if (parsed.data.confirmUserCode !== seat.userCode) {
      res.status(400).json({ error: "The confirmation code does not match this profile." });
      return;
    }
    if (seat.isActive) {
      res.status(409).json({ error: "Deactivate the seat first. Permanent deletion is only available for inactive profiles." });
      return;
    }

    const [
      quoteReferences,
      goalReferences,
      movementReferences,
      supplierInvoiceReferences,
      packingListReferences,
      packingListItemReferences,
      deletionRequestReferences,
      profileAuditReferences,
      appSettingsReferences,
      paymentSettingsReferences,
    ] = await Promise.all([
      db.select({ id: salesQuotesTable.id }).from(salesQuotesTable)
        .where(eq(salesQuotesTable.salesRepUserId, seat.userCode)).limit(1),
      db.select({ id: salesGoalsTable.id }).from(salesGoalsTable)
        .where(or(eq(salesGoalsTable.salesRepUserId, seat.userCode), eq(salesGoalsTable.setBy, seat.userCode))).limit(1),
      db.select({ id: movementMemosTable.id }).from(movementMemosTable)
        .where(or(eq(movementMemosTable.performedBy, seat.userCode), eq(movementMemosTable.managerApprovedBy, seat.userCode))).limit(1),
      db.select({ id: supplierInvoicesTable.id }).from(supplierInvoicesTable)
        .where(eq(supplierInvoicesTable.ingestedBy, seat.userCode)).limit(1),
      db.select({ id: supplierPackingListsTable.id }).from(supplierPackingListsTable)
        .where(eq(supplierPackingListsTable.ingestedBy, seat.userCode)).limit(1),
      db.select({ id: supplierPackingListItemsTable.id }).from(supplierPackingListItemsTable)
        .where(eq(supplierPackingListItemsTable.performedBy, seat.userCode)).limit(1),
      db.select({ id: deletionRequestsTable.id }).from(deletionRequestsTable)
        .where(or(
          eq(deletionRequestsTable.requestedBy, seat.userCode),
          eq(deletionRequestsTable.financeAdminApprovedBy, seat.userCode),
          eq(deletionRequestsTable.ownerApprovedBy, seat.userCode),
        )).limit(1),
      db.select({ id: systemUsersTable.id }).from(systemUsersTable)
        .where(and(
          ne(systemUsersTable.id, seat.id),
          or(
            eq(systemUsersTable.createdBy, seat.userCode),
            eq(systemUsersTable.updatedBy, seat.userCode),
            eq(systemUsersTable.deactivatedBy, seat.userCode),
          ),
        )).limit(1),
      db.select({ id: appSettingsTable.id }).from(appSettingsTable)
        .where(eq(appSettingsTable.updatedBy, seat.userCode)).limit(1),
      db.select({ id: paymentProviderConfigsTable.id }).from(paymentProviderConfigsTable)
        .where(eq(paymentProviderConfigsTable.updatedBy, seat.userCode)).limit(1),
    ]);

    const referencedBy = [
      quoteReferences.length && "sales quotes",
      goalReferences.length && "sales goals",
      movementReferences.length && "movement audit records",
      supplierInvoiceReferences.length && "supplier invoices",
      packingListReferences.length && "packing lists",
      packingListItemReferences.length && "packing-list audit records",
      deletionRequestReferences.length && "governance approvals",
      profileAuditReferences.length && "other profile records",
      appSettingsReferences.length && "sales settings",
      paymentSettingsReferences.length && "payment settings",
    ].filter(Boolean);
    if (referencedBy.length) {
      res.status(409).json({
        error: `This profile is referenced by ${referencedBy.join(", ")}. Deactivate it instead to preserve history.`,
      });
      return;
    }

    const [deleted] = await db
      .delete(systemUsersTable)
      .where(and(eq(systemUsersTable.id, seat.id), eq(systemUsersTable.isActive, false)))
      .returning({ id: systemUsersTable.id });
    if (!deleted) {
      res.status(409).json({ error: "The profile changed before it could be deleted. Refresh and try again." });
      return;
    }
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

router.post("/governance/users/:id/deactivate", async (req, res, next): Promise<void> => {
  try {
    const params = DeactivateSystemUserParams.safeParse(req.params);
    const parsed = DeactivateSystemUserBody.safeParse(req.body);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const [seat] = await db
      .select()
      .from(systemUsersTable)
      .where(eq(systemUsersTable.id, params.data.id))
      .limit(1);
    if (!seat) {
      res.status(404).json({ error: "System-user profile not found." });
      return;
    }
    const [actor] = await db
      .select()
      .from(systemUsersTable)
      .where(eq(systemUsersTable.userCode, parsed.data.changedBy))
      .limit(1);
    if (!actor || actor.userCode === seat.userCode || !canManageSeat(actor, seat.team)) {
      res.status(403).json({ error: "You cannot deactivate this seat." });
      return;
    }

    const now = new Date();
    const [updated] = await db
      .update(systemUsersTable)
      .set({
        isActive: false,
        deactivatedBy: actor.userCode,
        deactivatedAt: now,
        updatedBy: actor.userCode,
        updatedAt: now,
      })
      .where(eq(systemUsersTable.id, seat.id))
      .returning();
    res.json(DeactivateSystemUserResponse.parse(mapSystemUser(updated!)));
  } catch (err) {
    next(err);
  }
});

router.post("/governance/users/:id/reactivate", async (req, res, next): Promise<void> => {
  try {
    const params = ReactivateSystemUserParams.safeParse(req.params);
    const parsed = ReactivateSystemUserBody.safeParse(req.body);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const [seat] = await db
      .select()
      .from(systemUsersTable)
      .where(eq(systemUsersTable.id, params.data.id))
      .limit(1);
    if (!seat) {
      res.status(404).json({ error: "System-user profile not found." });
      return;
    }
    const [actor] = await db
      .select()
      .from(systemUsersTable)
      .where(eq(systemUsersTable.userCode, parsed.data.changedBy))
      .limit(1);
    if (!actor || !canManageSeat(actor, seat.team)) {
      res.status(403).json({ error: "You cannot reactivate this seat." });
      return;
    }

    const [updated] = await db
      .update(systemUsersTable)
      .set({
        isActive: true,
        deactivatedBy: null,
        deactivatedAt: null,
        updatedBy: actor.userCode,
        updatedAt: new Date(),
      })
      .where(eq(systemUsersTable.id, seat.id))
      .returning();
    res.json(ReactivateSystemUserResponse.parse(mapSystemUser(updated!)));
  } catch (err) {
    next(err);
  }
});

router.get("/governance/deletions", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const rows = await db
      .select()
      .from(deletionRequestsTable)
      .where(eq(deletionRequestsTable.organizationId, orgId))
      .orderBy(desc(deletionRequestsTable.createdAt));
    res.json(rows.map(mapDeletionRow));
  } catch (err) {
    next(err);
  }
});

router.post("/governance/deletions", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const parsed = RequestSoftDeleteBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const { entityType, entityId, requestedBy, reason } = parsed.data;
    let entityRef = "";

    if (entityType === "paid_sale_void") {
      const [quote] = await db
        .select()
        .from(salesQuotesTable)
        .where(eq(salesQuotesTable.id, entityId));
      if (!quote) {
        res.status(404).json({ error: "Sales quote not found" });
        return;
      }
      if (
        quote.status !== 1 ||
        quote.stage !== 4 ||
        !quote.transactionId ||
        !quote.paidAt
      ) {
        res.status(400).json({
          error: "Only an active Paid In Full sale with a recorded transaction can be voided.",
        });
        return;
      }
      const linkedSlabs = await db
        .select()
        .from(slabsTable)
        .where(and(eq(slabsTable.activeQuoteId, quote.id), eq(slabsTable.status, 1)));
      if (linkedSlabs.length === 0 || linkedSlabs.some((slab) => slab.movementStage !== 19)) {
        res.status(400).json({
          error: "The paid sale must still hold active stage-19 slabs to request a void.",
        });
        return;
      }
      const [existingRequest] = await db
        .select()
        .from(deletionRequestsTable)
        .where(
          and(
            eq(deletionRequestsTable.entityType, "paid_sale_void"),
            eq(deletionRequestsTable.entityId, quote.id),
            ne(deletionRequestsTable.status, "rejected"),
          ),
        )
        .limit(1);
      if (existingRequest) {
        res.status(409).json({ error: "A paid-sale void request already exists for this quote." });
        return;
      }
      entityRef = quote.quoteCode;
    } else if (entityType === "container") {
      const [c] = await db.select().from(containersTable).where(eq(containersTable.id, entityId));
      if (!c) {
        res.status(404).json({ error: "Container not found" });
        return;
      }
      // No-Orphan Parent Deletion Rule
      const activeBundles = await db
        .select()
        .from(bundlesTable)
        .where(and(eq(bundlesTable.containerId, entityId), eq(bundlesTable.status, 1)));
      if (activeBundles.length > 0) {
        res.status(400).json({
          error: `No-Orphan Safeguard: Container ${c.containerNumber} still has ${activeBundles.length} active bundle(s). Delete or reassign children first.`,
        });
        return;
      }
      entityRef = c.containerNumber;
      await db.update(containersTable).set({ status: -1 }).where(eq(containersTable.id, entityId));
    } else if (entityType === "bundle") {
      const [b] = await db.select().from(bundlesTable).where(eq(bundlesTable.id, entityId));
      if (!b) {
        res.status(404).json({ error: "Bundle not found" });
        return;
      }
      const activeSlabs = await db
        .select()
        .from(slabsTable)
        .where(and(eq(slabsTable.bundleId, entityId), eq(slabsTable.status, 1)));
      if (activeSlabs.length > 0) {
        res.status(400).json({
          error: `No-Orphan Safeguard: Bundle ${b.qbrBundleId} still has ${activeSlabs.length} active slab(s). Delete children first.`,
        });
        return;
      }
      entityRef = b.qbrBundleId;
      await db.update(bundlesTable).set({ status: -1 }).where(eq(bundlesTable.id, entityId));
    } else if (entityType === "slab") {
      const [s] = await db.select().from(slabsTable).where(eq(slabsTable.id, entityId));
      if (!s) {
        res.status(404).json({ error: "Slab not found" });
        return;
      }
      if (s.activeQuoteId != null) {
        res.status(400).json({
          error: `Slab ${s.qbrSlabId} is currently linked to an active quote/invoice and cannot be deleted.`,
        });
        return;
      }
      entityRef = s.qbrSlabId;
      await db.update(slabsTable).set({ status: -1 }).where(eq(slabsTable.id, entityId));
    } else if (entityType === "quote") {
      const [q] = await db.select().from(salesQuotesTable).where(eq(salesQuotesTable.id, entityId));
      if (!q) {
        res.status(404).json({ error: "Sales Quote not found" });
        return;
      }
      const linkedSlabs = await db
        .select()
        .from(slabsTable)
        .where(eq(slabsTable.activeQuoteId, entityId));
      if (linkedSlabs.length > 0) {
        res.status(400).json({
          error: `Quote ${q.quoteCode} still holds ${linkedSlabs.length} slab(s). Close or cancel the quote first.`,
        });
        return;
      }
      entityRef = q.quoteCode;
      await db.update(salesQuotesTable).set({ status: -1 }).where(eq(salesQuotesTable.id, entityId));
    }

    const [created] = await db
      .insert(deletionRequestsTable)
      .values({
        organizationId: orgId,
        entityType,
        entityId,
        entityRef,
        requestedBy,
        reason,
        status: "pending_keys",
      })
      .returning();

    res.status(201).json(mapDeletionRow(created!));
  } catch (err) {
    next(err);
  }
});

router.post("/governance/deletions/:id/approve", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const params = ApproveDeletionKeyParams.safeParse({ id: Number(req.params.id) });
    const body = ApproveDeletionKeyBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: "Invalid deletion approval request" });
      return;
    }

    const [request] = await db
      .select()
      .from(deletionRequestsTable)
      .where(eq(deletionRequestsTable.id, params.data.id));
    if (!request) {
      res.status(404).json({ error: "Deletion request not found" });
      return;
    }
    if (request.status === "completed") {
      res.json(mapDeletionRow(request));
      return;
    }

    const [user] = await db
      .select()
      .from(systemUsersTable)
      .where(eq(systemUsersTable.userCode, body.data.approverUserCode));
    if (!user || user.canApproveDeletionKey === "none") {
      res.status(400).json({
        error: `User ${body.data.approverUserCode} does not hold a Finance/SysAdmin or Owner deletion key.`,
      });
      return;
    }

    if (request.entityType === "paid_sale_void") {
      const result = await db.transaction(async (tx) => {
        const [lockedRequest] = await tx
          .select()
          .from(deletionRequestsTable)
          .where(eq(deletionRequestsTable.id, request.id))
          .for("update");
        if (!lockedRequest) {
          return { error: "Deletion request not found", status: 404 as const };
        }
        if (lockedRequest.status === "completed") {
          return { request: lockedRequest };
        }
        if (lockedRequest.status !== "pending_keys") {
          return { error: "This request is no longer pending approval.", status: 409 as const };
        }

        let financeAdminApprovedBy = lockedRequest.financeAdminApprovedBy;
        let ownerApprovedBy = lockedRequest.ownerApprovedBy;
        if (user.canApproveDeletionKey === "finance_admin") {
          if (financeAdminApprovedBy && financeAdminApprovedBy !== user.userCode) {
            return { error: "The Finance/Admin key has already been applied.", status: 409 as const };
          }
          financeAdminApprovedBy ??= user.userCode;
        } else if (user.canApproveDeletionKey === "owner") {
          if (ownerApprovedBy && ownerApprovedBy !== user.userCode) {
            return { error: "The Owner key has already been applied.", status: 409 as const };
          }
          ownerApprovedBy ??= user.userCode;
        }

        const bothKeysPresent = Boolean(financeAdminApprovedBy && ownerApprovedBy);
        if (bothKeysPresent && financeAdminApprovedBy === ownerApprovedBy) {
          return { error: "Two distinct approvers must apply the Finance/Admin and Owner keys.", status: 400 as const };
        }

        if (bothKeysPresent) {
          const [quote] = await tx
            .select()
            .from(salesQuotesTable)
            .where(eq(salesQuotesTable.id, lockedRequest.entityId))
            .for("update");
          if (
            !quote ||
            quote.status !== 1 ||
            quote.stage !== 4 ||
            !quote.transactionId ||
            !quote.paidAt
          ) {
            return { error: "The paid sale changed after this request was opened; no records were changed.", status: 409 as const };
          }

          const linkedSlabs = await tx
            .select()
            .from(slabsTable)
            .where(and(eq(slabsTable.activeQuoteId, quote.id), eq(slabsTable.status, 1)))
            .for("update");
          if (linkedSlabs.length === 0 || linkedSlabs.some((slab) => slab.movementStage !== 19)) {
            return { error: "The paid sale no longer has eligible stage-19 slabs; no records were changed.", status: 409 as const };
          }

          await tx
            .update(salesQuotesTable)
            .set({ status: -1 })
            .where(eq(salesQuotesTable.id, quote.id));

          for (const slab of linkedSlabs) {
            const [lastMemo] = await tx
              .select({ version: movementMemosTable.version })
              .from(movementMemosTable)
              .where(
                and(
                  eq(movementMemosTable.organizationId, orgId),
                  eq(movementMemosTable.entityType, "slab"),
                  eq(movementMemosTable.entityId, slab.id),
                ),
              )
              .orderBy(desc(movementMemosTable.version))
              .limit(1);
            await tx
              .update(slabsTable)
              .set({ status: -1 })
              .where(and(eq(slabsTable.id, slab.id), eq(slabsTable.status, 1)));
            await tx.insert(movementMemosTable).values({
              organizationId: orgId,
              entityType: "slab",
              entityId: slab.id,
              entityRef: slab.qbrSlabId,
              version: (lastMemo?.version ?? 0) + 1,
              fromDen: slab.denCode,
              toDen: slab.denCode,
              fromStage: slab.movementStage,
              toStage: slab.movementStage,
              eventLabel: `VOIDED: Paid sale ${quote.quoteCode} after dual-key approval`,
              performedBy: financeAdminApprovedBy!,
              managerApprovedBy: ownerApprovedBy!,
              isRollback: false,
              qaConfirmed: false,
              notes: lockedRequest.reason,
            });
          }
        }

        const [updated] = await tx
          .update(deletionRequestsTable)
          .set({
            financeAdminApprovedBy,
            ownerApprovedBy,
            status: bothKeysPresent ? "completed" : "pending_keys",
          })
          .where(eq(deletionRequestsTable.id, lockedRequest.id))
          .returning();
        return { request: updated! };
      });

      if ("error" in result) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }
      res.json(mapDeletionRow(result.request));
      return;
    }

    let financeAdminApprovedBy = request.financeAdminApprovedBy;
    let ownerApprovedBy = request.ownerApprovedBy;

    if (user.canApproveDeletionKey === "finance_admin") {
      financeAdminApprovedBy = user.userCode;
    } else if (user.canApproveDeletionKey === "owner") {
      ownerApprovedBy = user.userCode;
    }

    const bothKeysPresent = Boolean(financeAdminApprovedBy && ownerApprovedBy);

    const [updated] = await db
      .update(deletionRequestsTable)
      .set({
        financeAdminApprovedBy,
        ownerApprovedBy,
        status: bothKeysPresent ? "completed" : "pending_keys",
      })
      .where(eq(deletionRequestsTable.id, request.id))
      .returning();

    res.json(mapDeletionRow(updated!));
  } catch (err) {
    next(err);
  }
});

export default router;
