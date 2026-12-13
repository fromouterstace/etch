import { Router, type IRouter } from "express";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { checkSeatQuota } from "../lib/usageQuotas";
import { and, asc, desc, eq, ne, or } from "drizzle-orm";
import {
  db,
  systemUsersTable,
  userRolesTable,
  deletionRequestsTable,
  containersTable,
  materialOrdersTable,
  physicalContainersTable,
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
  ListGovernanceRolesResponse,
  ListSystemUsersResponse,
  CreateSystemUserResponse,
} from "@workspace/api-zod";

const router: IRouter = Router();

const ROLE_TO_TEAM: Record<string, "SALES" | "WH" | "OPS" | "FIN" | "EXEC"> = {
  OWN: "EXEC",
  ADM: "FIN",
  ACC: "FIN",
  PRO: "OPS",
  WHM: "WH",
  WHA: "WH",
  SLM: "SALES",
  SLS: "SALES",
  VWR: "OPS",
  EXT: "OPS",
};

const SYSTEM_USER_ASSIGNMENTS = new Set([
  // Canonical tcf.user_roles assignments
  "EXEC:OWN",
  "FIN:ADM",
  "FIN:ACC",
  "OPS:PRO",
  "WH:WHM",
  "WH:WHA",
  "SALES:SLM",
  "SALES:SLS",
  "OPS:VWR",
  "OPS:EXT",
  // Legacy assignments retained for backwards compatibility
  "SALES:REP",
  "SALES:LEAD",
  "SALES:DIR",
  "WH:LEAD",
  "OPS:MGR",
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
    phoneNumber: u.phoneNumber ?? null,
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
    (actor.role === "LEAD" || actor.role === "DIR" || actor.role === "SLM") &&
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
    (actor.team === "WH" && (actor.role === "LEAD" || actor.role === "WHM")) ||
    (actor.team === "OPS" && actor.role === "MGR")
  ) return true;
  return actor.team === "SALES" &&
    (actor.role === "LEAD" || actor.role === "DIR" || actor.role === "SLM") &&
    seatTeam === "SALES" &&
    destinationTeam === "SALES";
}

function deletionKeyForAssignment(team: string, role: string): "none" | "finance_admin" | "owner" {
  if (team === "FIN" && role === "ADM") return "finance_admin";
  if (team === "EXEC" && role === "OWN") return "owner";
  return "none";
}

function resolveUpdatedDeletionKey(
  seat: typeof systemUsersTable.$inferSelect,
  actor: typeof systemUsersTable.$inferSelect,
  team: string,
  role: string,
): "none" | "finance_admin" | "owner" {
  const assigned = deletionKeyForAssignment(team, role);
  if (assigned !== "none") return assigned;
  if (
    seat.id === actor.id &&
    (seat.canApproveDeletionKey === "owner" || seat.canApproveDeletionKey === "finance_admin")
  ) {
    return seat.canApproveDeletionKey;
  }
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

router.get("/governance/roles", async (_req, res, next) => {
  try {
    const roles = await db
      .select({
        roleCode: userRolesTable.roleCode,
        name: userRolesTable.name,
        description: userRolesTable.description,
        sortOrder: userRolesTable.sortOrder,
      })
      .from(userRolesTable)
      .where(eq(userRolesTable.scope, "tenant"))
      .orderBy(asc(userRolesTable.sortOrder), asc(userRolesTable.id));

    res.json(
      ListGovernanceRolesResponse.parse(
        roles.map((r) => ({
          roleCode: r.roleCode,
          name: r.name,
          description: r.description ?? null,
          team: ROLE_TO_TEAM[r.roleCode] ?? "OPS",
          sortOrder: r.sortOrder,
        })),
      ),
    );
  } catch (err) {
    next(err);
  }
});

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
        phoneNumber: input.phoneNumber?.trim() || null,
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

async function hasConflictingSeatEmail(email: string | null, excludeId: number): Promise<boolean> {
  if (!email) return false;
  const [owner] = await db
    .select({ id: systemUsersTable.id })
    .from(systemUsersTable)
    .where(and(eq(systemUsersTable.email, email), ne(systemUsersTable.id, excludeId)))
    .limit(1);
  return Boolean(owner);
}

async function findSystemUserReferences(seat: { id: number; userCode: string }): Promise<string[]> {
  const checks: Array<[string, Promise<Array<{ id: number }>>]> = [
    [
      "sales quotes",
      db.select({ id: salesQuotesTable.id }).from(salesQuotesTable)
        .where(eq(salesQuotesTable.salesRepUserId, seat.userCode)).limit(1),
    ],
    [
      "sales goals",
      db.select({ id: salesGoalsTable.id }).from(salesGoalsTable)
        .where(or(eq(salesGoalsTable.salesRepUserId, seat.userCode), eq(salesGoalsTable.setBy, seat.userCode))).limit(1),
    ],
    [
      "movement audit records",
      db.select({ id: movementMemosTable.id }).from(movementMemosTable)
        .where(or(eq(movementMemosTable.performedBy, seat.userCode), eq(movementMemosTable.managerApprovedBy, seat.userCode))).limit(1),
    ],
    [
      "supplier invoices",
      db.select({ id: supplierInvoicesTable.id }).from(supplierInvoicesTable)
        .where(eq(supplierInvoicesTable.ingestedBy, seat.userCode)).limit(1),
    ],
    [
      "packing lists",
      db.select({ id: supplierPackingListsTable.id }).from(supplierPackingListsTable)
        .where(eq(supplierPackingListsTable.ingestedBy, seat.userCode)).limit(1),
    ],
    [
      "packing-list audit records",
      db.select({ id: supplierPackingListItemsTable.id }).from(supplierPackingListItemsTable)
        .where(eq(supplierPackingListItemsTable.performedBy, seat.userCode)).limit(1),
    ],
    [
      "governance approvals",
      db.select({ id: deletionRequestsTable.id }).from(deletionRequestsTable)
        .where(or(
          eq(deletionRequestsTable.requestedBy, seat.userCode),
          eq(deletionRequestsTable.financeAdminApprovedBy, seat.userCode),
          eq(deletionRequestsTable.ownerApprovedBy, seat.userCode),
        )).limit(1),
    ],
    [
      "other profile records",
      db.select({ id: systemUsersTable.id }).from(systemUsersTable)
        .where(and(
          ne(systemUsersTable.id, seat.id),
          or(
            eq(systemUsersTable.createdBy, seat.userCode),
            eq(systemUsersTable.updatedBy, seat.userCode),
            eq(systemUsersTable.deactivatedBy, seat.userCode),
          ),
        )).limit(1),
    ],
    [
      "sales settings",
      db.select({ id: appSettingsTable.id }).from(appSettingsTable)
        .where(eq(appSettingsTable.updatedBy, seat.userCode)).limit(1),
    ],
    [
      "payment settings",
      db.select({ id: paymentProviderConfigsTable.id }).from(paymentProviderConfigsTable)
        .where(eq(paymentProviderConfigsTable.updatedBy, seat.userCode)).limit(1),
    ],
  ];
  const results = await Promise.all(checks.map(([, q]) => q));
  return checks.filter((_, i) => results[i]!.length > 0).map(([label]) => label);
}

function parseSeatUpdateFields(input: {
  firstName: string;
  middleName?: string | null;
  lastName: string;
  email?: string | null;
  team: string;
  role: string;
}) {
  const firstName = input.firstName.trim();
  const middleName = input.middleName?.trim() || null;
  const lastName = input.lastName.trim();
  const email = input.email?.trim().toLowerCase() || null;
  if (!firstName || !lastName || !SYSTEM_USER_ASSIGNMENTS.has(`${input.team}:${input.role}`)) {
    return null;
  }
  const initials = `${firstName[0]}${lastName[0]}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
  return {
    firstName,
    middleName,
    lastName,
    fullName: [firstName, middleName, lastName].filter(Boolean).join(" "),
    email,
    initials,
  };
}

router.patch("/governance/users/:id", async (req, res, next): Promise<void> => {
  try {
    const params = UpdateSystemUserParams.safeParse(req.params);
    const parsed = UpdateSystemUserBody.safeParse(req.body);
    if (!params.success || !parsed.success) {
      res.status(400).json({ error: params.success ? parsed.error!.message : params.error.message });
      return;
    }
    const input = parsed.data;
    const fields = parseSeatUpdateFields(input);
    if (!fields) {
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
    const [actor] = await db
      .select()
      .from(systemUsersTable)
      .where(eq(systemUsersTable.userCode, input.updatedBy))
      .limit(1);
    if (!actor || !canManageSeat(actor, seat.team, input.team)) {
      res.status(403).json({ error: "You cannot edit this seat or assign that role." });
      return;
    }
    if (input.team !== seat.team && !isSystemAdmin(actor)) {
      res.status(403).json({ error: "Only Owners and Finance Admins can reassign a seat to a different team." });
      return;
    }

    if (await hasConflictingSeatEmail(fields.email, seat.id)) {
      res.status(409).json({ error: "That email already belongs to another system-user profile." });
      return;
    }

    const [updated] = await db
      .update(systemUsersTable)
      .set({
        ...fields,
        ...(input.phoneNumber !== undefined
          ? { phoneNumber: input.phoneNumber?.trim() || null }
          : {}),
        team: input.team,
        role: input.role,
        canApproveDeletionKey: resolveUpdatedDeletionKey(seat, actor, input.team, input.role),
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
    if (!params.success || !parsed.success) {
      res.status(400).json({ error: params.success ? parsed.error!.message : params.error.message });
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

    const referencedBy = await findSystemUserReferences(seat);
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

type DeletionPrepareResult =
  | { ok: true; entityRef: string }
  | { ok: false; status: number; error: string };

async function preparePaidSaleVoid(entityId: number): Promise<DeletionPrepareResult> {
  const [quote] = await db.select().from(salesQuotesTable).where(eq(salesQuotesTable.id, entityId));
  if (!quote) return { ok: false, status: 404, error: "Sales quote not found" };
  if (quote.status !== 1 || quote.stage !== 4 || !quote.transactionId || !quote.paidAt) {
    return {
      ok: false,
      status: 400,
      error: "Only an active Paid In Full sale with a recorded transaction can be voided.",
    };
  }
  const linkedSlabs = await db
    .select()
    .from(slabsTable)
    .where(and(eq(slabsTable.activeQuoteId, quote.id), eq(slabsTable.status, 1)));
  if (linkedSlabs.length === 0 || linkedSlabs.some((slab) => slab.movementStage !== 19)) {
    return {
      ok: false,
      status: 400,
      error: "The paid sale must still hold active stage-19 slabs to request a void.",
    };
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
    return { ok: false, status: 409, error: "A paid-sale void request already exists for this quote." };
  }
  return { ok: true, entityRef: quote.quoteCode };
}

async function prepareContainerDeletion(entityId: number): Promise<DeletionPrepareResult> {
  const [c] = await db.select().from(containersTable).where(eq(containersTable.id, entityId));
  if (!c) return { ok: false, status: 404, error: "Container not found" };
  const activeBundles = await db
    .select()
    .from(bundlesTable)
    .where(and(eq(bundlesTable.containerId, entityId), eq(bundlesTable.status, 1)));
  if (activeBundles.length > 0) {
    return {
      ok: false,
      status: 400,
      error: `No-Orphan Safeguard: Container ${c.containerNumber} still has ${activeBundles.length} active bundle(s). Delete or reassign children first.`,
    };
  }
  await db.update(containersTable).set({ status: -1 }).where(eq(containersTable.id, entityId));
  const [linkedOrder] = await db
    .select()
    .from(materialOrdersTable)
    .where(and(
      eq(materialOrdersTable.organizationId, c.organizationId),
      eq(materialOrdersTable.legacyContainerRowId, entityId),
    ))
    .limit(1);
  if (linkedOrder) {
    await db
      .update(materialOrdersTable)
      .set({ status: -1 })
      .where(eq(materialOrdersTable.id, linkedOrder.id));
    if (linkedOrder.physicalContainerRowId != null) {
      const remaining = await db
        .select({ id: materialOrdersTable.id })
        .from(materialOrdersTable)
        .where(and(
          eq(materialOrdersTable.organizationId, c.organizationId),
          eq(materialOrdersTable.physicalContainerRowId, linkedOrder.physicalContainerRowId),
          eq(materialOrdersTable.status, 1),
        ));
      if (remaining.length === 0) {
        await db
          .update(physicalContainersTable)
          .set({ status: -1 })
          .where(eq(physicalContainersTable.id, linkedOrder.physicalContainerRowId));
      }
    }
  }
  return { ok: true, entityRef: c.containerNumber };
}

async function prepareBundleDeletion(entityId: number): Promise<DeletionPrepareResult> {
  const [b] = await db.select().from(bundlesTable).where(eq(bundlesTable.id, entityId));
  if (!b) return { ok: false, status: 404, error: "Bundle not found" };
  const activeSlabs = await db
    .select()
    .from(slabsTable)
    .where(and(eq(slabsTable.bundleId, entityId), eq(slabsTable.status, 1)));
  if (activeSlabs.length > 0) {
    return {
      ok: false,
      status: 400,
      error: `No-Orphan Safeguard: Bundle ${b.qbrBundleId} still has ${activeSlabs.length} active slab(s). Delete children first.`,
    };
  }
  await db.update(bundlesTable).set({ status: -1 }).where(eq(bundlesTable.id, entityId));
  return { ok: true, entityRef: b.qbrBundleId };
}

async function prepareSlabDeletion(entityId: number): Promise<DeletionPrepareResult> {
  const [s] = await db.select().from(slabsTable).where(eq(slabsTable.id, entityId));
  if (!s) return { ok: false, status: 404, error: "Slab not found" };
  if (s.activeQuoteId != null) {
    return {
      ok: false,
      status: 400,
      error: `Slab ${s.qbrSlabId} is currently linked to an active quote/invoice and cannot be deleted.`,
    };
  }
  await db.update(slabsTable).set({ status: -1 }).where(eq(slabsTable.id, entityId));
  return { ok: true, entityRef: s.qbrSlabId };
}

async function prepareQuoteDeletion(entityId: number): Promise<DeletionPrepareResult> {
  const [q] = await db.select().from(salesQuotesTable).where(eq(salesQuotesTable.id, entityId));
  if (!q) return { ok: false, status: 404, error: "Sales Quote not found" };
  const linkedSlabs = await db.select().from(slabsTable).where(eq(slabsTable.activeQuoteId, entityId));
  if (linkedSlabs.length > 0) {
    return {
      ok: false,
      status: 400,
      error: `Quote ${q.quoteCode} still holds ${linkedSlabs.length} slab(s). Close or cancel the quote first.`,
    };
  }
  await db.update(salesQuotesTable).set({ status: -1 }).where(eq(salesQuotesTable.id, entityId));
  return { ok: true, entityRef: q.quoteCode };
}

async function prepareDeletionEntity(
  entityType: string,
  entityId: number,
): Promise<DeletionPrepareResult> {
  switch (entityType) {
    case "paid_sale_void":
      return preparePaidSaleVoid(entityId);
    case "container":
      return prepareContainerDeletion(entityId);
    case "bundle":
      return prepareBundleDeletion(entityId);
    case "slab":
      return prepareSlabDeletion(entityId);
    case "quote":
      return prepareQuoteDeletion(entityId);
    default:
      return { ok: true, entityRef: "" };
  }
}

router.post("/governance/deletions", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const parsed = RequestSoftDeleteBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const { entityType, entityId, requestedBy, reason } = parsed.data;
    const prepared = await prepareDeletionEntity(entityType, entityId);
    if (!prepared.ok) {
      res.status(prepared.status).json({ error: prepared.error });
      return;
    }

    const [created] = await db
      .insert(deletionRequestsTable)
      .values({
        organizationId: orgId,
        entityType,
        entityId,
        entityRef: prepared.entityRef,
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

function resolveNextDualApprovalKeys(
  lockedRequest: typeof deletionRequestsTable.$inferSelect,
  user: { userCode: string; canApproveDeletionKey: string | null },
):
  | { ok: true; financeAdminApprovedBy: string | null; ownerApprovedBy: string | null; bothKeysPresent: boolean }
  | { ok: false; status: 400 | 409; error: string } {
  let financeAdminApprovedBy = lockedRequest.financeAdminApprovedBy;
  let ownerApprovedBy = lockedRequest.ownerApprovedBy;
  if (user.canApproveDeletionKey === "finance_admin") {
    if (financeAdminApprovedBy && financeAdminApprovedBy !== user.userCode) {
      return { ok: false, status: 409, error: "The Finance/Admin key has already been applied." };
    }
    financeAdminApprovedBy ??= user.userCode;
  } else if (user.canApproveDeletionKey === "owner") {
    if (ownerApprovedBy && ownerApprovedBy !== user.userCode) {
      return { ok: false, status: 409, error: "The Owner key has already been applied." };
    }
    ownerApprovedBy ??= user.userCode;
  }
  const bothKeysPresent = Boolean(financeAdminApprovedBy && ownerApprovedBy);
  if (bothKeysPresent && financeAdminApprovedBy === ownerApprovedBy) {
    return {
      ok: false,
      status: 400,
      error: "Two distinct approvers must apply the Finance/Admin and Owner keys.",
    };
  }
  return { ok: true, financeAdminApprovedBy, ownerApprovedBy, bothKeysPresent };
}

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function executePaidSaleVoidInTx(
  tx: DbTx,
  orgId: number,
  lockedRequest: typeof deletionRequestsTable.$inferSelect,
  financeAdminApprovedBy: string,
  ownerApprovedBy: string,
): Promise<{ error: string; status: 409 } | null> {
  const [quote] = await tx
    .select()
    .from(salesQuotesTable)
    .where(eq(salesQuotesTable.id, lockedRequest.entityId))
    .for("update");
  if (!quote || quote.status !== 1 || quote.stage !== 4 || !quote.transactionId || !quote.paidAt) {
    return {
      error: "The paid sale changed after this request was opened; no records were changed.",
      status: 409,
    };
  }
  const linkedSlabs = await tx
    .select()
    .from(slabsTable)
    .where(and(eq(slabsTable.activeQuoteId, quote.id), eq(slabsTable.status, 1)))
    .for("update");
  if (linkedSlabs.length === 0 || linkedSlabs.some((slab) => slab.movementStage !== 19)) {
    return {
      error: "The paid sale no longer has eligible stage-19 slabs; no records were changed.",
      status: 409,
    };
  }

  await tx.update(salesQuotesTable).set({ status: -1 }).where(eq(salesQuotesTable.id, quote.id));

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
      performedBy: financeAdminApprovedBy,
      managerApprovedBy: ownerApprovedBy,
      isRollback: false,
      qaConfirmed: false,
      notes: lockedRequest.reason,
    });
  }
  return null;
}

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

        const keys = resolveNextDualApprovalKeys(lockedRequest, user);
        if (!keys.ok) return { error: keys.error, status: keys.status };

        if (keys.bothKeysPresent) {
          const voidErr = await executePaidSaleVoidInTx(
            tx,
            orgId,
            lockedRequest,
            keys.financeAdminApprovedBy!,
            keys.ownerApprovedBy!,
          );
          if (voidErr) return voidErr;
        }

        const [updated] = await tx
          .update(deletionRequestsTable)
          .set({
            financeAdminApprovedBy: keys.financeAdminApprovedBy,
            ownerApprovedBy: keys.ownerApprovedBy,
            status: keys.bothKeysPresent ? "completed" : "pending_keys",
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
