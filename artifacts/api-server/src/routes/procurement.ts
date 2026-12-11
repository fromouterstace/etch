import { Router, type IRouter } from "express";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  birthstonesTable,
  movementMemosTable,
  procurementPlanLinesTable,
  procurementPlansTable,
  supplierInvoicesTable,
  suppliersTable,
} from "@workspace/db";
import {
  ApproveProcurementPlanBody,
  ApproveProcurementPlanParams,
  CreateProcurementPlanBody,
  ListProcurementPlansResponse,
  ListProcurementPlansResponseItem,
  UpdateProcurementPlanBody,
  UpdateProcurementPlanParams,
} from "@workspace/api-zod";
import {
  buildMaterialOrderCode,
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

  const rows = await db
    .select({ line: procurementPlanLinesTable, stone: birthstonesTable })
    .from(procurementPlanLinesTable)
    .innerJoin(
      birthstonesTable,
      eq(procurementPlanLinesTable.birthstoneId, birthstonesTable.id),
    )
    .where(eq(procurementPlanLinesTable.planId, id))
    .orderBy(asc(procurementPlanLinesTable.lineNumber));

  const orderOrdinal = plan.orderOrdinal ?? buildOrderOrdinal(plan.id, plan.createdAt);
  const lines = rows.map(({ line, stone }) => ({
    id: line.id,
    materialOrderCode: buildMaterialOrderCode(orderOrdinal, line.bundleCount, stone.birthstoneCode),
    birthstoneId: stone.id,
    birthstoneCode: stone.birthstoneCode,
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
    notes: input.notes,
  });
}

router.get("/procurement/plans", async (req, res, next): Promise<void> => {
  try {
    const plans = await db
      .select()
      .from(procurementPlansTable)
      .where(eq(procurementPlansTable.organizationId, req.tenant!.organizationId))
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
    const [existingInvoices, existingPlans] = await Promise.all([
      db
        .select({ orderCode: supplierInvoicesTable.orderCode })
        .from(supplierInvoicesTable)
        .where(eq(supplierInvoicesTable.organizationId, orgId)),
      db
        .select({ orderOrdinal: procurementPlansTable.orderOrdinal })
        .from(procurementPlansTable)
        .where(eq(procurementPlansTable.organizationId, orgId)),
    ]);
    const orderOrdinal = nextOrderOrdinalForYear([
      ...existingInvoices.map((r) => r.orderCode),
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

export default router;
