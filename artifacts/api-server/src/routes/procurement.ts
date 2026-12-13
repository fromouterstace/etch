import { Router, type IRouter } from "express";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  birthstonesTable,
  movementMemosTable,
  ordersTable,
  procurementPlanLinesTable,
  procurementPlansTable,
  supplierInvoicesTable,
  suppliersTable,
} from "@workspace/db";
import {
  ApproveProcurementPlanBody,
  ApproveProcurementPlanParams,
  CreateProcurementPlanBody,
  DeleteProcurementPlanParams,
  DeleteProcurementPlanResponse,
  ListProcurementPlansResponse,
  ListProcurementPlansResponseItem,
  RejectProcurementPlanBody,
  RejectProcurementPlanParams,
  UpdateProcurementPlanBody,
  UpdateProcurementPlanParams,
} from "@workspace/api-zod";
import {
  buildMaterialOrderId,
  buildOrderOrdinal,
  buildProcurementPlanCode,
  calculateProcurementLineTotal,
  getProcurementStage,
  nextOrderOrdinalForYear,
} from "../lib/procurement";

const router: IRouter = Router();

function rounded(value: number) {
  return Math.round(value * 100) / 100;
}

function findLastDraftRejection(
  transitionMemos: Array<{
    isRollback: boolean;
    fromStage: number;
    toStage: number;
    notes: string | null;
    performedBy: string;
    createdAt: Date;
  }>,
): { reason: string; by: string; at: string } | null {
  for (const memo of transitionMemos) {
    if (memo.isRollback && memo.fromStage === -1 && memo.toStage === -2) {
      return {
        reason: memo.notes ?? "",
        by: memo.performedBy,
        at: memo.createdAt.toISOString(),
      };
    }
    if (!memo.isRollback && memo.toStage === -1) {
      return null;
    }
  }
  return null;
}

function resolveDeleteOperator(req: {
  headers: Record<string, unknown>;
  query: Record<string, unknown>;
  body?: unknown;
  user?: { email?: string | null };
}): string {
  const bodyOperator =
    req.body && typeof req.body === "object" && "performedBy" in req.body
      ? (req.body as { performedBy?: unknown }).performedBy
      : undefined;
  const candidates = [
    req.headers["x-operator-code"],
    req.query.performedBy,
    bodyOperator,
    req.user?.email,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim().slice(0, 100);
    }
  }
  return "SYSTEM";
}

function dateInputToString(value: Date | string | null | undefined) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString().slice(0, 10) : value;
}

async function getPlanResponse(id: number) {
  const [plan] = await db
    .select()
    .from(procurementPlansTable)
    .where(eq(procurementPlansTable.id, id));
  if (!plan) return null;

  const [rows, transitionMemos] = await Promise.all([
    db
      .select({ line: procurementPlanLinesTable, stone: birthstonesTable })
      .from(procurementPlanLinesTable)
      .innerJoin(
        birthstonesTable,
        eq(procurementPlanLinesTable.birthstoneId, birthstonesTable.id),
      )
      .where(eq(procurementPlanLinesTable.planId, id))
      .orderBy(asc(procurementPlanLinesTable.lineNumber)),
    plan.status === "draft"
      ? db
          .select({
            isRollback: movementMemosTable.isRollback,
            fromStage: movementMemosTable.fromStage,
            toStage: movementMemosTable.toStage,
            notes: movementMemosTable.notes,
            performedBy: movementMemosTable.performedBy,
            createdAt: movementMemosTable.createdAt,
          })
          .from(movementMemosTable)
          .where(
            and(
              eq(movementMemosTable.organizationId, plan.organizationId),
              eq(movementMemosTable.entityType, "procurement_plan"),
              eq(movementMemosTable.entityId, id),
            ),
          )
          .orderBy(desc(movementMemosTable.version))
      : Promise.resolve([]),
  ]);

  const lastRejection = plan.status === "draft" ? findLastDraftRejection(transitionMemos) : null;

  const orderOrdinal = plan.orderOrdinal ?? buildOrderOrdinal(plan.id, plan.createdAt);
  const lines = rows.map(({ line, stone }) => ({
    id: line.id,
    materialOrderId: buildMaterialOrderId(orderOrdinal, line.bundleCount, stone.birthstoneCode),
    materialOrderCode: stone.birthstoneCode,
    birthstoneId: stone.id,
    materialName: `${stone.stoneClassName} · ${stone.stoneSpeciesName} · ${stone.stoneFinishName}`,
    bundleCount: line.bundleCount,
    slabsPerBundle: line.slabsPerBundle,
    slabCount: line.bundleCount * line.slabsPerBundle,
    sqFtPerSlab: line.sqFtPerSlab,
    pricePerSqFt: line.pricePerSqFt,
    estimatedTotal: calculateProcurementLineTotal(line),
  }));

  return ListProcurementPlansResponseItem.parse({
    id: plan.id,
    planCode: buildProcurementPlanCode({
      orderOrdinal,
      supplierCode: plan.supplierCode,
      lines,
    }),
    supplierCode: plan.supplierCode,
    supplierName: plan.supplierName,
    plannedContainerNumber: plan.plannedContainerNumber ?? null,
    etaDate: plan.etaDate ?? null,
    notes: plan.notes ?? null,
    status: plan.status,
    denCode: plan.denCode,
    movementStage: plan.movementStage,
    totalBundleCount: lines.reduce((sum, line) => sum + line.bundleCount, 0),
    totalSlabCount: lines.reduce((sum, line) => sum + line.slabCount, 0),
    estimatedTotal: rounded(
      lines.reduce((sum, line) => sum + line.estimatedTotal, 0),
    ),
    createdBy: plan.createdBy,
    updatedBy: plan.updatedBy ?? null,
    createdAt: plan.createdAt.toISOString(),
    updatedAt: plan.updatedAt.toISOString(),
    lastRejectionReason: lastRejection?.reason ?? null,
    lastRejectedBy: lastRejection?.by ?? null,
    lastRejectedAt: lastRejection?.at ?? null,
    lines,
  });
}

async function resolveSupplierLines(
  orgId: number,
  supplierCode: string,
  inputLines: Array<{
    birthstoneId: number;
    bundleCount: number;
    slabsPerBundle: number;
    sqFtPerSlab: number;
  }>,
) {
  const [supplier] = await db
    .select()
    .from(suppliersTable)
    .where(and(eq(suppliersTable.organizationId, orgId), eq(suppliersTable.supplierCode, supplierCode)));
  if (!supplier) return { error: "Supplier not found" as const };

  const ids = inputLines.map((line) => line.birthstoneId);
  if (new Set(ids).size !== ids.length) {
    return { error: "Each material can appear only once in a plan" as const };
  }
  const stones = await db
    .select()
    .from(birthstonesTable)
    .where(and(eq(birthstonesTable.organizationId, orgId), inArray(birthstonesTable.id, ids)));
  const stoneById = new Map(stones.map((stone) => [stone.id, stone]));
  const resolved = inputLines.map((line) => {
    const stone = stoneById.get(line.birthstoneId);
    if (!stone || stone.supplierId.toUpperCase() !== supplierCode) return null;
    return {
      lineNumber: 0,
      birthstoneId: stone.id,
      birthstoneCode: stone.birthstoneCode,
      bundleCount: line.bundleCount,
      slabsPerBundle: line.slabsPerBundle,
      sqFtPerSlab: line.sqFtPerSlab,
      pricePerSqFt: stone.defaultPricePerSqFt,
    };
  });
  if (resolved.some((line) => line === null)) {
    return { error: "Choose materials that belong to the selected supplier" as const };
  }
  return {
    supplier,
    lines: resolved.map((line, index) => ({ ...line!, lineNumber: index + 1 })),
  };
}

async function appendPlanMemo(input: {
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0];
  orgId: number;
  planId: number;
  planCode: string;
  fromDen: string;
  toDen: string;
  fromStage: number;
  toStage: number;
  eventLabel: string;
  performedBy: string;
  notes: string;
  isRollback?: boolean;
}) {
  const previous = await input.tx
    .select({ version: movementMemosTable.version })
    .from(movementMemosTable)
    .where(
      and(
        eq(movementMemosTable.organizationId, input.orgId),
        eq(movementMemosTable.entityType, "procurement_plan"),
        eq(movementMemosTable.entityId, input.planId),
      ),
    )
    .orderBy(desc(movementMemosTable.version))
    .limit(1);
  await input.tx.insert(movementMemosTable).values({
    organizationId: input.orgId,
    entityType: "procurement_plan",
    entityId: input.planId,
    entityRef: input.planCode,
    version: (previous[0]?.version ?? 0) + 1,
    fromDen: input.fromDen,
    toDen: input.toDen,
    fromStage: input.fromStage,
    toStage: input.toStage,
    eventLabel: input.eventLabel,
    performedBy: input.performedBy,
    isRollback: input.isRollback ?? false,
    notes: input.notes,
  });
}

router.get("/procurement/plans", async (req, res, next): Promise<void> => {
  try {
    const plans = await db
      .select()
      .from(procurementPlansTable)
      .where(
        and(
          eq(procurementPlansTable.organizationId, req.tenant!.organizationId),
          inArray(procurementPlansTable.status, ["draft", "approved"]),
        ),
      )
      .orderBy(desc(procurementPlansTable.createdAt), desc(procurementPlansTable.id));
    const responses = await Promise.all(
      plans.map((plan) => getPlanResponse(plan.id)),
    );
    res.json(ListProcurementPlansResponse.parse(responses.filter(Boolean)));
  } catch (err) {
    next(err);
  }
});

router.post("/procurement/plans", async (req, res, next): Promise<void> => {
  try {
    const parsed = CreateProcurementPlanBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const input = parsed.data;
    const orgId = req.tenant!.organizationId;
    const supplierCode = input.supplierCode.trim().toUpperCase();
    const resolved = await resolveSupplierLines(orgId, supplierCode, input.lines);
    if ("error" in resolved) {
      const status = resolved.error === "Supplier not found" ? 404 : 400;
      res.status(status).json({ error: resolved.error });
      return;
    }
    const stage = getProcurementStage("draft");
    const normalizedSupplier = supplierCode.trim().toUpperCase();
    const [existingInvoices, existingPlans] = await Promise.all([
      db
        .select({ orderCode: supplierInvoicesTable.orderCode })
        .from(supplierInvoicesTable)
        .where(eq(supplierInvoicesTable.organizationId, orgId)),
      db
        .select({ orderOrdinal: procurementPlansTable.orderOrdinal })
        .from(procurementPlansTable)
        .where(and(eq(procurementPlansTable.organizationId, orgId), eq(procurementPlansTable.supplierCode, normalizedSupplier))),
    ]);
    const matchingInvoiceCodes = existingInvoices
      .map((r) => r.orderCode)
      .filter((code) => code?.toUpperCase().endsWith(`.${normalizedSupplier}`));
    const orderOrdinal = nextOrderOrdinalForYear([
      ...matchingInvoiceCodes,
      ...existingPlans.map((r) => r.orderOrdinal),
    ]);
    const planCode = buildProcurementPlanCode({
      orderOrdinal,
      supplierCode,
      lines: resolved.lines,
    });
    const [created] = await db.transaction(async (tx) => {
      const [plan] = await tx
        .insert(procurementPlansTable)
        .values({
          organizationId: orgId,
          orderOrdinal,
          supplierCode,
          supplierName: resolved.supplier.name,
          plannedContainerNumber: input.plannedContainerNumber?.trim() || null,
          etaDate: dateInputToString(input.etaDate),
          notes: input.notes?.trim() || null,
          status: "draft",
          denCode: stage.denCode,
          movementStage: stage.movementStage,
          createdBy: input.performedBy,
          updatedBy: input.performedBy,
        })
        .returning();
      await tx.insert(procurementPlanLinesTable).values(
        resolved.lines.map(({ birthstoneCode: _code, ...line }) => ({
          ...line,
          organizationId: orgId,
          planId: plan!.id,
        })),
      );
      await appendPlanMemo({
        tx,
        orgId,
        planId: plan!.id,
        planCode,
        fromDen: stage.denCode,
        toDen: stage.denCode,
        fromStage: stage.movementStage,
        toStage: stage.movementStage,
        eventLabel: "Open; Ordered — Procurement plan saved",
        performedBy: input.performedBy,
        notes: "Internal plan only; no supplier order sent and no inventory created.",
      });
      return [plan!];
    });
    const response = await getPlanResponse(created.id);
    res.status(201).json(ListProcurementPlansResponseItem.parse(response));
  } catch (err) {
    next(err);
  }
});

router.patch(
  "/procurement/plans/:id",
  async (req, res, next): Promise<void> => {
    try {
      const params = UpdateProcurementPlanParams.safeParse({
        id: Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id),
      });
      const parsed = UpdateProcurementPlanBody.safeParse(req.body);
      if (!params.success) {
        res.status(400).json({ error: params.error.message });
        return;
      }
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.message });
        return;
      }
      const orgId = req.tenant!.organizationId;
      const [current] = await db
        .select()
        .from(procurementPlansTable)
        .where(and(eq(procurementPlansTable.organizationId, orgId), eq(procurementPlansTable.id, params.data.id)));
      if (!current) {
        res.status(404).json({ error: "Procurement plan not found" });
        return;
      }
      if (current.status !== "draft") {
        res.status(409).json({ error: "Only draft plans can be edited" });
        return;
      }
      const input = parsed.data;
      const supplierCode = input.supplierCode.trim().toUpperCase();
      const resolved = await resolveSupplierLines(orgId, supplierCode, input.lines);
      if ("error" in resolved) {
        const status = resolved.error === "Supplier not found" ? 404 : 400;
        res.status(status).json({ error: resolved.error });
        return;
      }
      const stage = getProcurementStage("draft");
      const updated = await db.transaction(async (tx) => {
        const [plan] = await tx
          .update(procurementPlansTable)
          .set({
            supplierCode,
            supplierName: resolved.supplier.name,
            plannedContainerNumber: input.plannedContainerNumber?.trim() || null,
            etaDate: dateInputToString(input.etaDate),
            notes: input.notes?.trim() || null,
            updatedBy: input.performedBy,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(procurementPlansTable.id, params.data.id),
              eq(procurementPlansTable.status, "draft"),
              sql`date_trunc('milliseconds', ${procurementPlansTable.updatedAt}) = ${current.updatedAt}`,
            ),
          )
          .returning();
        if (!plan) return null;
        await tx
          .delete(procurementPlanLinesTable)
          .where(eq(procurementPlanLinesTable.planId, plan.id));
        await tx.insert(procurementPlanLinesTable).values(
          resolved.lines.map(({ birthstoneCode: _code, ...line }) => ({
            ...line,
            organizationId: orgId,
            planId: plan.id,
          })),
        );
        const orderOrdinal = plan.orderOrdinal ?? buildOrderOrdinal(plan.id, plan.createdAt);
        await appendPlanMemo({
          tx,
          orgId,
          planId: plan.id,
          planCode: buildProcurementPlanCode({
            orderOrdinal,
            supplierCode: plan.supplierCode,
            lines: resolved.lines,
          }),
          fromDen: stage.denCode,
          toDen: stage.denCode,
          fromStage: stage.movementStage,
          toStage: stage.movementStage,
          eventLabel: "Procurement plan updated",
          performedBy: input.performedBy,
          notes: "Draft plan details and material lines updated.",
        });
        return plan;
      });
      if (!updated) {
        res.status(409).json({ error: "Plan changed; reload before editing" });
        return;
      }
      const response = await getPlanResponse(updated.id);
      res.json(ListProcurementPlansResponseItem.parse(response));
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/procurement/plans/:id/approve",
  async (req, res, next): Promise<void> => {
    try {
      const params = ApproveProcurementPlanParams.safeParse({
        id: Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id),
      });
      const parsed = ApproveProcurementPlanBody.safeParse(req.body);
      if (!params.success) {
        res.status(400).json({ error: params.error.message });
        return;
      }
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.message });
        return;
      }
      const orgId = req.tenant!.organizationId;
      const [current] = await db
        .select()
        .from(procurementPlansTable)
        .where(and(eq(procurementPlansTable.organizationId, orgId), eq(procurementPlansTable.id, params.data.id)));
      if (!current) {
        res.status(404).json({ error: "Procurement plan not found" });
        return;
      }
      if (current.status !== "draft") {
        res.status(409).json({ error: "Only draft plans can be approved" });
        return;
      }
      const from = getProcurementStage("draft");
      const to = getProcurementStage("approved");
      const approved = await db.transaction(async (tx) => {
        const [plan] = await tx
          .update(procurementPlansTable)
          .set({
            status: "approved",
            denCode: to.denCode,
            movementStage: to.movementStage,
            updatedBy: parsed.data.performedBy,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(procurementPlansTable.id, params.data.id),
              eq(procurementPlansTable.status, "draft"),
            ),
          )
          .returning();
        if (!plan) return null;
        const planLineRows = await tx
          .select({ line: procurementPlanLinesTable, stone: birthstonesTable })
          .from(procurementPlanLinesTable)
          .innerJoin(birthstonesTable, eq(procurementPlanLinesTable.birthstoneId, birthstonesTable.id))
          .where(eq(procurementPlanLinesTable.planId, plan.id));
        const orderOrdinal = plan.orderOrdinal ?? buildOrderOrdinal(plan.id, plan.createdAt);
        await appendPlanMemo({
          tx,
          orgId,
          planId: plan.id,
          planCode: buildProcurementPlanCode({
            orderOrdinal,
            supplierCode: plan.supplierCode,
            lines: planLineRows.map(({ line, stone }) => ({
              bundleCount: line.bundleCount,
              birthstoneCode: stone.birthstoneCode,
            })),
          }),
          fromDen: from.denCode,
          toDen: to.denCode,
          fromStage: from.movementStage,
          toStage: to.movementStage,
          eventLabel: "Approved Material Orders; Awaiting Export",
          performedBy: parsed.data.performedBy,
          notes: "Internal approval only; no supplier order sent and no inventory created.",
        });
        return plan;
      });
      if (!approved) {
        res.status(409).json({ error: "Only draft plans can be approved" });
        return;
      }
      const response = await getPlanResponse(approved.id);
      res.json(ListProcurementPlansResponseItem.parse(response));
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/procurement/plans/:id/reject",
  async (req, res, next): Promise<void> => {
    try {
      const params = RejectProcurementPlanParams.safeParse({
        id: Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id),
      });
      const parsed = RejectProcurementPlanBody.safeParse(req.body);
      if (!params.success) {
        res.status(400).json({ error: params.error.message });
        return;
      }
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.message });
        return;
      }
      const reason = parsed.data.reason.trim();
      if (!reason) {
        res.status(400).json({ error: "Rejection reason is required" });
        return;
      }
      const orgId = req.tenant!.organizationId;
      const [current] = await db
        .select()
        .from(procurementPlansTable)
        .where(
          and(
            eq(procurementPlansTable.organizationId, orgId),
            eq(procurementPlansTable.id, params.data.id),
          ),
        );
      if (!current || current.status === "archived") {
        res.status(404).json({ error: "Procurement plan not found" });
        return;
      }
      if (current.status !== "approved") {
        res.status(409).json({ error: "Only approved material orders can be rejected" });
        return;
      }
      const from = getProcurementStage("approved");
      const to = getProcurementStage("draft");
      const rejected = await db.transaction(async (tx) => {
        const [plan] = await tx
          .update(procurementPlansTable)
          .set({
            status: "draft",
            denCode: to.denCode,
            movementStage: to.movementStage,
            updatedBy: parsed.data.performedBy,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(procurementPlansTable.id, params.data.id),
              eq(procurementPlansTable.status, "approved"),
            ),
          )
          .returning();
        if (!plan) return null;
        const planLineRows = await tx
          .select({ line: procurementPlanLinesTable, stone: birthstonesTable })
          .from(procurementPlanLinesTable)
          .innerJoin(birthstonesTable, eq(procurementPlanLinesTable.birthstoneId, birthstonesTable.id))
          .where(eq(procurementPlanLinesTable.planId, plan.id));
        const orderOrdinal = plan.orderOrdinal ?? buildOrderOrdinal(plan.id, plan.createdAt);
        await appendPlanMemo({
          tx,
          orgId,
          planId: plan.id,
          planCode: buildProcurementPlanCode({
            orderOrdinal,
            supplierCode: plan.supplierCode,
            lines: planLineRows.map(({ line, stone }) => ({
              bundleCount: line.bundleCount,
              birthstoneCode: stone.birthstoneCode,
            })),
          }),
          fromDen: from.denCode,
          toDen: to.denCode,
          fromStage: from.movementStage,
          toStage: to.movementStage,
          eventLabel: "Material Order Rejected — Returned to Supplier Quote",
          performedBy: parsed.data.performedBy,
          isRollback: true,
          notes: reason,
        });
        return plan;
      });
      if (!rejected) {
        res.status(409).json({ error: "Only approved material orders can be rejected" });
        return;
      }
      const response = await getPlanResponse(rejected.id);
      res.json(ListProcurementPlansResponseItem.parse(response));
    } catch (err) {
      next(err);
    }
  },
);

router.delete(
  "/procurement/plans/:id",
  async (req, res, next): Promise<void> => {
    try {
      const params = DeleteProcurementPlanParams.safeParse({
        id: Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id),
      });
      if (!params.success) {
        res.status(400).json({ error: params.error.message });
        return;
      }
      const orgId = req.tenant!.organizationId;
      const [current] = await db
        .select()
        .from(procurementPlansTable)
        .where(
          and(
            eq(procurementPlansTable.organizationId, orgId),
            eq(procurementPlansTable.id, params.data.id),
          ),
        );
      if (!current || current.status === "archived") {
        res.status(404).json({ error: "Procurement plan not found" });
        return;
      }
      if (current.status !== "draft") {
        res.status(409).json({
          error: "Approved material orders must be rejected back to supplier quote before deleting",
        });
        return;
      }
      const [linkedOrder] = await db
        .select({ id: ordersTable.id })
        .from(ordersTable)
        .where(
          and(
            eq(ordersTable.organizationId, orgId),
            eq(ordersTable.procurementPlanId, current.id),
          ),
        )
        .limit(1);
      if (linkedOrder) {
        res.status(409).json({ error: "Cannot delete a supplier quote linked to an order" });
        return;
      }

      const performedBy = resolveDeleteOperator(req);

      const stage = getProcurementStage("draft");
      const archived = await db.transaction(async (tx) => {
        const [plan] = await tx
          .update(procurementPlansTable)
          .set({
            status: "archived",
            updatedBy: performedBy,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(procurementPlansTable.id, params.data.id),
              eq(procurementPlansTable.status, "draft"),
            ),
          )
          .returning();
        if (!plan) return null;
        const planLineRows = await tx
          .select({ line: procurementPlanLinesTable, stone: birthstonesTable })
          .from(procurementPlanLinesTable)
          .innerJoin(birthstonesTable, eq(procurementPlanLinesTable.birthstoneId, birthstonesTable.id))
          .where(eq(procurementPlanLinesTable.planId, plan.id));
        const orderOrdinal = plan.orderOrdinal ?? buildOrderOrdinal(plan.id, plan.createdAt);
        const planCode = buildProcurementPlanCode({
          orderOrdinal,
          supplierCode: plan.supplierCode,
          lines: planLineRows.map(({ line, stone }) => ({
            bundleCount: line.bundleCount,
            birthstoneCode: stone.birthstoneCode,
          })),
        });
        await appendPlanMemo({
          tx,
          orgId,
          planId: plan.id,
          planCode,
          fromDen: stage.denCode,
          toDen: stage.denCode,
          fromStage: stage.movementStage,
          toStage: stage.movementStage,
          eventLabel: "Supplier Quote Unsaved / Deleted",
          performedBy,
          notes: "Draft supplier quote removed from active procurement register.",
        });
        return { id: plan.id, planCode };
      });
      if (!archived) {
        res.status(409).json({
          error: "Approved material orders must be rejected back to supplier quote before deleting",
        });
        return;
      }
      res.json(
        DeleteProcurementPlanResponse.parse({
          deleted: true,
          id: archived.id,
          planCode: archived.planCode,
        }),
      );
    } catch (err) {
      next(err);
    }
  },
);

export default router;
