import { Router, type IRouter } from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  db,
  birthstonesTable,
  supplierInvoicesTable,
  supplierPackingListsTable,
  supplierPackingListItemsTable,
  containersTable,
  bundlesTable,
  slabsTable,
  movementMemosTable,
  salesQuotesTable,
  deletionRequestsTable,
  procurementPlansTable,
  procurementPlanLinesTable,
} from "@workspace/db";
import { buildInventoryRollups } from "../lib/inventory-rollups";
import { GetDenMapQueryParams } from "@workspace/api-zod";
import {
  LIFECYCLE_STAGES,
  WAREHOUSE_NAMES,
  getStageDef,
} from "../lib/nqt-standards";
import {
  buildMaterialOrderCode,
  buildOrderOrdinal,
  buildProcurementPlanCode,
} from "../lib/procurement";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { getOrCreateOrganizationFacilities } from "../lib/facilities";

const router: IRouter = Router();

export function mapMemoRow(m: typeof movementMemosTable.$inferSelect) {
  return {
    id: m.id,
    entityType: m.entityType as "container" | "bundle" | "slab" | "procurement_plan",
    entityId: m.entityId,
    entityRef: m.entityRef,
    version: m.version,
    fromDen: m.fromDen,
    toDen: m.toDen,
    fromStage: m.fromStage,
    toStage: m.toStage,
    eventLabel: m.eventLabel,
    performedBy: m.performedBy,
    managerApprovedBy: m.managerApprovedBy ?? null,
    isRollback: m.isRollback,
    qaConfirmed: m.qaConfirmed,
    notes: m.notes ?? null,
    createdAt: m.createdAt.toISOString(),
  };
}

router.get("/standards/stages", (_req, res) => {
  res.json(LIFECYCLE_STAGES);
});

router.get("/dashboard/summary", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const [slabs, quotes, memos, deletions] = await Promise.all([
      db.select().from(slabsTable).where(and(eq(slabsTable.organizationId, orgId), eq(slabsTable.status, 1))),
      db.select().from(salesQuotesTable).where(and(eq(salesQuotesTable.organizationId, orgId), eq(salesQuotesTable.status, 1))),
      db
        .select()
        .from(movementMemosTable)
        .where(eq(movementMemosTable.organizationId, orgId))
        .orderBy(desc(movementMemosTable.createdAt), desc(movementMemosTable.id))
        .limit(12),
      db
        .select()
        .from(deletionRequestsTable)
        .where(and(eq(deletionRequestsTable.organizationId, orgId), eq(deletionRequestsTable.status, "pending_keys"))),
    ]);

    const inventoryRollups = buildInventoryRollups({
      slabs: slabs.map((slab) => ({
        id: slab.id,
        whId: slab.whId,
        movementStage: slab.movementStage,
        status: slab.status,
        sqFt: slab.slabSqft ?? slab.sqFt,
      })),
    });
    const totalSlabs = inventoryRollups.totalSlabs;
    const availableShowroomSlabs = slabs.filter(
      (s) => s.movementStage === 15 && s.activeQuoteId == null,
    ).length;
    const lockedInQuotesSlabs = slabs.filter(
      (s) =>
        (s.movementStage === 14 && s.activeQuoteId != null) ||
        s.movementStage === 16 ||
        s.movementStage === 17 ||
        s.movementStage === 18,
    ).length;
    const inTransitSlabs = inventoryRollups.byWarehouse.find((row) => row.whId === 0)?.slabCount ?? 0;
    const houstonSlabs = inventoryRollups.byWarehouse.find((row) => row.whId === 1)?.slabCount ?? 0;
    const soldSlabs = inventoryRollups.byWarehouse.find((row) => row.whId === 3)?.slabCount ?? 0;

    const activeQuotes = quotes.filter((q) => q.stage === -1 || q.stage === 1 || q.stage === 2 || q.stage === 3);
    const paidQuotes = quotes.filter((q) => q.stage === 4 || q.stage === 5);

    const pipelineQuoteValue = activeQuotes.reduce((acc, q) => acc + q.totalAmount, 0);
    const paidRevenue = paidQuotes.reduce((acc, q) => acc + q.totalAmount, 0);

    const phaseCounts = inventoryRollups.byWarehouse.map(({ whId, slabCount }) => ({
      whId,
      label: WAREHOUSE_NAMES[whId] ?? `Phase ${whId}`,
      count: slabCount,
    }));

    const countByStage = new Map(inventoryRollups.byStage.map((row) => [row.stage, row.count]));
    const stageCounts = LIFECYCLE_STAGES.map((def) => ({
      stage: def.stage,
      label: `${def.denPattern} — ${def.warehouseEvent}`,
      count: countByStage.get(def.stage) ?? 0,
    })).filter((s) => s.count > 0 || s.stage >= 0);

    res.json({
      totalSlabs,
      availableShowroomSlabs,
      lockedInQuotesSlabs,
      inTransitSlabs,
      houstonSlabs,
      soldSlabs,
      activeQuotesCount: activeQuotes.length,
      pipelineQuoteValue: Math.round(pipelineQuoteValue * 100) / 100,
      paidRevenue: Math.round(paidRevenue * 100) / 100,
      pendingDeletionsCount: deletions.length,
      phaseCounts,
      stageCounts,
      recentMovements: memos.map(mapMemoRow),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/dens/map", async (req, res, next) => {
  try {
    const parsed = GetDenMapQueryParams.safeParse({
      ...req.query,
      ...(req.query.warehouseId !== undefined
        ? { warehouseId: Number(req.query.warehouseId) }
        : {}),
    });
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const orgId = getTenantOrgId(req);
    const [
      allSlabs,
      birthstones,
      quotes,
      invoices,
      containers,
      bundles,
      packingLists,
      packingListItems,
      facilities,
      procurementPlans,
      procurementPlanLines,
    ] = await Promise.all([
      db.select().from(slabsTable).where(and(eq(slabsTable.organizationId, orgId), eq(slabsTable.status, 1))),
      db.select().from(birthstonesTable).where(eq(birthstonesTable.organizationId, orgId)),
      db.select().from(salesQuotesTable).where(eq(salesQuotesTable.organizationId, orgId)),
      db.select().from(supplierInvoicesTable).where(eq(supplierInvoicesTable.organizationId, orgId)),
      db.select().from(containersTable).where(and(eq(containersTable.organizationId, orgId), eq(containersTable.status, 1))),
      db.select().from(bundlesTable).where(and(eq(bundlesTable.organizationId, orgId), eq(bundlesTable.status, 1))),
      db.select().from(supplierPackingListsTable).where(eq(supplierPackingListsTable.organizationId, orgId)),
      db.select().from(supplierPackingListItemsTable).where(eq(supplierPackingListItemsTable.organizationId, orgId)),
      getOrCreateOrganizationFacilities(orgId, req.tenant?.organizationName),
      db
        .select()
        .from(procurementPlansTable)
        .where(
          and(
            eq(procurementPlansTable.organizationId, orgId),
            inArray(procurementPlansTable.status, ["draft", "approved"]),
          ),
        ),
      db.select().from(procurementPlanLinesTable).where(eq(procurementPlanLinesTable.organizationId, orgId)),
    ]);
    const facilityByWhId = new Map(facilities.map((f) => [f.whId, f]));

    const bsMap = new Map(birthstones.map((b) => [b.id, b]));
    const quoteMap = new Map(quotes.map((q) => [q.id, q]));
    const packingListByInvoiceId = new Map(
      packingLists.map((pl) => [pl.supplierInvoiceId, pl]),
    );
    const mappedSlabCountByPackingListId = new Map<number, number>();
    for (const item of packingListItems) {
      mappedSlabCountByPackingListId.set(
        item.supplierPackingListId,
        (mappedSlabCountByPackingListId.get(item.supplierPackingListId) ?? 0) + 1,
      );
    }
    const bundlesByContainer = new Map<number, typeof bundles>();
    for (const bundle of bundles) {
      const list = bundlesByContainer.get(bundle.containerId) ?? [];
      list.push(bundle);
      bundlesByContainer.set(bundle.containerId, list);
    }
    const slabsByContainer = new Map<number, typeof allSlabs>();
    for (const slab of allSlabs) {
      const list = slabsByContainer.get(slab.containerId) ?? [];
      list.push(slab);
      slabsByContainer.set(slab.containerId, list);
    }

    const activeInvoices = invoices.filter(
      (invoice) => invoice.orderCode && invoice.movementStage <= 7,
    );
    const orderRows: Array<{
      id: number;
      orderCode: string;
      vendorInvoiceNumber: string;
      containerNumber: string;
      supplierCode: string;
      supplierName: string;
      denCode: string;
      stage: number;
      stageLabel: string;
      totalCrates: number;
      totalSlabs: number;
      invoiceDocumentUrl: string | null;
      packingListId: number | null;
      packingListMapped: boolean;
      materials: Array<{
        id: number;
        materialOrderCode: string;
        birthstoneCode: string;
        speciesName: string;
        finishName: string;
        crateCount: number;
        slabCount: number;
      }>;
    }> = [];

    for (const invoice of activeInvoices) {
      const materialContainers = containers.filter(
        (container) => container.supplierInvoiceId === invoice.id,
      );
      const materials = materialContainers.map((container) => {
        const birthstone = bsMap.get(container.birthstoneId);
        return {
          id: container.id,
          materialOrderCode: container.qbrContainerId,
          birthstoneCode: birthstone?.birthstoneCode ?? "",
          speciesName: birthstone?.stoneSpeciesName ?? "",
          finishName: birthstone?.stoneFinishName ?? "",
          crateCount: bundlesByContainer.get(container.id)?.length ?? 0,
          slabCount: (slabsByContainer.get(container.id) ?? []).length,
        };
      });
      const stageDef = getStageDef(invoice.movementStage);
      const totalCrates = materials.reduce((sum, material) => sum + material.crateCount, 0);
      const totalSlabs = materials.reduce((sum, material) => sum + material.slabCount, 0);
      const packingList = packingListByInvoiceId.get(invoice.id) ?? null;
      const mappedSlabs = packingList ? (mappedSlabCountByPackingListId.get(packingList.id) ?? 0) : 0;
      orderRows.push({
        id: invoice.id,
        orderCode: invoice.orderCode!,
        vendorInvoiceNumber: invoice.vendorInvoiceNumber,
        containerNumber: invoice.containerNumber,
        supplierCode: invoice.supplierCode,
        supplierName: invoice.supplierName,
        denCode: invoice.denCode,
        stage: invoice.movementStage,
        stageLabel: stageDef.warehouseEvent,
        totalCrates,
        totalSlabs,
        invoiceDocumentUrl: invoice.documentObjectPath
          ? `/api/storage/invoices/${invoice.id}/document`
          : null,
        packingListId: packingList?.id ?? null,
        packingListMapped: Boolean(packingList && totalSlabs > 0 && mappedSlabs === totalSlabs),
        materials,
      });
    }

    for (const container of containers) {
      const groupedHOUOrder =
        container.movementStage >= 5 &&
        container.movementStage <= 7 &&
        ["1.0.0", "1.0.1", "1.0.2"].includes(container.denCode);
      if (
        container.supplierInvoiceId != null ||
        (container.movementStage > 4 && !groupedHOUOrder) ||
        (!container.denCode.startsWith("0.") && !groupedHOUOrder)
      ) {
        continue;
      }
      const birthstone = bsMap.get(container.birthstoneId);
      const stageDef = getStageDef(container.movementStage);
      const crateCount = bundlesByContainer.get(container.id)?.length ?? 0;
      const slabCount = (slabsByContainer.get(container.id) ?? []).length;
      orderRows.push({
        id: -container.id,
        orderCode: container.qbrContainerId,
        vendorInvoiceNumber: container.vendorInvoiceNumber,
        containerNumber: container.containerNumber,
        supplierCode: birthstone?.supplierId ?? "",
        supplierName: birthstone?.supplierName ?? "",
        denCode: container.denCode,
        stage: container.movementStage,
        stageLabel: stageDef.warehouseEvent,
        totalCrates: crateCount,
        totalSlabs: slabCount,
        invoiceDocumentUrl: null,
        packingListId: null,
        packingListMapped: false,
        materials: [{
          id: container.id,
          materialOrderCode: container.qbrContainerId,
          birthstoneCode: birthstone?.birthstoneCode ?? "",
          speciesName: birthstone?.stoneSpeciesName ?? "",
          finishName: birthstone?.stoneFinishName ?? "",
          crateCount,
          slabCount,
        }],
      });
    }

    const linesByPlanId = new Map<number, typeof procurementPlanLines>();
    for (const line of procurementPlanLines) {
      const list = linesByPlanId.get(line.planId) ?? [];
      list.push(line);
      linesByPlanId.set(line.planId, list);
    }

    for (const plan of procurementPlans) {
      const planLines = linesByPlanId.get(plan.id) ?? [];
      const orderOrdinal = plan.orderOrdinal ?? buildOrderOrdinal(plan.id, plan.createdAt);
      const materials = planLines.map((line) => {
        const bs = bsMap.get(line.birthstoneId);
        const birthstoneCode = bs?.birthstoneCode ?? "";
        return {
          id: -1_000_000 - line.id,
          materialOrderCode: buildMaterialOrderCode(orderOrdinal, line.bundleCount, birthstoneCode),
          birthstoneCode,
          speciesName: bs?.stoneSpeciesName ?? "",
          finishName: bs?.stoneFinishName ?? "",
          crateCount: line.bundleCount,
          slabCount: line.bundleCount * line.slabsPerBundle,
        };
      });
      const planCode = buildProcurementPlanCode({
        orderOrdinal,
        supplierCode: plan.supplierCode,
        lines: materials.map((m) => ({
          bundleCount: m.crateCount,
          birthstoneCode: m.birthstoneCode,
        })),
      });
      const stageDef = getStageDef(plan.movementStage);
      orderRows.push({
        id: -1_000_000 - plan.id,
        orderCode: planCode,
        vendorInvoiceNumber: plan.status === "draft" ? "Procurement Draft" : "Approved Plan",
        containerNumber: plan.plannedContainerNumber ?? "TBD",
        supplierCode: plan.supplierCode,
        supplierName: plan.supplierName,
        denCode: plan.denCode,
        stage: plan.movementStage,
        stageLabel: stageDef.warehouseEvent,
        totalCrates: materials.reduce((sum, m) => sum + m.crateCount, 0),
        totalSlabs: materials.reduce((sum, m) => sum + m.slabCount, 0),
        invoiceDocumentUrl: null,
        packingListId: null,
        packingListMapped: false,
        materials,
      });
    }

    const inventoryRollups = buildInventoryRollups({
      orders: orderRows.map((order) => ({ id: order.id, denCode: order.denCode, status: 1 })),
      slabs: allSlabs
        .filter((slab) => slab.movementStage >= 8)
        .map((slab) => ({
          id: slab.id,
          whId: slab.whId,
          movementStage: slab.movementStage,
          status: slab.status,
          sqFt: slab.slabSqft ?? slab.sqFt,
        })),
    });
    const warehouses = inventoryRollups.byWarehouse.map(({ whId, slabCount, physicalOrderCount }) => {
      const fac = facilityByWhId.get(whId);
      return {
        whId,
        name: fac ? `${fac.name} (${fac.code})` : (WAREHOUSE_NAMES[whId] ?? `Warehouse ${whId}`),
        slabCount,
        orderCount: physicalOrderCount,
      };
    });

    // Supplier orders stay grouped through the HOU unpack hold at stage 7.
    // Loose slabs enter the warehouse map only after stage 8 assigns a HOU den.
    const slabs = allSlabs.filter((slab) => slab.movementStage >= 8);
    const filteredSlabs =
      parsed.data.warehouseId !== undefined
        ? slabs.filter((s) => s.whId === parsed.data.warehouseId)
        : slabs;

    const slotGroups = new Map<string, typeof filteredSlabs>();
    for (const slab of filteredSlabs) {
      const group = slotGroups.get(slab.denCode) ?? [];
      group.push(slab);
      slotGroups.set(slab.denCode, group);
    }

    const filteredOrderRows =
      parsed.data.warehouseId !== undefined
        ? orderRows.filter((order) => Number(order.denCode.split(".")[0]) === parsed.data.warehouseId)
        : orderRows;
    const filteredOrdersByDen = new Map<string, typeof orderRows>();
    for (const order of filteredOrderRows) {
      const list = filteredOrdersByDen.get(order.denCode) ?? [];
      list.push(order);
      filteredOrdersByDen.set(order.denCode, list);
    }
    const slotCodes = new Set([...slotGroups.keys(), ...filteredOrdersByDen.keys()]);
    const slots = Array.from(slotCodes)
      .map((denCode) => {
        const group = slotGroups.get(denCode) ?? [];
        const orders = filteredOrdersByDen.get(denCode) ?? [];
        const first = group[0];
        const firstOrder = orders[0];
        const stage = first?.movementStage ?? firstOrder?.stage ?? -2;
        const whId = first?.whId ?? (firstOrder ? Number(firstOrder.denCode.split(".")[0]) : 0);
        const stageDef = getStageDef(stage);
        const isPhysical =
          (whId === 1 && stage >= 5 && stage <= 8) ||
          (whId === 2 && stage === 15);
        return {
          denCode,
          whId,
          whLocationId: first?.whLocationId ?? null,
          whSlot: first?.whSlot ?? null,
          label: first?.movementStage !== undefined ? stageDef.warehouseEvent : firstOrder?.stageLabel ?? stageDef.warehouseEvent,
          isVirtual: !isPhysical,
          slabCount: group.length,
          orderCount: orders.length,
          orders,
          slabs: group.map((s) => {
            const bs = bsMap.get(s.birthstoneId);
            const q = s.activeQuoteId ? quoteMap.get(s.activeQuoteId) : null;
            return {
              id: s.id,
              bundleId: s.bundleId,
              containerId: s.containerId,
              slabSeq: s.slabSeq,
              qbrSlabId: s.qbrSlabId,
              qbrRightRef: s.qbrRightRef,
              birthstoneCode: bs?.birthstoneCode ?? "",
              speciesName: bs?.stoneSpeciesName ?? "",
              stoneClassName: bs?.stoneClassName ?? "",
              finishName: bs?.stoneFinishName ?? "",
              supplierName: bs?.supplierName ?? "",
              lengthIn: s.lengthIn,
              widthIn: s.widthIn,
              sqFt: s.sqFt,
              salesQuotePrice: s.salesQuotePrice ?? null,
              whId: s.whId,
              whLocationId: s.whLocationId ?? null,
              whSlot: s.whSlot ?? null,
              denCode: s.denCode,
              originalDenCode: s.originalDenCode ?? null,
              movementStage: s.movementStage,
              stageLabel: getStageDef(s.movementStage).warehouseEvent,
              activeQuoteId: s.activeQuoteId ?? null,
              activeQuoteCode: q?.quoteCode ?? null,
              status: s.status,
            };
          }),
        };
      })
      .sort((a, b) => a.whId - b.whId || a.denCode.localeCompare(b.denCode));

    res.json({ warehouses, slots });
  } catch (err) {
    next(err);
  }
});

export default router;
