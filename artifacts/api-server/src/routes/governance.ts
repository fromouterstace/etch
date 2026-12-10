import { Router, type IRouter } from "express";
import { and, desc, eq } from "drizzle-orm";
import {
  db,
  systemUsersTable,
  deletionRequestsTable,
  containersTable,
  bundlesTable,
  slabsTable,
  salesQuotesTable,
} from "@workspace/db";
import {
  RequestSoftDeleteBody,
  ApproveDeletionKeyParams,
  ApproveDeletionKeyBody,
} from "@workspace/api-zod";

const router: IRouter = Router();

function mapDeletionRow(r: typeof deletionRequestsTable.$inferSelect) {
  return {
    id: r.id,
    entityType: r.entityType as "container" | "bundle" | "slab" | "quote",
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

router.get("/governance/users", async (_req, res, next) => {
  try {
    const users = await db.select().from(systemUsersTable);
    res.json(
      users.map((u) => ({
        id: u.id,
        userCode: u.userCode,
        fullName: u.fullName,
        team: u.team,
        initials: u.initials,
        role: u.role,
        canApproveDeletionKey: u.canApproveDeletionKey as "none" | "finance_admin" | "owner",
      })),
    );
  } catch (err) {
    next(err);
  }
});

router.get("/governance/deletions", async (_req, res, next) => {
  try {
    const rows = await db
      .select()
      .from(deletionRequestsTable)
      .orderBy(desc(deletionRequestsTable.createdAt));
    res.json(rows.map(mapDeletionRow));
  } catch (err) {
    next(err);
  }
});

router.post("/governance/deletions", async (req, res, next) => {
  try {
    const parsed = RequestSoftDeleteBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const { entityType, entityId, requestedBy, reason } = parsed.data;
    let entityRef = "";

    if (entityType === "container") {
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
