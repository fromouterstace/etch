import { Router, type IRouter } from "express";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import {
  db,
  birthstonesTable,
  supplierInvoicesTable,
  supplierPackingListsTable,
  supplierPackingListItemsTable,
  containersTable,
  materialOrdersTable,
  physicalContainersTable,
  bundlesTable,
  slabsTable,
  movementMemosTable,
  salesQuotesTable,
  deletionRequestsTable,
  procurementPlansTable,
  procurementPlanLinesTable,
} from "@workspace/db";
import { buildInventoryRollups } from "../lib/inventory-rollups";
import { listMaterialCatalog, type MaterialCatalogEntry } from "../lib/material-catalog";
import { GetDenMapQueryParams } from "@workspace/api-zod";
import {
  LIFECYCLE_STAGES,
  WAREHOUSE_NAMES,
  getStageDef,
} from "../lib/nqt-standards";
import {
  buildMaterialOrderId,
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
    const [slabs, quotes, memos, [deletionCountRow]] = await Promise.all([
      db
        .select({
          id: slabsTable.id,
          whId: slabsTable.whId,
          movementStage: slabsTable.movementStage,
          status: slabsTable.status,
          activeQuoteId: slabsTable.activeQuoteId,
          slabSqft: slabsTable.slabSqft,
          sqFt: slabsTable.sqFt,
        })
        .from(slabsTable)
        .where(and(eq(slabsTable.organizationId, orgId), eq(slabsTable.status, 1))),
      db
        .select({
          stage: salesQuotesTable.stage,
          totalAmount: salesQuotesTable.totalAmount,
        })
        .from(salesQuotesTable)
        .where(and(eq(salesQuotesTable.organizationId, orgId), eq(salesQuotesTable.status, 1))),
      db
        .select()
        .from(movementMemosTable)
        .where(eq(movementMemosTable.organizationId, orgId))
        .orderBy(desc(movementMemosTable.createdAt), desc(movementMemosTable.id))
        .limit(12),
      db
        .select({ count: sql<number>`count(*)::int` })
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
        (s.whId === 2 && s.activeQuoteId != null) ||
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
      pendingDeletionsCount: Number(deletionCountRow?.count ?? 0),
      phaseCounts,
      stageCounts,
      recentMovements: memos.map(mapMemoRow),
    });
  } catch (err) {
    next(err);
  }
});

type DenOrderMaterial = {
  id: number;
  materialOrderId: string;
  materialOrderCode: string;
  speciesName: string;
  finishName: string;
  crateCount: number;
  slabCount: number;
};

type DenOrderRow = {
  id: number;
  physicalContainerRowId: number | null;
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
  materials: DenOrderMaterial[];
};

function groupByKey<T, K>(items: T[], getKey: (item: T) => K): Map<K, T[]> {
  const grouped = new Map<K, T[]>();
  for (const item of items) {
    const key = getKey(item);
    const list = grouped.get(key) ?? [];
    list.push(item);
    grouped.set(key, list);
  }
  return grouped;
}

type CanonicalDenLookups = {
  materialOrderByLegacyId: Map<number, typeof materialOrdersTable.$inferSelect>;
  physicalContainerById: Map<number, typeof physicalContainersTable.$inferSelect>;
  physicalContainersByOrderRowId: Map<number, Array<typeof physicalContainersTable.$inferSelect>>;
  catalogByCode: Map<string, MaterialCatalogEntry>;
};

function resolveOrderMaterialLabels(
  container: typeof containersTable.$inferSelect,
  bsMap: Map<number, typeof birthstonesTable.$inferSelect>,
  canonical: CanonicalDenLookups,
) {
  const materialOrder = canonical.materialOrderByLegacyId.get(container.id);
  const catalog = materialOrder ? canonical.catalogByCode.get(materialOrder.materialOrderCode) : undefined;
  if (materialOrder && catalog) {
    return {
      materialOrderId: materialOrder.materialOrderId,
      materialOrderCode: materialOrder.materialOrderCode,
      speciesName: catalog.stoneSpeciesName,
      finishName: catalog.stoneFinishName,
      supplierCode: catalog.stoneSupplierId,
      supplierName: catalog.supplierName,
    };
  }
  const birthstone = bsMap.get(container.birthstoneId);
  if (birthstone) {
    return {
      materialOrderId: materialOrder ? materialOrder.materialOrderId : container.qbrContainerId,
      materialOrderCode: materialOrder ? materialOrder.materialOrderCode : birthstone.birthstoneCode,
      speciesName: birthstone.stoneSpeciesName,
      finishName: birthstone.stoneFinishName,
      supplierCode: birthstone.supplierId,
      supplierName: birthstone.supplierName,
    };
  }
  return {
    materialOrderId: container.qbrContainerId,
    materialOrderCode: "",
    speciesName: "",
    finishName: "",
    supplierCode: "",
    supplierName: "",
  };
}

function buildDenOrderMaterial(input: {
  container: typeof containersTable.$inferSelect;
  bsMap: Map<number, typeof birthstonesTable.$inferSelect>;
  canonical: CanonicalDenLookups;
  crateCount: number;
  slabCount: number;
}): DenOrderMaterial {
  const labels = resolveOrderMaterialLabels(input.container, input.bsMap, input.canonical);
  return {
    id: input.container.id,
    materialOrderId: labels.materialOrderId,
    materialOrderCode: labels.materialOrderCode,
    speciesName: labels.speciesName,
    finishName: labels.finishName,
    crateCount: input.crateCount,
    slabCount: input.slabCount,
  };
}

function resolveInvoicePhysicalContainerRowId(
  invoice: typeof supplierInvoicesTable.$inferSelect,
  materialContainers: Array<typeof containersTable.$inferSelect>,
  canonical: CanonicalDenLookups,
): number | null {
  const fromMaterials = [...new Set(
    materialContainers.flatMap((container) => {
      const rowId = canonical.materialOrderByLegacyId.get(container.id)?.physicalContainerRowId;
      return rowId == null ? [] : [rowId];
    }),
  )];
  if (fromMaterials.length === 1) return fromMaterials[0]!;
  if (fromMaterials.length > 1 || invoice.orderId == null) return null;
  const orderContainers = canonical.physicalContainersByOrderRowId.get(invoice.orderId) ?? [];
  return orderContainers.length === 1 ? orderContainers[0]!.id : null;
}

function buildInvoiceOrderRows(input: {
  invoices: Array<typeof supplierInvoicesTable.$inferSelect>;
  containers: Array<typeof containersTable.$inferSelect>;
  bsMap: Map<number, typeof birthstonesTable.$inferSelect>;
  canonical: CanonicalDenLookups;
  bundleCountByContainer: Map<number, number>;
  slabCountByContainer: Map<number, number>;
  packingListByInvoiceId: Map<number, typeof supplierPackingListsTable.$inferSelect>;
  mappedSlabCountByPackingListId: Map<number, number>;
}): DenOrderRow[] {
  const rows: DenOrderRow[] = [];
  const activeInvoices = input.invoices.filter(
    (invoice) => invoice.orderCode && invoice.movementStage <= 7,
  );
  for (const invoice of activeInvoices) {
    const materialContainers = input.containers.filter(
      (container) => container.supplierInvoiceId === invoice.id,
    );
    const materials = materialContainers.map((container) =>
      buildDenOrderMaterial({
        container,
        bsMap: input.bsMap,
        canonical: input.canonical,
        crateCount: input.bundleCountByContainer.get(container.id) ?? 0,
        slabCount: input.slabCountByContainer.get(container.id) ?? 0,
      }),
    );
    const physicalContainerRowId = resolveInvoicePhysicalContainerRowId(
      invoice,
      materialContainers,
      input.canonical,
    );
    const physicalContainer = physicalContainerRowId != null
      ? input.canonical.physicalContainerById.get(physicalContainerRowId)
      : undefined;
    const stageDef = getStageDef(invoice.movementStage);
    const totalCrates = materials.reduce((sum, material) => sum + material.crateCount, 0);
    const totalSlabs = materials.reduce((sum, material) => sum + material.slabCount, 0);
    const packingList = input.packingListByInvoiceId.get(invoice.id) ?? null;
    const mappedSlabs = packingList ? (input.mappedSlabCountByPackingListId.get(packingList.id) ?? 0) : 0;
    rows.push({
      id: invoice.id,
      physicalContainerRowId,
      orderCode: invoice.orderCode!,
      vendorInvoiceNumber: invoice.vendorInvoiceNumber,
      containerNumber: physicalContainer?.containerId ?? invoice.containerNumber,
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
  return rows;
}

function isLegacyGroupedOrderContainer(container: typeof containersTable.$inferSelect): boolean {
  if (container.supplierInvoiceId != null) return false;
  const groupedHOUOrder =
    container.movementStage >= 5 &&
    container.movementStage <= 7 &&
    ["1.0.0", "1.0.1", "1.0.2"].includes(container.denCode);
  return groupedHOUOrder || (container.movementStage <= 4 && container.denCode.startsWith("0."));
}

function buildManualPhysicalContainerOrderRow(input: {
  physicalContainer: typeof physicalContainersTable.$inferSelect | undefined;
  groupContainers: Array<typeof containersTable.$inferSelect>;
  bsMap: Map<number, typeof birthstonesTable.$inferSelect>;
  canonical: CanonicalDenLookups;
  bundleCountByContainer: Map<number, number>;
  slabCountByContainer: Map<number, number>;
}): DenOrderRow {
  const first = input.groupContainers[0]!;
  const firstLabels = resolveOrderMaterialLabels(first, input.bsMap, input.canonical);
  const materials = input.groupContainers.map((container) =>
    buildDenOrderMaterial({
      container,
      bsMap: input.bsMap,
      canonical: input.canonical,
      crateCount: input.bundleCountByContainer.get(container.id) ?? 0,
      slabCount: input.slabCountByContainer.get(container.id) ?? 0,
    }),
  );
  const pc = input.physicalContainer;
  const stage = pc ? pc.movementStage : first.movementStage;
  return {
    id: pc ? -pc.id : -first.id,
    physicalContainerRowId: pc ? pc.id : null,
    orderCode: pc ? pc.containerId : first.qbrContainerId,
    vendorInvoiceNumber: pc ? pc.vendorInvoiceNumber : first.vendorInvoiceNumber,
    containerNumber: pc ? pc.containerId : first.containerNumber,
    supplierCode: firstLabels.supplierCode,
    supplierName: firstLabels.supplierName,
    denCode: pc ? pc.denCode : first.denCode,
    stage,
    stageLabel: getStageDef(stage).warehouseEvent,
    totalCrates: materials.reduce((sum, m) => sum + m.crateCount, 0),
    totalSlabs: materials.reduce((sum, m) => sum + m.slabCount, 0),
    invoiceDocumentUrl: null,
    packingListId: null,
    packingListMapped: false,
    materials,
  };
}

function buildLegacyContainerOrderRows(input: {
  containers: Array<typeof containersTable.$inferSelect>;
  bsMap: Map<number, typeof birthstonesTable.$inferSelect>;
  canonical: CanonicalDenLookups;
  bundleCountByContainer: Map<number, number>;
  slabCountByContainer: Map<number, number>;
}): DenOrderRow[] {
  const grouped = new Map<string, Array<typeof containersTable.$inferSelect>>();
  for (const container of input.containers.filter(isLegacyGroupedOrderContainer)) {
    const physicalRowId = input.canonical.materialOrderByLegacyId.get(container.id)?.physicalContainerRowId;
    const key = physicalRowId != null ? `physical:${physicalRowId}` : `legacy:${container.id}`;
    const list = grouped.get(key) ?? [];
    list.push(container);
    grouped.set(key, list);
  }
  return Array.from(grouped.values()).map((groupContainers) => {
    const physicalRowId = input.canonical.materialOrderByLegacyId.get(groupContainers[0]!.id)?.physicalContainerRowId;
    const physicalContainer = physicalRowId != null
      ? input.canonical.physicalContainerById.get(physicalRowId)
      : undefined;
    return buildManualPhysicalContainerOrderRow({
      physicalContainer,
      groupContainers,
      bsMap: input.bsMap,
      canonical: input.canonical,
      bundleCountByContainer: input.bundleCountByContainer,
      slabCountByContainer: input.slabCountByContainer,
    });
  });
}

function buildProcurementPlanOrderRows(input: {
  procurementPlans: Array<typeof procurementPlansTable.$inferSelect>;
  linesByPlanId: Map<number, Array<typeof procurementPlanLinesTable.$inferSelect>>;
  bsMap: Map<number, typeof birthstonesTable.$inferSelect>;
}): DenOrderRow[] {
  return input.procurementPlans.map((plan) => {
    const planLines = input.linesByPlanId.get(plan.id) ?? [];
    const orderOrdinal = plan.orderOrdinal ?? buildOrderOrdinal(plan.id, plan.createdAt);
    const materials = planLines.map((line) => {
      const bs = input.bsMap.get(line.birthstoneId);
      const birthstoneCode = bs?.birthstoneCode ?? "";
      return {
        id: -1_000_000 - line.id,
        materialOrderId: buildMaterialOrderId(orderOrdinal, line.bundleCount, birthstoneCode),
        materialOrderCode: birthstoneCode,
        speciesName: bs?.stoneSpeciesName ?? "",
        finishName: bs?.stoneFinishName ?? "",
        crateCount: line.bundleCount,
        slabCount: line.bundleCount * line.slabsPerBundle,
      };
    });
    const planCode = buildProcurementPlanCode({
      orderOrdinal,
      supplierCode: plan.supplierCode,
      lines: materials.map((material) => ({ bundleCount: material.crateCount })),
    });
    const stageDef = getStageDef(plan.movementStage);
    return {
      id: -1_000_000 - plan.id,
      physicalContainerRowId: null,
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
    };
  });
}

function formatBirthstoneFields(bs: typeof birthstonesTable.$inferSelect | undefined) {
  return {
    birthstoneCode: bs?.birthstoneCode ?? "",
    speciesName: bs?.stoneSpeciesName ?? "",
    stoneClassName: bs?.stoneClassName ?? "",
    finishName: bs?.stoneFinishName ?? "",
    supplierName: bs?.supplierName ?? "",
  };
}

type DenMapSlabRow = Pick<
  typeof slabsTable.$inferSelect,
  | "id"
  | "bundleId"
  | "containerId"
  | "birthstoneId"
  | "slabSeq"
  | "qbrSlabId"
  | "qbrRightRef"
  | "lengthIn"
  | "widthIn"
  | "sqFt"
  | "salesQuotePrice"
  | "whId"
  | "whLocationId"
  | "whSlot"
  | "denCode"
  | "originalDenCode"
  | "movementStage"
  | "activeQuoteId"
  | "status"
>;

function formatDenMapSlab(
  s: DenMapSlabRow,
  bsMap: Map<number, typeof birthstonesTable.$inferSelect>,
  quoteCodeById: Map<number, string>,
) {
  const activeQuoteCode = s.activeQuoteId ? (quoteCodeById.get(s.activeQuoteId) ?? null) : null;
  return {
    id: s.id,
    bundleId: s.bundleId,
    containerId: s.containerId,
    slabSeq: s.slabSeq,
    qbrSlabId: s.qbrSlabId,
    qbrRightRef: s.qbrRightRef,
    ...formatBirthstoneFields(bsMap.get(s.birthstoneId)),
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
    activeQuoteCode,
    status: s.status,
  };
}

function isPhysicalDenStage(whId: number, stage: number): boolean {
  return (whId === 1 && stage >= 5 && stage <= 8) || (whId === 2 && stage === 15);
}

function resolveSlotMetadata(
  first: DenMapSlabRow | undefined,
  firstOrder: DenOrderRow | undefined,
) {
  const stage = first?.movementStage ?? firstOrder?.stage ?? -2;
  const fallbackWhId = firstOrder ? Number(firstOrder.denCode.split(".")[0]) : 0;
  const whId = first?.whId ?? fallbackWhId;
  const stageDef = getStageDef(stage);
  const label = first ? stageDef.warehouseEvent : (firstOrder?.stageLabel ?? stageDef.warehouseEvent);
  return {
    whId,
    whLocationId: first?.whLocationId ?? null,
    whSlot: first?.whSlot ?? null,
    label,
    isVirtual: !isPhysicalDenStage(whId, stage),
  };
}

function buildDenMapSlot(
  denCode: string,
  group: DenMapSlabRow[],
  orders: DenOrderRow[],
  bsMap: Map<number, typeof birthstonesTable.$inferSelect>,
  quoteCodeById: Map<number, string>,
) {
  return {
    denCode,
    ...resolveSlotMetadata(group[0], orders[0]),
    slabCount: group.length,
    orderCount: orders.length,
    orders,
    slabs: group.map((s) => formatDenMapSlab(s, bsMap, quoteCodeById)),
  };
}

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
    const slabWhereClauses = [
      eq(slabsTable.organizationId, orgId),
      eq(slabsTable.status, 1),
      gte(slabsTable.movementStage, 8),
    ];
    if (parsed.data.warehouseId !== undefined) {
      slabWhereClauses.push(eq(slabsTable.whId, parsed.data.warehouseId));
    }

    const [
      filteredSlabs,
      slabWhCountRows,
      slabContainerCountRows,
      birthstones,
      invoices,
      containers,
      materialOrders,
      physicalContainers,
      materialCatalog,
      bundleCountRows,
      packingLists,
      packingListCountRows,
      facilities,
      procurementPlans,
    ] = await Promise.all([
      db
        .select({
          id: slabsTable.id,
          bundleId: slabsTable.bundleId,
          containerId: slabsTable.containerId,
          birthstoneId: slabsTable.birthstoneId,
          slabSeq: slabsTable.slabSeq,
          qbrSlabId: slabsTable.qbrSlabId,
          qbrRightRef: slabsTable.qbrRightRef,
          lengthIn: slabsTable.lengthIn,
          widthIn: slabsTable.widthIn,
          sqFt: slabsTable.sqFt,
          salesQuotePrice: slabsTable.salesQuotePrice,
          whId: slabsTable.whId,
          whLocationId: slabsTable.whLocationId,
          whSlot: slabsTable.whSlot,
          denCode: slabsTable.denCode,
          originalDenCode: slabsTable.originalDenCode,
          movementStage: slabsTable.movementStage,
          activeQuoteId: slabsTable.activeQuoteId,
          status: slabsTable.status,
        })
        .from(slabsTable)
        .where(and(...slabWhereClauses)),
      db
        .select({
          whId: slabsTable.whId,
          count: sql<number>`count(*)::int`,
        })
        .from(slabsTable)
        .where(
          and(
            eq(slabsTable.organizationId, orgId),
            eq(slabsTable.status, 1),
            gte(slabsTable.movementStage, 8),
          ),
        )
        .groupBy(slabsTable.whId),
      db
        .select({
          containerId: slabsTable.containerId,
          count: sql<number>`count(*)::int`,
        })
        .from(slabsTable)
        .where(and(eq(slabsTable.organizationId, orgId), eq(slabsTable.status, 1)))
        .groupBy(slabsTable.containerId),
      db.select().from(birthstonesTable).where(eq(birthstonesTable.organizationId, orgId)),
      db.select().from(supplierInvoicesTable).where(eq(supplierInvoicesTable.organizationId, orgId)),
      db.select().from(containersTable).where(and(eq(containersTable.organizationId, orgId), eq(containersTable.status, 1))),
      db.select().from(materialOrdersTable).where(and(eq(materialOrdersTable.organizationId, orgId), eq(materialOrdersTable.status, 1))),
      db.select().from(physicalContainersTable).where(and(eq(physicalContainersTable.organizationId, orgId), eq(physicalContainersTable.status, 1))),
      listMaterialCatalog(orgId),
      db
        .select({
          containerId: bundlesTable.containerId,
          count: sql<number>`count(*)::int`,
        })
        .from(bundlesTable)
        .where(and(eq(bundlesTable.organizationId, orgId), eq(bundlesTable.status, 1)))
        .groupBy(bundlesTable.containerId),
      db.select().from(supplierPackingListsTable).where(eq(supplierPackingListsTable.organizationId, orgId)),
      db
        .select({
          supplierPackingListId: supplierPackingListItemsTable.supplierPackingListId,
          count: sql<number>`count(*)::int`,
        })
        .from(supplierPackingListItemsTable)
        .where(eq(supplierPackingListItemsTable.organizationId, orgId))
        .groupBy(supplierPackingListItemsTable.supplierPackingListId),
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
    ]);

    const activeQuoteIds = [
      ...new Set(filteredSlabs.flatMap((s) => (s.activeQuoteId == null ? [] : [s.activeQuoteId]))),
    ];
    const planIds = procurementPlans.map((p) => p.id);
    const [quotes, procurementPlanLines] = await Promise.all([
      activeQuoteIds.length
        ? db
            .select({ id: salesQuotesTable.id, quoteCode: salesQuotesTable.quoteCode })
            .from(salesQuotesTable)
            .where(
              and(
                eq(salesQuotesTable.organizationId, orgId),
                inArray(salesQuotesTable.id, activeQuoteIds),
              ),
            )
        : Promise.resolve([]),
      planIds.length
        ? db
            .select()
            .from(procurementPlanLinesTable)
            .where(
              and(
                eq(procurementPlanLinesTable.organizationId, orgId),
                inArray(procurementPlanLinesTable.planId, planIds),
              ),
            )
        : Promise.resolve([]),
    ]);

    const facilityByWhId = new Map(facilities.map((f) => [f.whId, f]));
    const bsMap = new Map(birthstones.map((b) => [b.id, b]));
    const quoteCodeById = new Map(quotes.map((q) => [q.id, q.quoteCode]));
    const canonical: CanonicalDenLookups = {
      materialOrderByLegacyId: new Map(
        materialOrders
          .filter((row) => row.legacyContainerRowId != null)
          .map((row) => [row.legacyContainerRowId!, row]),
      ),
      physicalContainerById: new Map(physicalContainers.map((row) => [row.id, row])),
      physicalContainersByOrderRowId: groupByKey(
        physicalContainers.filter((row) => row.orderRowId != null),
        (row) => row.orderRowId!,
      ),
      catalogByCode: new Map(materialCatalog.map((row) => [row.materialOrderCode, row])),
    };
    const packingListByInvoiceId = new Map(
      packingLists.map((pl) => [pl.supplierInvoiceId, pl]),
    );
    const mappedSlabCountByPackingListId = new Map<number, number>(
      packingListCountRows.map((row) => [row.supplierPackingListId, Number(row.count ?? 0)]),
    );
    const bundleCountByContainer = new Map<number, number>(
      bundleCountRows.map((row) => [row.containerId, Number(row.count ?? 0)]),
    );
    const slabCountByContainer = new Map<number, number>(
      slabContainerCountRows.map((row) => [row.containerId, Number(row.count ?? 0)]),
    );
    const linesByPlanId = groupByKey(procurementPlanLines, (l) => l.planId);

    const orderRows: DenOrderRow[] = [
      ...buildInvoiceOrderRows({
        invoices,
        containers,
        bsMap,
        canonical,
        bundleCountByContainer,
        slabCountByContainer,
        packingListByInvoiceId,
        mappedSlabCountByPackingListId,
      }),
      ...buildLegacyContainerOrderRows({
        containers,
        bsMap,
        canonical,
        bundleCountByContainer,
        slabCountByContainer,
      }),
      ...buildProcurementPlanOrderRows({
        procurementPlans,
        linesByPlanId,
        bsMap,
      }),
    ];

    const orderRollups = buildInventoryRollups({
      orders: orderRows.map((order) => ({ id: order.id, denCode: order.denCode, status: 1 })),
      slabs: [],
    });
    const slabCountByWhId = new Map<number, number>(
      slabWhCountRows.map((row) => [row.whId, Number(row.count ?? 0)]),
    );
    const warehouses = orderRollups.byWarehouse.map(({ whId, physicalOrderCount }) => {
      const fac = facilityByWhId.get(whId);
      return {
        whId,
        name: fac ? `${fac.name} (${fac.code})` : (WAREHOUSE_NAMES[whId] ?? `Warehouse ${whId}`),
        slabCount: slabCountByWhId.get(whId) ?? 0,
        orderCount: physicalOrderCount,
      };
    });

    // Supplier orders stay grouped through the HOU unpack hold at stage 7.
    // Loose slabs enter the warehouse map only after stage 8 assigns a HOU den.
    const slotGroups = groupByKey(filteredSlabs, (s) => s.denCode);

    const filteredOrderRows =
      parsed.data.warehouseId !== undefined
        ? orderRows.filter((order) => Number(order.denCode.split(".")[0]) === parsed.data.warehouseId)
        : orderRows;
    const filteredOrdersByDen = groupByKey(filteredOrderRows, (o) => o.denCode);

    const slotCodes = new Set([...slotGroups.keys(), ...filteredOrdersByDen.keys()]);
    const slots = Array.from(slotCodes)
      .map((denCode) =>
        buildDenMapSlot(
          denCode,
          slotGroups.get(denCode) ?? [],
          filteredOrdersByDen.get(denCode) ?? [],
          bsMap,
          quoteCodeById,
        ),
      )
      .sort((a, b) => a.whId - b.whId || a.denCode.localeCompare(b.denCode));

    res.json({ warehouses, slots });
  } catch (err) {
    next(err);
  }
});

export default router;
