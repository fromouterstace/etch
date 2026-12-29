import { Router, type IRouter } from "express";
import { and, desc, eq, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import {
  db,
  birthstonesTable,
  containersTable,
  materialOrdersTable,
  physicalContainersTable,
  bundlesTable,
  slabsTable,
  movementMemosTable,
  salesQuotesTable,
  supplierInvoicesTable,
  supplierPackingListsTable,
  supplierPackingListItemsTable,
  ordersTable,
  procurementPlansTable,
  suppliersTable,
  getCurrentRlsOrganizationId,
} from "@workspace/db";
import {
  ListContainersQueryParams,
  CreateContainerBody,
  AdvanceContainerStageParams,
  AdvanceContainerStageBody,
  ListBundlesQueryParams,
  CreateBundleBody,
  AdvanceBundleStageParams,
  AdvanceBundleStageBody,
  ListSlabsQueryParams,
  GetSlabParams,
  AdvanceSlabStageParams,
  AdvanceSlabStageBody,
  RollbackSlabStageParams,
  RollbackSlabStageBody,
  ListMovementMemosQueryParams,
} from "@workspace/api-zod";
import {
  buildMaterialCode,
  buildMaterialOrderCode,
  buildMaterialOrderId,
  buildBundleQbr,
  buildSlabQbr,
  getStageDef,
  resolveDenForStage,
} from "../lib/nqt-standards";
import { mapMemoRow } from "./dashboard";
import { loadOrderCostBasisForInvoice } from "./finance-costing";
import { getFacilityZoneCounts } from "../lib/facilities";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import {
  getPhysicalContainerNumber,
  getPhysicalOrderKey,
  loadTenantInventoryRollups,
} from "../lib/inventory-rollups";
import { nextOrderOrdinalForYear } from "../lib/procurement";
import {
  ensureMaterialCatalogEntry,
  loadSlabMaterialDetails,
  listMaterialCatalog,
  listMaterialCatalogByOrderRowIds,
  type MaterialCatalogEntry,
} from "../lib/material-catalog";

const router: IRouter = Router();

router.get("/inventory/rollups", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const supplierCode =
      typeof req.query.supplierCode === "string" ? req.query.supplierCode.trim() : undefined;
    res.json(await loadTenantInventoryRollups(orgId, supplierCode || undefined));
  } catch (err) {
    next(err);
  }
});

async function recordMemo(input: {
  entityType: "container" | "bundle" | "slab";
  entityId: number;
  entityRef: string;
  fromDen: string;
  toDen: string;
  fromStage: number;
  toStage: number;
  eventLabel: string;
  performedBy: string;
  managerApprovedBy?: string | null;
  isRollback?: boolean;
  notes?: string | null;
}) {
  const organizationId = getCurrentRlsOrganizationId();
  if (organizationId == null) {
    throw new Error("Movement memos require an active tenant RLS context.");
  }
  const [versionRow] = await db
    .select({
      maxVersion: sql<number>`coalesce(max(${movementMemosTable.version}), 0)::int`,
    })
    .from(movementMemosTable)
    .where(
      and(
        eq(movementMemosTable.organizationId, organizationId),
        eq(movementMemosTable.entityType, input.entityType),
        eq(movementMemosTable.entityId, input.entityId),
      ),
    );
  const version = (versionRow?.maxVersion ?? 0) + 1;
  const [row] = await db
    .insert(movementMemosTable)
    .values({
      organizationId,
      entityType: input.entityType,
      entityId: input.entityId,
      entityRef: input.entityRef,
      version,
      fromDen: input.fromDen,
      toDen: input.toDen,
      fromStage: input.fromStage,
      toStage: input.toStage,
      eventLabel: input.eventLabel,
      performedBy: input.performedBy,
      managerApprovedBy: input.managerApprovedBy ?? null,
      isRollback: input.isRollback ?? false,
      qaConfirmed: true,
      notes: input.notes ?? null,
    })
    .returning();
  return row!;
}

async function loadSlabLookupEntities(
  s: typeof slabsTable.$inferSelect,
  bsMap?: Map<number, typeof birthstonesTable.$inferSelect>,
  quoteMap?: Map<number, typeof salesQuotesTable.$inferSelect>,
  bundleMap?: Map<number, typeof bundlesTable.$inferSelect>,
) {
  let bs = s.materialOrderRowId == null ? bsMap?.get(s.birthstoneId) : undefined;
  if (s.materialOrderRowId == null && !bs) {
    const [found] = await db.select().from(birthstonesTable).where(eq(birthstonesTable.id, s.birthstoneId));
    bs = found;
  }
  let q = s.activeQuoteId ? quoteMap?.get(s.activeQuoteId) : undefined;
  if (s.activeQuoteId && !q) {
    const [foundQ] = await db.select().from(salesQuotesTable).where(eq(salesQuotesTable.id, s.activeQuoteId));
    q = foundQ;
  }
  let bundle = bundleMap?.get(s.bundleId);
  if (!bundle) {
    const [foundBundle] = await db.select().from(bundlesTable).where(eq(bundlesTable.id, s.bundleId));
    bundle = foundBundle;
  }
  return { bs, q, bundle };
}

function buildSlabDimensions(s: typeof slabsTable.$inferSelect) {
  return {
    lengthIn: s.lengthIn,
    widthIn: s.widthIn,
    sqFt: s.sqFt,
    slabNo: s.slabNo ?? null,
    slabWidth: s.slabWidth ?? null,
    slabHeight: s.slabHeight ?? null,
    slabCm: s.slabCm ?? null,
    slabSqft: s.slabSqft ?? null,
    slabSqm: s.slabSqm ?? null,
    slabQuantity: s.slabQuantity ?? null,
  };
}

function buildSlabPricingAndWeight(
  s: typeof slabsTable.$inferSelect,
  bs: typeof birthstonesTable.$inferSelect | undefined,
  bundle: typeof bundlesTable.$inferSelect | undefined,
  materialDefaultPrice?: number | null,
) {
  const defaultCost = calculateSlabCost(
    s.slabSqft ?? s.sqFt,
    materialDefaultPrice ?? bs?.defaultPricePerSqFt ?? null,
  );
  return {
    bundleCode: bundle?.supplierBundleCode ?? null,
    slabNetKg: s.slabNetKg ?? null,
    slabGrossKg: s.slabGrossKg ?? null,
    blockCode: bundle?.supplierBlockCode ?? null,
    slabCostBasis: s.slabCostBasis ?? defaultCost,
    slabSetRetailPrice: s.slabSetRetailPrice ?? s.salesQuotePrice ?? null,
    salesQuotePrice: s.salesQuotePrice ?? null,
  };
}

function calculateSlabCost(area: number, defaultPrice: number | null) {
  if (defaultPrice == null) return null;
  return Math.round(defaultPrice * area * 100) / 100;
}

function buildSlabBirthstoneLabels(bs: typeof birthstonesTable.$inferSelect | undefined) {
  return {
    birthstoneCode: bs?.birthstoneCode ?? "",
    speciesName: bs?.stoneSpeciesName ?? "",
    stoneClassName: bs?.stoneClassName ?? "",
    finishName: bs?.stoneFinishName ?? "",
    supplierName: bs?.supplierName ?? "",
  };
}

function buildSlabMaterialIdentifiers(
  s: typeof slabsTable.$inferSelect,
  material: MaterialCatalogEntry | undefined,
) {
  return {
    materialOrderRowId: s.materialOrderRowId ?? null,
    materialOrderCode: material?.materialOrderCode ?? null,
    materialCode: material?.materialCode ?? null,
    materialName: material?.materialName ?? null,
    materialDescription: material?.materialDescription ?? null,
    stoneSupplierId: material?.stoneSupplierId ?? null,
  };
}

function buildSlabMaterialLabels(
  bs: typeof birthstonesTable.$inferSelect | undefined,
  material: MaterialCatalogEntry | undefined,
) {
  const labels = buildSlabBirthstoneLabels(bs);
  return {
    birthstoneCode: material?.materialOrderCode ?? labels.birthstoneCode,
    speciesName: material?.stoneSpeciesName ?? labels.speciesName,
    stoneClassName: material?.stoneClassName ?? labels.stoneClassName,
    finishName: material?.stoneFinishName ?? labels.finishName,
    supplierName: material?.supplierName ?? labels.supplierName,
  };
}

function buildSlabLocationFields(
  slab: typeof slabsTable.$inferSelect,
  quote: typeof salesQuotesTable.$inferSelect | undefined,
) {
  return {
    whId: slab.whId,
    whLocationId: slab.whLocationId ?? null,
    whSlot: slab.whSlot ?? null,
    denCode: slab.denCode,
    originalDenCode: slab.originalDenCode ?? null,
    movementStage: slab.movementStage,
    stageLabel: getStageDef(slab.movementStage).warehouseEvent,
    activeQuoteId: slab.activeQuoteId ?? null,
    activeQuoteCode: quote?.quoteCode ?? null,
    status: slab.status,
  };
}

async function formatSlab(
  s: typeof slabsTable.$inferSelect,
  bsMap?: Map<number, typeof birthstonesTable.$inferSelect>,
  quoteMap?: Map<number, typeof salesQuotesTable.$inferSelect>,
  bundleMap?: Map<number, typeof bundlesTable.$inferSelect>,
  materialMap?: Map<number, MaterialCatalogEntry>,
) {
  const { bs, q, bundle } = await loadSlabLookupEntities(s, bsMap, quoteMap, bundleMap);
  const material = s.materialOrderRowId == null
    ? undefined
    : materialMap?.get(s.materialOrderRowId);
  return {
    id: s.id,
    bundleId: s.bundleId,
    containerId: s.containerId,
    physicalContainerRowId: s.physicalContainerRowId ?? null,
    slabSeq: s.slabSeq,
    qbrSlabId: s.qbrSlabId,
    qbrRightRef: s.qbrRightRef,
    ...buildSlabMaterialIdentifiers(s, material),
    ...buildSlabMaterialLabels(bs, material),
    ...buildSlabDimensions(s),
    ...buildSlabPricingAndWeight(s, bs, bundle, material?.defaultPricePerSqFt),
    ...buildSlabLocationFields(s, q),
  };
}

function formatContainerResponse(
  container: typeof containersTable.$inferSelect,
  birthstone: typeof birthstonesTable.$inferSelect | undefined,
  materialOrder: typeof materialOrdersTable.$inferSelect | undefined,
  physicalContainer: typeof physicalContainersTable.$inferSelect | undefined,
  bundleCount: number,
  slabCount: number,
) {
  return {
    id: container.id,
    orderId: container.orderId ?? null,
    physicalOrderKey: getPhysicalOrderKey(container),
    physicalContainerNumber: physicalContainer?.containerId
      ?? getPhysicalContainerNumber(container.containerNumber),
    containerId: physicalContainer?.containerId ?? null,
    containerNumber: container.containerNumber,
    vendorInvoiceNumber: container.vendorInvoiceNumber,
    birthstoneId: container.birthstoneId,
    birthstoneCode: birthstone?.birthstoneCode ?? "",
    qbrContainerId: container.qbrContainerId,
    materialOrderRowId: materialOrder?.id ?? null,
    materialOrderId: materialOrder?.materialOrderId ?? null,
    materialOrderCode: materialOrder?.materialOrderCode ?? null,
    whId: container.whId,
    denCode: container.denCode,
    movementStage: container.movementStage,
    stageLabel: getStageDef(container.movementStage).warehouseEvent,
    status: container.status,
    bundleCount,
    slabCount,
    etaDate: container.etaDate ?? null,
    createdAt: container.createdAt.toISOString(),
  };
}

function formatPackingListAssignment(item: typeof supplierPackingListItemsTable.$inferSelect) {
  return {
    rowNumber: item.rowNumber,
    supplierSlabNumber: item.supplierSlabNumber ?? null,
    materialOrderCode: item.materialOrderCode,
    supplierBundleCode: item.supplierBundleCode,
    supplierBlockCode: item.supplierBlockCode ?? null,
    productDescription: item.productDescription,
    slabWidth: item.slabWidth ?? null,
    slabHeight: item.slabHeight ?? null,
    slabCm: item.slabCm ?? null,
    slabSqft: item.slabSqft ?? null,
    slabSqm: item.slabSqm ?? null,
    slabQuantity: item.slabQuantity ?? null,
    slabNetKg: item.slabNetKg ?? null,
    slabGrossKg: item.slabGrossKg ?? null,
    bundleId: item.bundleId,
    bundleQbrId: item.bundleQbrId,
    slabId: item.slabId,
    slabQbrId: item.slabQbrId,
  };
}

function formatBundleTotals(input: { totalSqFt?: number; totalNetKg?: number | null; totalGrossKg?: number | null }) {
  return {
    totalSqFt: input.totalSqFt ?? 0,
    totalNetKg: input.totalNetKg ?? null,
    totalGrossKg: input.totalGrossKg ?? null,
  };
}

function formatBundleResponse(input: {
  bundle: typeof bundlesTable.$inferSelect;
  birthstone?: typeof birthstonesTable.$inferSelect;
  materialOrder?: typeof materialOrdersTable.$inferSelect;
  physicalContainer?: typeof physicalContainersTable.$inferSelect;
  assignments: Array<ReturnType<typeof formatPackingListAssignment>>;
  slabCount: number;
  totalSqFt?: number;
  totalNetKg?: number | null;
  totalGrossKg?: number | null;
}) {
  const { bundle, birthstone, materialOrder, physicalContainer } = input;
  return {
    id: bundle.id,
    containerId: bundle.containerId,
    materialOrderRowId: bundle.materialOrderRowId ?? null,
    materialOrderId: materialOrder?.materialOrderId ?? null,
    materialOrderCode: materialOrder?.materialOrderCode ?? null,
    physicalContainerRowId: bundle.physicalContainerRowId ?? null,
    physicalContainerId: physicalContainer?.containerId ?? null,
    bundleSeq: bundle.bundleSeq,
    qbrBundleId: bundle.qbrBundleId,
    qbrLeftRef: bundle.qbrLeftRef,
    birthstoneCode: birthstone?.birthstoneCode ?? "",
    supplierBundleCode: bundle.supplierBundleCode ?? null,
    supplierBlockCode: bundle.supplierBlockCode ?? null,
    packingListAssignments: input.assignments,
    whId: bundle.whId,
    denCode: bundle.denCode,
    movementStage: bundle.movementStage,
    stageLabel: getStageDef(bundle.movementStage).warehouseEvent,
    status: bundle.status,
    slabCount: input.slabCount,
    ...formatBundleTotals(input),
  };
}

async function resolveSlabMaterialContext(
  organizationId: number,
  slab: typeof slabsTable.$inferSelect,
): Promise<{ materialMap: Map<number, MaterialCatalogEntry>; defaultPricePerSqFt?: number }> {
  const details = (await loadSlabMaterialDetails(organizationId, [slab])).get(slab.id);
  const materialMap = new Map<number, MaterialCatalogEntry>();
  if (slab.materialOrderRowId != null && details && "materialOrderCode" in details) {
    materialMap.set(slab.materialOrderRowId, details);
  }
  return { materialMap, defaultPricePerSqFt: details?.defaultPricePerSqFt ?? undefined };
}

async function listCanonicalMaterialOrders(organizationId: number) {
  const [rows, catalogRows] = await Promise.all([
    db
      .select({
      rowId: materialOrdersTable.id,
      orderId: ordersTable.orderCode,
      physicalContainerRowId: materialOrdersTable.physicalContainerRowId,
      containerId: physicalContainersTable.containerId,
      materialOrderId: materialOrdersTable.materialOrderId,
      materialOrderCode: materialOrdersTable.materialOrderCode,
      bundleCount: materialOrdersTable.bundleCount,
      slabCount: materialOrdersTable.slabCount,
      status: materialOrdersTable.status,
      createdAt: materialOrdersTable.createdAt,
    })
    .from(materialOrdersTable)
    .leftJoin(
      ordersTable,
      and(
        eq(ordersTable.id, materialOrdersTable.orderRowId),
        eq(ordersTable.organizationId, materialOrdersTable.organizationId),
      ),
    )
    .leftJoin(
      physicalContainersTable,
      and(
        eq(physicalContainersTable.id, materialOrdersTable.physicalContainerRowId),
        eq(physicalContainersTable.organizationId, materialOrdersTable.organizationId),
      ),
    )
    .where(and(
      eq(materialOrdersTable.organizationId, organizationId),
      eq(materialOrdersTable.status, 1),
    ))
      .orderBy(desc(materialOrdersTable.createdAt)),
    listMaterialCatalog(organizationId),
  ]);
  const catalogByCode = new Map(catalogRows.map((row) => [row.materialOrderCode, row]));
  return rows.map((row) => {
    const material = catalogByCode.get(row.materialOrderCode);
    if (!material) {
      throw new Error(`Missing TCF catalog row for material_order_code ${row.materialOrderCode}.`);
    }
    return {
      ...row,
      stoneSupplierId: material.stoneSupplierId,
      supplierName: material.supplierName,
      materialCode: material.materialCode,
      materialName: material.materialName,
      materialDescription: material.materialDescription,
      stoneClassId: material.stoneClassId,
      stoneClassName: material.stoneClassName,
      stoneSpeciesId: material.stoneSpeciesId,
      stoneSpeciesName: material.stoneSpeciesName,
      stoneFinishId: material.stoneFinishId,
      stoneFinishName: material.stoneFinishName,
      defaultPricePerSqFt: material.defaultPricePerSqFt,
    };
  });
}

async function listCanonicalPhysicalContainers(organizationId: number) {
  const [containers, materialOrders] = await Promise.all([
    db
      .select({
        rowId: physicalContainersTable.id,
        orderId: ordersTable.orderCode,
        containerId: physicalContainersTable.containerId,
        vendorInvoiceNumber: physicalContainersTable.vendorInvoiceNumber,
        etaDate: physicalContainersTable.etaDate,
        denCode: physicalContainersTable.denCode,
        movementStage: physicalContainersTable.movementStage,
        status: physicalContainersTable.status,
        createdAt: physicalContainersTable.createdAt,
      })
      .from(physicalContainersTable)
      .leftJoin(
        ordersTable,
        and(
          eq(ordersTable.id, physicalContainersTable.orderRowId),
          eq(ordersTable.organizationId, physicalContainersTable.organizationId),
        ),
      )
      .where(eq(physicalContainersTable.organizationId, organizationId))
      .orderBy(desc(physicalContainersTable.createdAt)),
    listCanonicalMaterialOrders(organizationId),
  ]);
  const materialOrdersByContainer = new Map<number, typeof materialOrders>();
  for (const materialOrder of materialOrders) {
    if (materialOrder.physicalContainerRowId == null) continue;
    const grouped = materialOrdersByContainer.get(materialOrder.physicalContainerRowId) ?? [];
    grouped.push(materialOrder);
    materialOrdersByContainer.set(materialOrder.physicalContainerRowId, grouped);
  }
  return containers.map((container) => {
    const materialOrders = (materialOrdersByContainer.get(container.rowId) ?? []).map(
      ({ physicalContainerRowId: _rowId, ...materialOrder }) => materialOrder,
    );
    return {
      ...container,
      stageLabel: getStageDef(container.movementStage).warehouseEvent,
      whId: Number(container.denCode.split(".")[0]) || 0,
      bundleCount: materialOrders.reduce((total, row) => total + row.bundleCount, 0),
      slabCount: materialOrders.reduce((total, row) => total + row.slabCount, 0),
      materialOrders,
    };
  });
}

router.get("/material-orders", async (req, res, next) => {
  try {
    res.json(await listCanonicalMaterialOrders(getTenantOrgId(req)));
  } catch (err) {
    next(err);
  }
});

router.get("/physical-containers", async (req, res, next) => {
  try {
    res.json(await listCanonicalPhysicalContainers(getTenantOrgId(req)));
  } catch (err) {
    next(err);
  }
});

type CanonicalPhysicalAdvanceContext = {
  physicalContainer: typeof physicalContainersTable.$inferSelect;
  materialOrders: typeof materialOrdersTable.$inferSelect[];
  legacyMaterials: typeof containersTable.$inferSelect[];
};

async function loadPhysicalAdvanceContext(
  organizationId: number,
  physicalContainerRowId: number,
): Promise<
  | { status: 404 | 409; error: string }
  | { status: 200; context: CanonicalPhysicalAdvanceContext }
> {
  const [physicalContainer] = await db
    .select()
    .from(physicalContainersTable)
    .where(and(
      eq(physicalContainersTable.organizationId, organizationId),
      eq(physicalContainersTable.id, physicalContainerRowId),
      eq(physicalContainersTable.status, 1),
    ));
  if (!physicalContainer) return { status: 404, error: "Physical container not found." };

  const materialOrders = await db
    .select()
    .from(materialOrdersTable)
    .where(and(
      eq(materialOrdersTable.organizationId, organizationId),
      eq(materialOrdersTable.physicalContainerRowId, physicalContainer.id),
      eq(materialOrdersTable.status, 1),
    ));
  const legacyIds = materialOrders.flatMap((row) =>
    row.legacyContainerRowId == null ? [] : [row.legacyContainerRowId]);
  if (materialOrders.length === 0 || legacyIds.length !== materialOrders.length) {
    return { status: 409, error: "Physical container is missing linked material-order compatibility rows." };
  }

  const legacyMaterials = await db
    .select()
    .from(containersTable)
    .where(and(
      eq(containersTable.organizationId, organizationId),
      inArray(containersTable.id, legacyIds),
      eq(containersTable.status, 1),
    ));
  if (legacyMaterials.length !== materialOrders.length
    || legacyMaterials.some((row) => row.movementStage !== physicalContainer.movementStage)
  ) {
    return { status: 409, error: "Physical container and child material-order stages are out of sync." };
  }
  return { status: 200, context: { physicalContainer, materialOrders, legacyMaterials } };
}

async function validatePhysicalAdvanceContext(
  context: CanonicalPhysicalAdvanceContext,
  data: ReturnType<typeof AdvanceContainerStageBody.parse>,
) {
  for (const material of context.legacyMaterials) {
    const precheckError = await validateContainerAdvancePreconditions(material, data);
    if (precheckError) return { status: precheckError.status as 400 | 409, error: precheckError.error };
  }
  return null;
}

async function advanceSupplierPhysicalContainer(input: {
  organizationId: number;
  context: CanonicalPhysicalAdvanceContext;
  data: ReturnType<typeof AdvanceContainerStageBody.parse>;
}) {
  const supplierInvoiceIds = [...new Set(
    input.context.legacyMaterials.flatMap((row) =>
      row.supplierInvoiceId == null ? [] : [row.supplierInvoiceId]),
  )];
  if (supplierInvoiceIds.length === 0) return null;
  if (supplierInvoiceIds.length !== 1
    || input.context.legacyMaterials.some((row) => row.supplierInvoiceId == null)
  ) {
    return {
      status: 409,
      error: "A physical container cannot mix supplier invoices and manually entered material orders.",
    };
  }

  const [invoice] = await db
    .select()
    .from(supplierInvoicesTable)
    .where(and(
      eq(supplierInvoicesTable.organizationId, input.organizationId),
      eq(supplierInvoicesTable.id, supplierInvoiceIds[0]!),
    ));
  if (!invoice) return { status: 409, error: "The parent supplier invoice is missing." };
  if (invoice.orderId == null) {
    return { status: 409, error: "The supplier invoice has no canonical purchase-order link." };
  }
  const orderContainers = await db
    .select({ id: physicalContainersTable.id })
    .from(physicalContainersTable)
    .where(and(
      eq(physicalContainersTable.organizationId, input.organizationId),
      eq(physicalContainersTable.orderRowId, invoice.orderId),
      eq(physicalContainersTable.status, 1),
    ));
  if (orderContainers.length !== 1 || orderContainers[0]!.id !== input.context.physicalContainer.id) {
    return {
      status: 409,
      error: "This supplier invoice spans multiple physical containers; advance it through its reconciliation workflow.",
    };
  }
  const outcome = await advanceSupplierOrderContainer({
    orgId: input.organizationId,
    container: input.context.legacyMaterials[0]!,
    data: input.data,
  });
  return "error" in outcome ? { status: outcome.status, error: outcome.error } : null;
}

async function advanceManualPhysicalContainer(input: {
  organizationId: number;
  context: CanonicalPhysicalAdvanceContext;
  data: ReturnType<typeof AdvanceContainerStageBody.parse>;
}) {
  const { physicalContainer, materialOrders, legacyMaterials } = input.context;
  const nextStage = physicalContainer.movementStage + 1;
  const nextDef = getStageDef(nextStage);
  const den = resolveDenForStage(nextStage, {
    whLocationId: input.data.whLocationId,
    whSlot: input.data.whSlot,
    bundleRef: physicalContainer.containerId,
  });
  const catalog = await listMaterialCatalogByOrderRowIds(
    input.organizationId,
    materialOrders.map((row) => row.id),
  );
  for (const material of legacyMaterials) {
    const canonicalMaterialOrder = materialOrders.find((row) =>
      row.legacyContainerRowId === material.id);
    if (!canonicalMaterialOrder) throw new Error("A linked material order could not be resolved.");
    await db
      .update(containersTable)
      .set({ movementStage: nextStage, whId: den.whId, denCode: den.denCode })
      .where(and(
        eq(containersTable.organizationId, input.organizationId),
        eq(containersTable.id, material.id),
      ));
    await advanceNestedBundlesAndSlabsForMaterial({
      materialId: material.id,
      nextStage,
      onlyMatchingStage: physicalContainer.movementStage,
      whLocationId: input.data.whLocationId,
      whSlot: input.data.whSlot,
      supplierBundleCode: input.data.supplierBundleCode,
      supplierBlockCode: input.data.supplierBlockCode,
      salesQuotePrice: input.data.salesQuotePrice,
      defaultPricePerSqFt: catalog.get(canonicalMaterialOrder.id)?.defaultPricePerSqFt ?? undefined,
    });
    await recordMemo({
      entityType: "container",
      entityId: material.id,
      entityRef: physicalContainer.containerId,
      fromDen: material.denCode,
      toDen: den.denCode,
      fromStage: material.movementStage,
      toStage: nextStage,
      eventLabel: nextDef.warehouseEvent,
      performedBy: input.data.performedBy,
      notes: input.data.notes ?? null,
    });
  }
  await db
    .update(physicalContainersTable)
    .set({ movementStage: nextStage, denCode: den.denCode })
    .where(and(
      eq(physicalContainersTable.organizationId, input.organizationId),
      eq(physicalContainersTable.id, physicalContainer.id),
    ));
}

async function advanceCanonicalPhysicalContainer(input: {
  organizationId: number;
  physicalContainerRowId: number;
  data: ReturnType<typeof AdvanceContainerStageBody.parse>;
}) {
  const loaded = await loadPhysicalAdvanceContext(input.organizationId, input.physicalContainerRowId);
  if ("error" in loaded) return loaded;
  const precheckError = await validatePhysicalAdvanceContext(loaded.context, input.data);
  if (precheckError) return precheckError;
  const supplierError = await advanceSupplierPhysicalContainer({
    organizationId: input.organizationId,
    context: loaded.context,
    data: input.data,
  });
  if (supplierError) return supplierError;
  if (loaded.context.legacyMaterials.every((row) => row.supplierInvoiceId == null)) {
    await advanceManualPhysicalContainer({
      organizationId: input.organizationId,
      context: loaded.context,
      data: input.data,
    });
  }

  const updated = (await listCanonicalPhysicalContainers(input.organizationId))
    .find((row) => row.rowId === loaded.context.physicalContainer.id);
  if (!updated) throw new Error("Updated physical container could not be reloaded.");
  return { status: 200 as const, payload: updated };
}

router.post("/physical-containers/:id/advance", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const data = AdvanceContainerStageBody.safeParse(req.body);
    if (!Number.isInteger(id) || id <= 0 || !data.success) {
      res.status(400).json({ error: "Invalid physical-container advance payload." });
      return;
    }
    const result = await advanceCanonicalPhysicalContainer({
      organizationId: getTenantOrgId(req),
      physicalContainerRowId: id,
      data: data.data,
    });
    if ("error" in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.payload);
  } catch (err) {
    next(err);
  }
});

// --- CONTAINERS ---

router.get("/containers", async (req, res, next) => {
  try {
    const parsed = ListContainersQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const orgId = getTenantOrgId(req);
    const [containers, bundleCountRows, slabCountRows, materialOrders, physicalContainers] = await Promise.all([
      parsed.data.includeDeleted
        ? db.select().from(containersTable)
            .where(eq(containersTable.organizationId, orgId))
            .orderBy(desc(containersTable.createdAt))
        : db
            .select()
            .from(containersTable)
            .where(and(
              eq(containersTable.organizationId, orgId),
              eq(containersTable.status, 1),
            ))
            .orderBy(desc(containersTable.createdAt)),
      db
        .select({
          containerId: bundlesTable.containerId,
          count: sql<number>`count(*)::int`,
        })
        .from(bundlesTable)
        .where(and(
          eq(bundlesTable.organizationId, orgId),
          eq(bundlesTable.status, 1),
        ))
        .groupBy(bundlesTable.containerId),
      db
        .select({
          containerId: slabsTable.containerId,
          count: sql<number>`count(*)::int`,
        })
        .from(slabsTable)
        .where(and(
          eq(slabsTable.organizationId, orgId),
          eq(slabsTable.status, 1),
        ))
        .groupBy(slabsTable.containerId),
      db.select().from(materialOrdersTable).where(eq(materialOrdersTable.organizationId, orgId)),
      db.select().from(physicalContainersTable).where(eq(physicalContainersTable.organizationId, orgId)),
    ]);

    const birthstoneIds = [...new Set(containers.map((container) => container.birthstoneId))];
    const birthstones = birthstoneIds.length
      ? await db
          .select()
          .from(birthstonesTable)
          .where(and(
            eq(birthstonesTable.organizationId, orgId),
            inArray(birthstonesTable.id, birthstoneIds),
          ))
      : [];

    const bsMap = new Map(birthstones.map((b) => [b.id, b]));
    const materialOrderByLegacyRow = new Map(
      materialOrders
        .filter((row) => row.legacyContainerRowId != null)
        .map((row) => [row.legacyContainerRowId!, row]),
    );
    const physicalContainerById = new Map(physicalContainers.map((row) => [row.id, row]));
    const bundleCounts = new Map<number, number>(
      bundleCountRows.map((row) => [row.containerId, Number(row.count ?? 0)]),
    );
    const slabCounts = new Map<number, number>(
      slabCountRows.map((row) => [row.containerId, Number(row.count ?? 0)]),
    );

    res.json(containers.map((container) => {
      const materialOrder = materialOrderByLegacyRow.get(container.id);
      const physicalContainer = materialOrder?.physicalContainerRowId != null
        ? physicalContainerById.get(materialOrder.physicalContainerRowId)
        : undefined;
      return formatContainerResponse(
        container,
        bsMap.get(container.birthstoneId),
        materialOrder,
        physicalContainer,
        bundleCounts.get(container.id) ?? 0,
        slabCounts.get(container.id) ?? 0,
      );
    }));
  } catch (err) {
    next(err);
  }
});

async function findOrCreateParentOrderForContainer(input: {
  orgId: number;
  containerNumber: string;
  bundleCount: number;
  etaDate?: string | null;
  bs: typeof birthstonesTable.$inferSelect;
}): Promise<{ ok: true; order: typeof ordersTable.$inferSelect } | { ok: false; error: string }> {
  const [existingOrder] = await db
    .select()
    .from(ordersTable)
    .where(and(eq(ordersTable.organizationId, input.orgId), eq(ordersTable.containerNumber, input.containerNumber)))
    .limit(1);
  if (existingOrder && existingOrder.supplierCode !== input.bs.supplierId) {
    return { ok: false, error: "This physical order is already linked to another supplier." };
  }
  if (existingOrder) return { ok: true, order: existingOrder };

  const [supplier, existingOrders, plans] = await Promise.all([
    db
      .select({ id: suppliersTable.id })
      .from(suppliersTable)
      .where(and(eq(suppliersTable.organizationId, input.orgId), eq(suppliersTable.supplierCode, input.bs.supplierId)))
      .limit(1),
    db
      .select({ orderCode: ordersTable.orderCode })
      .from(ordersTable)
      .where(and(eq(ordersTable.organizationId, input.orgId), eq(ordersTable.supplierCode, input.bs.supplierId))),
    db
      .select({ orderOrdinal: procurementPlansTable.orderOrdinal })
      .from(procurementPlansTable)
      .where(and(eq(procurementPlansTable.organizationId, input.orgId), eq(procurementPlansTable.supplierCode, input.bs.supplierId))),
  ]);
  const orderOrdinal = nextOrderOrdinalForYear([
    ...existingOrders.map((row) => row.orderCode),
    ...plans.map((row) => row.orderOrdinal),
  ]);
  const [createdOrder] = await db
    .insert(ordersTable)
    .values({
      organizationId: input.orgId,
      orderCode: `${orderOrdinal}.${input.bundleCount}.${input.bs.supplierId}`,
      supplierId: supplier[0]?.id ?? null,
      supplierCode: input.bs.supplierId,
      supplierName: input.bs.supplierName,
      containerNumber: input.containerNumber,
      denCode: "0.0.0",
      movementStage: -2,
      etaDate: input.etaDate ?? null,
      status: 1,
    })
    .returning();
  return { ok: true, order: createdOrder! };
}

async function seedNestedBundlesAndSlabsAtDen000(input: {
  orgId: number;
  parentOrderId: number;
  materialOrderRowId: number;
  physicalContainerRowId: number;
  physicalContainerId: string;
  container: typeof containersTable.$inferSelect;
  bs: typeof birthstonesTable.$inferSelect;
  bundleCount: number;
  slabsPerBundle: number;
}): Promise<void> {
  for (let bSeq = 1; bSeq <= input.bundleCount; bSeq++) {
    const bQbr = buildBundleQbr(input.physicalContainerId, input.container.qbrContainerId, bSeq);
    const [bundle] = await db
      .insert(bundlesTable)
      .values({
        organizationId: input.orgId,
        orderId: input.parentOrderId,
        containerId: input.container.id,
        materialOrderRowId: input.materialOrderRowId,
        physicalContainerRowId: input.physicalContainerRowId,
        bundleSeq: bSeq,
        qbrBundleId: bQbr.qbrBundleId,
        qbrLeftRef: bQbr.qbrLeftRef,
        whId: 0,
        denCode: "0.0.0",
        movementStage: -2,
        status: 1,
      })
      .returning();

    const slabRows = Array.from({ length: input.slabsPerBundle }, (_, idx) => {
      const sSeq = idx + 1;
      const sQbr = buildSlabQbr(input.physicalContainerId, input.container.qbrContainerId, bSeq, sSeq);
      return {
        organizationId: input.orgId,
        bundleId: bundle!.id,
        containerId: input.container.id,
        materialOrderRowId: input.materialOrderRowId,
        physicalContainerRowId: input.physicalContainerRowId,
        birthstoneId: input.bs.id,
        slabSeq: sSeq,
        qbrSlabId: sQbr.qbrSlabId,
        qbrRightRef: sQbr.qbrRightRef,
        slabWidth: 120,
        slabHeight: 74,
        slabSqft: 61.67,
        whId: 0,
        denCode: "0.0.0",
        movementStage: -2,
        status: 1,
      };
    });
    if (slabRows.length > 0) {
      await db.insert(slabsTable).values(slabRows);
    }
  }
}

async function resolvePhysicalContainer(input: {
  organizationId: number;
  orderRowId: number;
  containerId: string;
  vendorInvoiceNumber: string;
  etaDate?: string | null;
}) {
  const [existing] = await db
    .select()
    .from(physicalContainersTable)
    .where(and(
      eq(physicalContainersTable.organizationId, input.organizationId),
      eq(physicalContainersTable.containerId, input.containerId),
    ))
    .limit(1);
  if (existing) {
    if (existing.orderRowId !== input.orderRowId) {
      return { ok: false as const, error: "This physical container is already linked to another order." };
    }
    return { ok: true as const, row: existing };
  }
  const [created] = await db
    .insert(physicalContainersTable)
    .values({
      organizationId: input.organizationId,
      orderRowId: input.orderRowId,
      containerId: input.containerId,
      vendorInvoiceNumber: input.vendorInvoiceNumber,
      etaDate: input.etaDate ?? null,
      denCode: "0.0.0",
      movementStage: -2,
      status: 1,
    })
    .returning();
  return { ok: true as const, row: created! };
}

async function syncPhysicalContainerStage(input: {
  organizationId: number;
  legacyContainerRowId: number;
  movementStage: number;
  denCode: string;
}) {
  const [materialOrder] = await db
    .select({ physicalContainerRowId: materialOrdersTable.physicalContainerRowId })
    .from(materialOrdersTable)
    .where(and(
      eq(materialOrdersTable.organizationId, input.organizationId),
      eq(materialOrdersTable.legacyContainerRowId, input.legacyContainerRowId),
    ))
    .limit(1);
  if (materialOrder?.physicalContainerRowId == null) return;
  await db
    .update(physicalContainersTable)
    .set({ movementStage: input.movementStage, denCode: input.denCode })
    .where(and(
      eq(physicalContainersTable.organizationId, input.organizationId),
      eq(physicalContainersTable.id, materialOrder.physicalContainerRowId),
    ));
}

async function syncPhysicalContainersForOrder(input: {
  organizationId: number;
  orderRowId: number | null;
  movementStage: number;
  denCode: string;
}) {
  if (input.orderRowId == null) return;
  await db
    .update(physicalContainersTable)
    .set({ movementStage: input.movementStage, denCode: input.denCode })
    .where(and(
      eq(physicalContainersTable.organizationId, input.organizationId),
      eq(physicalContainersTable.orderRowId, input.orderRowId),
    ));
}

router.post("/containers", async (req, res, next) => {
  try {
    const parsed = CreateContainerBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const d = parsed.data;
    const orgId = getTenantOrgId(req);
    const [bs] = await db
      .select()
      .from(birthstonesTable)
      .where(and(eq(birthstonesTable.id, d.birthstoneId), eq(birthstonesTable.organizationId, orgId)));
    if (!bs) {
      res.status(404).json({ error: "Birthstone not found" });
      return;
    }
    const expectedMaterialOrderCode = buildMaterialOrderCode(
      bs.supplierId,
      buildMaterialCode(bs.stoneClassId, bs.stoneSpeciesId, bs.stoneFinishId),
    );
    if (bs.birthstoneCode.trim().toUpperCase() !== expectedMaterialOrderCode) {
      res.status(409).json({
        error: "This legacy catalog entry does not match the canonical material_order_code. Reconcile it before creating inventory.",
      });
      return;
    }

    const containerNumber = getPhysicalContainerNumber(d.containerNumber);
    if (!/^[A-Z]{4}[0-9]{7}$/.test(containerNumber)) {
      res.status(400).json({
        error: "container_id must be four letters followed by seven digits.",
      });
      return;
    }
    await db.transaction((tx) => ensureMaterialCatalogEntry(tx, {
      organizationId: orgId,
      stoneSupplierId: bs.supplierId,
      supplierName: bs.supplierName,
      stoneClassId: bs.stoneClassId,
      stoneClassName: bs.stoneClassName,
      stoneSpeciesId: bs.stoneSpeciesId,
      stoneSpeciesName: bs.stoneSpeciesName,
      stoneFinishId: bs.stoneFinishId,
      stoneFinishName: bs.stoneFinishName,
      defaultPricePerSqFt: bs.defaultPricePerSqFt,
    }));
    const orderResult = await findOrCreateParentOrderForContainer({
      orgId,
      containerNumber,
      bundleCount: d.bundleCount,
      etaDate: d.etaDate,
      bs,
    });
    if (!orderResult.ok) {
      res.status(409).json({ error: orderResult.error });
      return;
    }

    const physicalResult = await resolvePhysicalContainer({
      organizationId: orgId,
      orderRowId: orderResult.order.id,
      containerId: containerNumber,
      vendorInvoiceNumber: d.vendorInvoiceNumber,
      etaDate: d.etaDate,
    });
    if (!physicalResult.ok) {
      res.status(409).json({ error: physicalResult.error });
      return;
    }
    const physicalContainer = physicalResult.row;

    const orderOrdinal = Number(orderResult.order.orderCode.split(".")[0]);
    const qbrContainerId = buildMaterialOrderId(orderOrdinal, d.bundleCount, expectedMaterialOrderCode);
    const [existingMaterialOrder] = await db
      .select({ id: materialOrdersTable.id })
      .from(materialOrdersTable)
      .where(and(
        eq(materialOrdersTable.organizationId, orgId),
        eq(materialOrdersTable.materialOrderId, qbrContainerId),
      ))
      .limit(1);
    if (existingMaterialOrder) {
      res.status(409).json({ error: `Material order ${qbrContainerId} already exists.` });
      return;
    }

    const existingMaterialOrders = await db
      .select({ id: materialOrdersTable.id })
      .from(materialOrdersTable)
      .where(and(
        eq(materialOrdersTable.organizationId, orgId),
        eq(materialOrdersTable.physicalContainerRowId, physicalContainer.id),
      ));
    const legacyContainerNumber = existingMaterialOrders.length
      ? `${containerNumber}-${existingMaterialOrders.length + 1}`
      : containerNumber;
    const [created] = await db
      .insert(containersTable)
      .values({
        organizationId: orgId,
        orderId: orderResult.order.id,
        containerNumber: legacyContainerNumber,
        vendorInvoiceNumber: d.vendorInvoiceNumber,
        birthstoneId: d.birthstoneId,
        qbrContainerId: "PENDING",
        whId: 0,
        denCode: "0.0.0",
        movementStage: -2,
        etaDate: d.etaDate ?? null,
        status: 1,
      })
      .returning();

    const [container] = await db
      .update(containersTable)
      .set({ qbrContainerId })
      .where(and(eq(containersTable.id, created!.id), eq(containersTable.organizationId, orgId)))
      .returning();

    const [materialOrder] = await db
      .insert(materialOrdersTable)
      .values({
        organizationId: orgId,
        orderRowId: orderResult.order.id,
        physicalContainerRowId: physicalContainer.id,
        materialOrderId: qbrContainerId,
        materialOrderCode: expectedMaterialOrderCode,
        bundleCount: d.bundleCount,
        slabCount: d.bundleCount * d.slabsPerBundle,
        status: 1,
        legacyContainerRowId: container!.id,
      })
      .returning();

    await seedNestedBundlesAndSlabsAtDen000({
      orgId,
      parentOrderId: orderResult.order.id,
      materialOrderRowId: materialOrder!.id,
      physicalContainerRowId: physicalContainer.id,
      physicalContainerId: containerNumber,
      container: container!,
      bs,
      bundleCount: d.bundleCount,
      slabsPerBundle: d.slabsPerBundle,
    });

    await recordMemo({
      entityType: "container",
      entityId: container!.id,
      entityRef: container!.containerNumber,
      fromDen: "0.0.0",
      toDen: "0.0.0",
      fromStage: -2,
      toStage: -2,
      eventLabel: "Open; Ordered — Container created with nested bundles & slabs",
      performedBy: d.performedBy ?? "OPS_KD_MGR",
      notes: `Vendor Invoice ${d.vendorInvoiceNumber} (${d.bundleCount} bundles × ${d.slabsPerBundle} slabs)`,
    });

    res.status(201).json({
      id: container!.id,
      containerNumber: container!.containerNumber,
      containerId: physicalContainer.containerId,
      vendorInvoiceNumber: container!.vendorInvoiceNumber,
      birthstoneId: container!.birthstoneId,
      birthstoneCode: bs.birthstoneCode,
      qbrContainerId: container!.qbrContainerId,
      materialOrderId: materialOrder!.materialOrderId,
      materialOrderCode: materialOrder!.materialOrderCode,
      whId: container!.whId,
      denCode: container!.denCode,
      movementStage: container!.movementStage,
      stageLabel: getStageDef(container!.movementStage).warehouseEvent,
      status: container!.status,
      bundleCount: d.bundleCount,
      slabCount: d.bundleCount * d.slabsPerBundle,
      etaDate: container!.etaDate ?? null,
      createdAt: container!.createdAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

/** True only when the invoice's packing list maps every active slab in the order. */
async function isPackingListComplete(supplierInvoiceId: number): Promise<boolean> {
  const slabs = await db
    .select({ id: slabsTable.id })
    .from(slabsTable)
    .innerJoin(containersTable, eq(containersTable.id, slabsTable.containerId))
    .where(and(
      eq(containersTable.supplierInvoiceId, supplierInvoiceId),
      eq(containersTable.status, 1),
      eq(slabsTable.status, 1),
    ));
  const mapped = await db
    .select({ slabId: supplierPackingListItemsTable.slabId })
    .from(supplierPackingListItemsTable)
    .innerJoin(
      supplierPackingListsTable,
      eq(supplierPackingListsTable.id, supplierPackingListItemsTable.supplierPackingListId),
    )
    .where(eq(supplierPackingListsTable.supplierInvoiceId, supplierInvoiceId));
  const mappedIds = new Set(mapped.map((item) => item.slabId));
  return slabs.length > 0 && slabs.every((slab) => mappedIds.has(slab.id));
}

async function validateContainerAdvancePreconditions(
  container: typeof containersTable.$inferSelect,
  data: { invoiceReviewConfirmed?: boolean; whLocationId?: number | null; whSlot?: number | null },
): Promise<{ status: number; error: string } | null> {
  if (container.movementStage >= 15) {
    return { status: 400, error: "Container has reached TCF Showroom. Advance individual slabs or use the Quote Builder." };
  }
  if (container.movementStage === 5 && !data.invoiceReviewConfirmed) {
    return { status: 400, error: "Review the supplier invoice at Den 1.0.0 and confirm before unpacking into Den 1.0.1." };
  }
  if (container.movementStage === 6 && container.supplierInvoiceId != null
    && !(await isPackingListComplete(container.supplierInvoiceId))) {
    return {
      status: 409,
      error: "Ingest the supplier packing list with Claude first to assign bundle_id and slab_id to every item before moving to Den 1.0.2.",
    };
  }
  if (container.movementStage === 7 && container.supplierInvoiceId != null) {
    return { status: 400, error: "At Den 1.0.2, move each bundle with its nested slabs from the Warehouse order drawer." };
  }
  if (container.movementStage === 7 && (data.whLocationId == null || data.whSlot == null)) {
    return { status: 400, error: "Choose an HOU storage Den before moving a bundle from Den 1.0.2." };
  }
  return null;
}

type MaterialNestedAdvanceInput = {
  materialId: number;
  nextStage: number;
  onlyMatchingStage?: number;
  whLocationId?: number | null;
  whSlot?: number | null;
  supplierBundleCode?: string | null;
  supplierBlockCode?: string | null;
  salesQuotePrice?: number | null;
  defaultPricePerSqFt?: number;
};

async function advanceNestedBundlesForMaterial(input: MaterialNestedAdvanceInput): Promise<number> {
  const nestedBundles = await db
    .select()
    .from(bundlesTable)
    .where(and(eq(bundlesTable.containerId, input.materialId), eq(bundlesTable.status, 1)));
  for (const bundle of nestedBundles) {
    if (input.onlyMatchingStage != null && bundle.movementStage !== input.onlyMatchingStage) continue;
    const bundleDen = resolveDenForStage(input.nextStage, {
      whLocationId: input.whLocationId ?? bundle.whLocationId ?? 1,
      whSlot: input.whSlot ?? bundle.whSlot ?? (bundle.bundleSeq - 1) % 10,
      bundleRef: bundle.supplierBundleCode ?? `B${bundle.id}`,
    });
    await db
      .update(bundlesTable)
      .set({
        movementStage: input.nextStage,
        whId: bundleDen.whId,
        whLocationId: bundleDen.whLocationId,
        whSlot: bundleDen.whSlot,
        denCode: bundleDen.denCode,
        ...(input.supplierBundleCode ? { supplierBundleCode: input.supplierBundleCode } : {}),
        ...(input.supplierBlockCode ? { supplierBlockCode: input.supplierBlockCode } : {}),
      })
      .where(eq(bundlesTable.id, bundle.id));
  }
  return nestedBundles.length;
}

async function advanceNestedSlabsForMaterial(input: MaterialNestedAdvanceInput): Promise<number> {
  const nestedSlabs = await db
    .select()
    .from(slabsTable)
    .where(and(eq(slabsTable.containerId, input.materialId), eq(slabsTable.status, 1)));
  for (const slab of nestedSlabs) {
    if (slab.activeQuoteId != null) continue;
    if (input.onlyMatchingStage != null && slab.movementStage !== input.onlyMatchingStage) continue;
    const slabDen = resolveDenForStage(input.nextStage, {
      whLocationId: input.whLocationId ?? slab.whLocationId ?? 1,
      whSlot: input.whSlot ?? (slab.slabSeq - 1) % 10,
      bundleRef: `B${slab.bundleId}`,
    });
    const retailPriceUpdate =
      input.onlyMatchingStage != null
        ? {
            slabSetRetailPrice:
              input.nextStage === 13 && slab.salesQuotePrice == null
                ? input.salesQuotePrice ?? Math.round((input.defaultPricePerSqFt ?? 95) * slab.sqFt)
                : input.salesQuotePrice ?? slab.salesQuotePrice,
          }
        : {};
    await db
      .update(slabsTable)
      .set({
        movementStage: input.nextStage,
        whId: slabDen.whId,
        whLocationId: slabDen.whLocationId,
        whSlot: slabDen.whSlot,
        denCode: slabDen.denCode,
        originalDenCode: input.nextStage === 15 ? slabDen.denCode : slab.originalDenCode,
        ...retailPriceUpdate,
      })
      .where(eq(slabsTable.id, slab.id));
  }
  return nestedSlabs.length;
}

async function advanceNestedBundlesAndSlabsForMaterial(
  input: MaterialNestedAdvanceInput,
): Promise<{ bundleCount: number; slabCount: number }> {
  const bundleCount = await advanceNestedBundlesForMaterial(input);
  const slabCount = await advanceNestedSlabsForMaterial(input);
  return { bundleCount, slabCount };
}

async function advanceSupplierOrderContainer(input: {
  orgId: number;
  container: typeof containersTable.$inferSelect;
  data: {
    performedBy: string;
    whLocationId?: number | null;
    whSlot?: number | null;
    supplierBundleCode?: string | null;
    supplierBlockCode?: string | null;
  };
}) {
  const { orgId, container, data } = input;
  const [order] = await db
    .select()
    .from(supplierInvoicesTable)
    .where(eq(supplierInvoicesTable.id, container.supplierInvoiceId!));
  if (!order) {
    return { status: 409, error: "The parent supplier order is missing; this material order cannot advance." } as const;
  }
  const orderMaterials = await db
    .select()
    .from(containersTable)
    .where(and(eq(containersTable.supplierInvoiceId, order.id), eq(containersTable.status, 1)));
  if (orderMaterials.some((material) => material.movementStage !== order.movementStage)) {
    return { status: 409, error: "Supplier-order materials are out of sync. Reconcile the parent order before advancing." } as const;
  }
  if (order.movementStage >= 15) {
    return { status: 400, error: "This supplier order is in the TCF showroom; advance individual slabs or use the Quote Builder." } as const;
  }

  const previousStage = order.movementStage;
  const nextStage = previousStage + 1;
  const nextDef = getStageDef(nextStage);
  const orderDen = resolveDenForStage(nextStage, {
    whLocationId: data.whLocationId,
    whSlot: data.whSlot,
    bundleRef: order.orderCode ?? order.vendorInvoiceNumber,
  });

  await db
    .update(supplierInvoicesTable)
    .set({ movementStage: nextStage, denCode: orderDen.denCode })
    .where(eq(supplierInvoicesTable.id, order.id));
  await syncPhysicalContainersForOrder({
    organizationId: orgId,
    orderRowId: order.orderId,
    movementStage: nextStage,
    denCode: orderDen.denCode,
  });

  let selectedUpdated: typeof container | undefined;
  let selectedCounts = { bundleCount: 0, slabCount: 0 };
  for (const material of orderMaterials) {
    const [updatedMaterial] = await db
      .update(containersTable)
      .set({ movementStage: nextStage, whId: orderDen.whId, denCode: orderDen.denCode })
      .where(eq(containersTable.id, material.id))
      .returning();
    const counts = await advanceNestedBundlesAndSlabsForMaterial({
      materialId: material.id,
      nextStage,
      whLocationId: data.whLocationId,
      whSlot: data.whSlot,
      supplierBundleCode: data.supplierBundleCode,
      supplierBlockCode: data.supplierBlockCode,
    });
    if (material.id === container.id) {
      selectedUpdated = updatedMaterial;
      selectedCounts = counts;
    }
    const priorMemos = await db
      .select()
      .from(movementMemosTable)
      .where(and(
        eq(movementMemosTable.organizationId, orgId),
        eq(movementMemosTable.entityType, "container"),
        eq(movementMemosTable.entityId, material.id),
      ));
    await db.insert(movementMemosTable).values({
      organizationId: orgId,
      entityType: "container",
      entityId: material.id,
      entityRef: material.containerNumber,
      version: priorMemos.length + 1,
      fromDen: material.denCode,
      toDen: orderDen.denCode,
      fromStage: previousStage,
      toStage: nextStage,
      eventLabel: nextDef.warehouseEvent,
      performedBy: data.performedBy,
      isRollback: false,
      qaConfirmed: true,
      notes:
        previousStage === 5
          ? `Supplier invoice ${order.vendorInvoiceNumber} reviewed and approved by ${data.performedBy}; material orders unpacked.`
          : `Advanced with parent supplier order ${order.orderCode ?? order.vendorInvoiceNumber}.`,
    });
  }

  return {
    status: 200,
    payload: {
      id: selectedUpdated!.id,
      containerNumber: selectedUpdated!.containerNumber,
      vendorInvoiceNumber: selectedUpdated!.vendorInvoiceNumber,
      birthstoneId: selectedUpdated!.birthstoneId,
      birthstoneCode: container.qbrContainerId.split(".").slice(2).join("."),
      qbrContainerId: selectedUpdated!.qbrContainerId,
      whId: selectedUpdated!.whId,
      denCode: selectedUpdated!.denCode,
      movementStage: selectedUpdated!.movementStage,
      stageLabel: nextDef.warehouseEvent,
      status: selectedUpdated!.status,
      bundleCount: selectedCounts.bundleCount,
      slabCount: selectedCounts.slabCount,
      etaDate: selectedUpdated!.etaDate ?? null,
      createdAt: selectedUpdated!.createdAt.toISOString(),
    },
  } as const;
}

router.post("/containers/:id/advance", async (req, res, next) => {
  try {
    const params = AdvanceContainerStageParams.safeParse({ id: Number(req.params.id) });
    const body = AdvanceContainerStageBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: "Invalid container advance payload" });
      return;
    }
    const orgId = getTenantOrgId(req);

    const [container] = await db.select().from(containersTable).where(eq(containersTable.id, params.data.id));
    if (!container) {
      res.status(404).json({ error: "Container not found" });
      return;
    }
    const precheckError = await validateContainerAdvancePreconditions(container, body.data);
    if (precheckError) {
      res.status(precheckError.status).json({ error: precheckError.error });
      return;
    }

    if (container.supplierInvoiceId != null) {
      const outcome = await advanceSupplierOrderContainer({ orgId, container, data: body.data });
      if ("error" in outcome) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }
      res.json(outcome.payload);
      return;
    }

    const nextStage = container.movementStage + 1;
    const nextDef = getStageDef(nextStage);
    const den = resolveDenForStage(nextStage, {
      whLocationId: body.data.whLocationId,
      whSlot: body.data.whSlot,
      bundleRef: container.containerNumber,
    });

    const [updated] = await db
      .update(containersTable)
      .set({ movementStage: nextStage, whId: den.whId, denCode: den.denCode })
      .where(eq(containersTable.id, container.id))
      .returning();
    await syncPhysicalContainerStage({
      organizationId: orgId,
      legacyContainerRowId: container.id,
      movementStage: nextStage,
      denCode: den.denCode,
    });

    const [bs] = await db.select().from(birthstonesTable).where(eq(birthstonesTable.id, container.birthstoneId));
    const counts = await advanceNestedBundlesAndSlabsForMaterial({
      materialId: container.id,
      nextStage,
      onlyMatchingStage: container.movementStage,
      whLocationId: body.data.whLocationId,
      whSlot: body.data.whSlot,
      supplierBundleCode: body.data.supplierBundleCode,
      supplierBlockCode: body.data.supplierBlockCode,
      salesQuotePrice: body.data.salesQuotePrice,
      defaultPricePerSqFt: bs?.defaultPricePerSqFt,
    });

    await recordMemo({
      entityType: "container",
      entityId: container.id,
      entityRef: container.containerNumber,
      fromDen: container.denCode,
      toDen: den.denCode,
      fromStage: container.movementStage,
      toStage: nextStage,
      eventLabel: nextDef.warehouseEvent,
      performedBy: body.data.performedBy,
      notes: body.data.notes ?? null,
    });

    res.json({
      id: updated!.id,
      containerNumber: updated!.containerNumber,
      vendorInvoiceNumber: updated!.vendorInvoiceNumber,
      birthstoneId: updated!.birthstoneId,
      birthstoneCode: bs?.birthstoneCode ?? "",
      qbrContainerId: updated!.qbrContainerId,
      whId: updated!.whId,
      denCode: updated!.denCode,
      movementStage: updated!.movementStage,
      stageLabel: nextDef.warehouseEvent,
      status: updated!.status,
      bundleCount: counts.bundleCount,
      slabCount: counts.slabCount,
      etaDate: updated!.etaDate ?? null,
      createdAt: updated!.createdAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

// --- BUNDLES ---

function parseOptionalPagination(query: Record<string, unknown>): {
  limit?: number;
  offset?: number;
} {
  const rawLimit = query.limit !== undefined ? Number(query.limit) : NaN;
  const rawOffset = query.offset !== undefined ? Number(query.offset) : NaN;
  return {
    limit: Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 1000) : undefined,
    offset: Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : undefined,
  };
}

function applyOptionalPagination<
  TQuery extends { limit: (n: number) => TQuery; offset: (n: number) => TQuery },
>(query: TQuery, pagination: { limit?: number; offset?: number }): TQuery {
  let next = query;
  if (pagination.limit !== undefined) next = next.limit(pagination.limit);
  if (pagination.offset !== undefined) next = next.offset(pagination.offset);
  return next;
}

async function fetchBundleRelations(
  orgId: number,
  bundles: Array<typeof bundlesTable.$inferSelect>,
) {
  const bundleIds = bundles.map((b) => b.id);
  const containerIds = [...new Set(bundles.map((b) => b.containerId))];
  const materialOrderRowIds = [
    ...new Set(bundles.flatMap((b) => (b.materialOrderRowId == null ? [] : [b.materialOrderRowId]))),
  ];
  const physicalContainerRowIds = [
    ...new Set(
      bundles.flatMap((b) => (b.physicalContainerRowId == null ? [] : [b.physicalContainerRowId])),
    ),
  ];

  const [containers, slabAggRows, packingListItems, materialOrders, physicalContainers] =
    await Promise.all([
      db
        .select({ id: containersTable.id, birthstoneId: containersTable.birthstoneId })
        .from(containersTable)
        .where(
          and(
            eq(containersTable.organizationId, orgId),
            inArray(containersTable.id, containerIds),
          ),
        ),
      db
        .select({
          bundleId: slabsTable.bundleId,
          count: sql<number>`count(*)::int`,
          sqFt: sql<number>`coalesce(sum(coalesce(${slabsTable.slabSqft}, ${slabsTable.sqFt}, 0)), 0)::double precision`,
          netKg: sql<number>`coalesce(sum(${slabsTable.slabNetKg}), 0)::double precision`,
          netKgCount: sql<number>`count(${slabsTable.slabNetKg})::int`,
          grossKg: sql<number>`coalesce(sum(${slabsTable.slabGrossKg}), 0)::double precision`,
          grossKgCount: sql<number>`count(${slabsTable.slabGrossKg})::int`,
        })
        .from(slabsTable)
        .where(
          and(
            eq(slabsTable.organizationId, orgId),
            eq(slabsTable.status, 1),
            inArray(slabsTable.bundleId, bundleIds),
          ),
        )
        .groupBy(slabsTable.bundleId),
      db
        .select()
        .from(supplierPackingListItemsTable)
        .where(
          and(
            eq(supplierPackingListItemsTable.organizationId, orgId),
            inArray(supplierPackingListItemsTable.bundleId, bundleIds),
          ),
        ),
      materialOrderRowIds.length
        ? db
            .select()
            .from(materialOrdersTable)
            .where(
              and(
                eq(materialOrdersTable.organizationId, orgId),
                inArray(materialOrdersTable.id, materialOrderRowIds),
              ),
            )
        : Promise.resolve([]),
      physicalContainerRowIds.length
        ? db
            .select()
            .from(physicalContainersTable)
            .where(
              and(
                eq(physicalContainersTable.organizationId, orgId),
                inArray(physicalContainersTable.id, physicalContainerRowIds),
              ),
            )
        : Promise.resolve([]),
    ]);

  const birthstoneIds = [...new Set(containers.map((c) => c.birthstoneId))];
  const birthstones = birthstoneIds.length
    ? await db
        .select()
        .from(birthstonesTable)
        .where(
          and(
            eq(birthstonesTable.organizationId, orgId),
            inArray(birthstonesTable.id, birthstoneIds),
          ),
        )
    : [];

  return { containers, slabAggRows, packingListItems, materialOrders, physicalContainers, birthstones };
}

router.get("/bundles", async (req, res, next) => {
  try {
    const parsed = ListBundlesQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const orgId = getTenantOrgId(req);
    const pagination = parseOptionalPagination(req.query as Record<string, unknown>);
    const bundleWhereClauses = [
      eq(bundlesTable.organizationId, orgId),
      eq(bundlesTable.status, 1),
    ];
    if (parsed.data.containerId !== undefined) {
      bundleWhereClauses.push(eq(bundlesTable.containerId, parsed.data.containerId));
    }
    if (parsed.data.warehouseId !== undefined) {
      bundleWhereClauses.push(eq(bundlesTable.whId, parsed.data.warehouseId));
    }

    const bundles = await applyOptionalPagination(
      db
        .select()
        .from(bundlesTable)
        .where(and(...bundleWhereClauses))
        .$dynamic(),
      pagination,
    );

    if (bundles.length === 0) {
      res.json([]);
      return;
    }

    const { containers, slabAggRows, packingListItems, materialOrders, physicalContainers, birthstones } =
      await fetchBundleRelations(orgId, bundles);

    const cMap = new Map(containers.map((c) => [c.id, c]));
    const bsMap = new Map(birthstones.map((b) => [b.id, b]));
    const materialOrderMap = new Map(materialOrders.map((row) => [row.id, row]));
    const physicalContainerMap = new Map(physicalContainers.map((row) => [row.id, row]));
    const slabMetricsByBundle = new Map(
      slabAggRows.map((row) => [
        row.bundleId,
        {
          count: Number(row.count ?? 0),
          sqFt: Number(row.sqFt ?? 0),
          netKg: Number(row.netKg ?? 0),
          hasNetKg: Number(row.netKgCount ?? 0) > 0,
          grossKg: Number(row.grossKg ?? 0),
          hasGrossKg: Number(row.grossKgCount ?? 0) > 0,
        },
      ]),
    );
    const assignmentsByBundle = new Map<number, typeof packingListItems>();
    for (const item of packingListItems) {
      const list = assignmentsByBundle.get(item.bundleId) ?? [];
      list.push(item);
      assignmentsByBundle.set(item.bundleId, list);
    }

    const result = bundles.map((bundle) => {
      const container = cMap.get(bundle.containerId);
      const metrics = slabMetricsByBundle.get(bundle.id);
      const assignments = (assignmentsByBundle.get(bundle.id) ?? [])
        .slice()
        .sort((left, right) => left.rowNumber - right.rowNumber)
        .map(formatPackingListAssignment);
      return formatBundleResponse({
        bundle,
        birthstone: container ? bsMap.get(container.birthstoneId) : undefined,
        materialOrder: bundle.materialOrderRowId == null
          ? undefined
          : materialOrderMap.get(bundle.materialOrderRowId),
        physicalContainer: bundle.physicalContainerRowId == null
          ? undefined
          : physicalContainerMap.get(bundle.physicalContainerRowId),
        assignments,
        slabCount: metrics?.count ?? 0,
        totalSqFt: metrics?.sqFt ?? 0,
        totalNetKg: metrics?.hasNetKg ? metrics.netKg : null,
        totalGrossKg: metrics?.hasGrossKg ? metrics.grossKg : null,
      });
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post("/bundles", async (req, res, next) => {
  try {
    const parsed = CreateBundleBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const d = parsed.data;
    const orgId = getTenantOrgId(req);
    const [container] = await db
      .select()
      .from(containersTable)
      .where(and(
        eq(containersTable.id, d.containerId),
        eq(containersTable.organizationId, orgId),
      ));
    if (!container) {
      res.status(404).json({ error: "Container not found" });
      return;
    }
    const [bs] = await db
      .select()
      .from(birthstonesTable)
      .where(and(
        eq(birthstonesTable.id, container.birthstoneId),
        eq(birthstonesTable.organizationId, orgId),
      ));

    const existingBundles = await db
      .select()
      .from(bundlesTable)
      .where(eq(bundlesTable.containerId, container.id));
    const bundleSeq = existingBundles.length + 1;
    const bQbr = buildBundleQbr(container.containerNumber, container.qbrContainerId, bundleSeq);

    const [bundle] = await db
      .insert(bundlesTable)
      .values({
        organizationId: orgId,
        orderId: container.orderId ?? null,
        containerId: container.id,
        bundleSeq,
        qbrBundleId: bQbr.qbrBundleId,
        qbrLeftRef: bQbr.qbrLeftRef,
        supplierBundleCode: d.supplierBundleCode ?? null,
        supplierBlockCode: d.supplierBlockCode ?? null,
        whId: container.whId,
        denCode: container.denCode,
        movementStage: container.movementStage,
        status: 1,
      })
      .returning();

    const slabRows = [];
    for (let sSeq = 1; sSeq <= d.slabCount; sSeq++) {
      const sQbr = buildSlabQbr(
        container.containerNumber,
        container.qbrContainerId,
        bundleSeq,
        sSeq,
      );
      slabRows.push({
        organizationId: orgId,
        bundleId: bundle!.id,
        containerId: container.id,
        birthstoneId: bs!.id,
        slabSeq: sSeq,
        qbrSlabId: sQbr.qbrSlabId,
        qbrRightRef: sQbr.qbrRightRef,
        slabWidth: 120,
        slabHeight: 74,
        slabSqft: 61.67,
        whId: container.whId,
        denCode: container.denCode,
        movementStage: container.movementStage,
        status: 1,
      });
    }
    if (slabRows.length > 0) {
      await db.insert(slabsTable).values(slabRows);
    }

    await recordMemo({
      entityType: "bundle",
      entityId: bundle!.id,
      entityRef: bundle!.qbrBundleId,
      fromDen: container.denCode,
      toDen: container.denCode,
      fromStage: container.movementStage,
      toStage: container.movementStage,
      eventLabel: `Bundle created with ${d.slabCount} nested slabs`,
      performedBy: d.performedBy ?? "WH_JM_LEAD",
    });

    res.status(201).json({
      id: bundle!.id,
      containerId: bundle!.containerId,
      bundleSeq: bundle!.bundleSeq,
      qbrBundleId: bundle!.qbrBundleId,
      qbrLeftRef: bundle!.qbrLeftRef,
      birthstoneCode: bs!.birthstoneCode,
      supplierBundleCode: bundle!.supplierBundleCode ?? null,
      supplierBlockCode: bundle!.supplierBlockCode ?? null,
      whId: bundle!.whId,
      denCode: bundle!.denCode,
      movementStage: bundle!.movementStage,
      stageLabel: getStageDef(bundle!.movementStage).warehouseEvent,
      status: bundle!.status,
      slabCount: d.slabCount,
    });
  } catch (err) {
    next(err);
  }
});

async function validateBundleDen102Sync(
  container: typeof containersTable.$inferSelect | undefined,
  bundleSlabs: Array<typeof slabsTable.$inferSelect>,
): Promise<{ status: number; error: string } | null> {
  if (!container || container.movementStage !== 7 || bundleSlabs.some((slab) => slab.movementStage !== 7 || slab.activeQuoteId != null)) {
    return {
      status: 409,
      error: "This bundle and its nested slabs are not synchronized at Den 1.0.2; reconcile them before moving.",
    };
  }
  if (container.supplierInvoiceId != null) {
    const [order] = await db
      .select()
      .from(supplierInvoicesTable)
      .where(eq(supplierInvoicesTable.id, container.supplierInvoiceId));
    if (!order || order.movementStage !== 7) {
      return {
        status: 409,
        error: "The parent supplier order is not synchronized at Den 1.0.2; reconcile it before moving this bundle.",
      };
    }
  }
  return null;
}

async function validateBundleAdvance(input: {
  bundle: typeof bundlesTable.$inferSelect;
  nextStage: number;
  whLocationId?: number | null;
  whSlot?: number | null;
  container: typeof containersTable.$inferSelect | undefined;
  bundleSlabs: Array<typeof slabsTable.$inferSelect>;
}): Promise<{ status: number; error: string } | null> {
  const { bundle, nextStage, whLocationId, whSlot, container, bundleSlabs } = input;
  if (bundle.movementStage < 7) {
    return {
      status: 400,
      error: "This bundle is still nested in a material order. Advance the order to Den 1.0.2 before moving bundles individually.",
    };
  }
  if (bundle.movementStage >= 15) {
    return {
      status: 400,
      error: "Bundle has already been unpacked into TCF Showroom. Advance individual slabs or use Quote Builder.",
    };
  }
  if (nextStage < 7 || nextStage > 15) {
    return { status: 400, error: "Target stage must be between 7 (1.0.2) and 15 (TCF Showroom)." };
  }
  if ((nextStage === 8 || nextStage === 15) && (whLocationId == null || whSlot == null)) {
    return {
      status: 400,
      error:
        nextStage === 8
          ? "Choose the destination HOU Den before moving this bundle and its nested slabs."
          : "Choose the destination TCF Den before moving this bundle and its nested slabs.",
    };
  }
  if (bundle.movementStage === 7) {
    return validateBundleDen102Sync(container, bundleSlabs);
  }
  return null;
}

async function isHouStorageDenOccupied(denCode: string, bundleId: number): Promise<boolean> {
  const [[occupiedBundle], [occupiedSlab]] = await Promise.all([
    db
      .select({ id: bundlesTable.id })
      .from(bundlesTable)
      .where(and(eq(bundlesTable.status, 1), eq(bundlesTable.denCode, denCode), ne(bundlesTable.id, bundleId)))
      .limit(1),
    db
      .select({ id: slabsTable.id })
      .from(slabsTable)
      .where(and(eq(slabsTable.status, 1), eq(slabsTable.denCode, denCode), ne(slabsTable.bundleId, bundleId)))
      .limit(1),
  ]);
  return Boolean(occupiedBundle || occupiedSlab);
}

async function cascadeBundleAdvanceToSlabs(input: {
  bundle: typeof bundlesTable.$inferSelect;
  updatedQbrBundleId: string;
  bundleSlabs: Array<typeof slabsTable.$inferSelect>;
  nextStage: number;
  stageZoneCount: number;
  whLocationId?: number | null;
  whSlot?: number | null;
  salesQuotePrice?: number | null;
  defaultPricePerSqFt?: number;
}): Promise<void> {
  for (const s of input.bundleSlabs) {
    if (s.movementStage !== input.bundle.movementStage || s.activeQuoteId != null) continue;
    const sDen = resolveDenForStage(input.nextStage, {
      whLocationId: input.whLocationId ?? s.whLocationId ?? 1,
      whSlot: input.whSlot ?? (s.slabSeq - 1) % 10,
      bundleRef: input.updatedQbrBundleId,
      zoneCount: input.stageZoneCount,
    });
    const autoPrice =
      input.nextStage === 13 && s.salesQuotePrice == null
        ? input.salesQuotePrice ?? Math.round((input.defaultPricePerSqFt ?? 95) * s.sqFt)
        : input.salesQuotePrice ?? s.salesQuotePrice;
    await db
      .update(slabsTable)
      .set({
        movementStage: input.nextStage,
        whId: sDen.whId,
        whLocationId: sDen.whLocationId,
        whSlot: sDen.whSlot,
        denCode: sDen.denCode,
        originalDenCode: input.nextStage === 15 ? sDen.denCode : s.originalDenCode,
        slabSetRetailPrice: autoPrice,
      })
      .where(eq(slabsTable.id, s.id));
  }
}

async function persistBundleAdvance(input: {
  bundle: typeof bundlesTable.$inferSelect;
  container: typeof containersTable.$inferSelect | undefined;
  bundleSlabs: Array<typeof slabsTable.$inferSelect>;
  nextStage: number;
  stageZoneCount: number;
  den: ReturnType<typeof resolveDenForStage>;
  data: {
    whLocationId?: number | null;
    whSlot?: number | null;
    supplierBundleCode?: string | null;
    supplierBlockCode?: string | null;
    salesQuotePrice?: number | null;
  };
}) {
  const { bundle, container, bundleSlabs, nextStage, stageZoneCount, den, data } = input;
  const [updated] = await db
    .update(bundlesTable)
    .set({
      movementStage: nextStage,
      whId: den.whId,
      whLocationId: den.whLocationId,
      whSlot: den.whSlot,
      denCode: den.denCode,
      ...(data.supplierBundleCode ? { supplierBundleCode: data.supplierBundleCode } : {}),
      ...(data.supplierBlockCode ? { supplierBlockCode: data.supplierBlockCode } : {}),
    })
    .where(eq(bundlesTable.id, bundle.id))
    .returning();

  const [bs] = container
    ? await db.select().from(birthstonesTable).where(eq(birthstonesTable.id, container.birthstoneId))
    : [undefined];

  await cascadeBundleAdvanceToSlabs({
    bundle,
    updatedQbrBundleId: updated!.qbrBundleId,
    bundleSlabs,
    nextStage,
    stageZoneCount,
    whLocationId: data.whLocationId,
    whSlot: data.whSlot,
    salesQuotePrice: data.salesQuotePrice,
    defaultPricePerSqFt: bs?.defaultPricePerSqFt,
  });
  return { updated: updated!, bs };
}

function formatAdvancedBundleResponse(
  updated: typeof bundlesTable.$inferSelect,
  birthstoneCode: string,
  warehouseEvent: string,
  slabCount: number,
) {
  return {
    id: updated.id,
    containerId: updated.containerId,
    bundleSeq: updated.bundleSeq,
    qbrBundleId: updated.qbrBundleId,
    qbrLeftRef: updated.qbrLeftRef,
    birthstoneCode,
    supplierBundleCode: updated.supplierBundleCode ?? null,
    supplierBlockCode: updated.supplierBlockCode ?? null,
    whId: updated.whId,
    denCode: updated.denCode,
    movementStage: updated.movementStage,
    stageLabel: warehouseEvent,
    status: updated.status,
    slabCount,
  };
}

function resolveBundleAdvanceDen(
  bundle: typeof bundlesTable.$inferSelect,
  nextStage: number,
  nextDefPhase: number,
  zoneCounts: { wh1ZoneCount: number; wh2ZoneCount: number },
  data: { whLocationId?: number | null; whSlot?: number | null },
) {
  const stageZoneCount = nextDefPhase === 2 ? zoneCounts.wh2ZoneCount : zoneCounts.wh1ZoneCount;
  const den = resolveDenForStage(nextStage, {
    whLocationId: data.whLocationId ?? bundle.whLocationId ?? 1,
    whSlot: data.whSlot ?? bundle.whSlot ?? 0,
    bundleRef: bundle.qbrBundleId,
    zoneCount: stageZoneCount,
  });
  return { stageZoneCount, den };
}

router.post("/bundles/:id/advance", async (req, res, next) => {
  try {
    const params = AdvanceBundleStageParams.safeParse({ id: Number(req.params.id) });
    const body = AdvanceBundleStageBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: "Invalid bundle advance payload" });
      return;
    }

    const [bundle] = await db.select().from(bundlesTable).where(eq(bundlesTable.id, params.data.id));
    if (!bundle) {
      res.status(404).json({ error: "Bundle not found" });
      return;
    }

    const nextStage = body.data.targetStage ?? bundle.movementStage + 1;
    const [[container], bundleSlabs] = await Promise.all([
      db.select().from(containersTable).where(eq(containersTable.id, bundle.containerId)),
      db.select().from(slabsTable).where(and(eq(slabsTable.bundleId, bundle.id), eq(slabsTable.status, 1))),
    ]);
    const validationError = await validateBundleAdvance({
      bundle,
      nextStage,
      whLocationId: body.data.whLocationId,
      whSlot: body.data.whSlot,
      container,
      bundleSlabs,
    });
    if (validationError) {
      res.status(validationError.status).json({ error: validationError.error });
      return;
    }

    const nextDef = getStageDef(nextStage);
    const zoneCounts = await getFacilityZoneCounts(getTenantOrgId(req), req.tenant?.organizationName);
    const { stageZoneCount, den } = resolveBundleAdvanceDen(bundle, nextStage, nextDef.phase, zoneCounts, body.data);

    if (nextStage === 8 && (await isHouStorageDenOccupied(den.denCode, bundle.id))) {
      res.status(409).json({
        error: `Den ${den.denCode} is already occupied. Choose an empty HOU Storage Den.`,
      });
      return;
    }

    const { updated, bs } = await persistBundleAdvance({
      bundle,
      container,
      bundleSlabs,
      nextStage,
      stageZoneCount,
      den,
      data: body.data,
    });

    await recordMemo({
      entityType: "bundle",
      entityId: bundle.id,
      entityRef: bundle.qbrBundleId,
      fromDen: bundle.denCode,
      toDen: den.denCode,
      fromStage: bundle.movementStage,
      toStage: nextStage,
      eventLabel: nextDef.warehouseEvent,
      performedBy: body.data.performedBy,
      notes: body.data.notes ?? null,
    });

    res.json(
      formatAdvancedBundleResponse(updated, bs?.birthstoneCode ?? "", nextDef.warehouseEvent, bundleSlabs.length),
    );
  } catch (err) {
    next(err);
  }
});

// --- SLABS ---

async function buildSlabSearchPredicate(orgId: number, searchTerm: string) {
  const pattern = `%${searchTerm}%`;
  const [matchingBirthstones, matchingCatalog] = await Promise.all([
    db
      .select({ id: birthstonesTable.id })
      .from(birthstonesTable)
      .where(
        and(
          eq(birthstonesTable.organizationId, orgId),
          or(
            ilike(birthstonesTable.birthstoneCode, pattern),
            ilike(birthstonesTable.stoneSpeciesName, pattern),
          ),
        ),
      ),
    listMaterialCatalog(orgId).then((entries) => {
      const needle = searchTerm.toLowerCase();
      return entries
        .filter(
          (entry) =>
            entry.materialOrderCode.toLowerCase().includes(needle) ||
            entry.stoneSpeciesName.toLowerCase().includes(needle),
        )
        .map((entry) => entry.materialOrderCode);
    }),
  ]);
  const matchingMaterialOrderRows = matchingCatalog.length
    ? await db
        .select({ id: materialOrdersTable.id })
        .from(materialOrdersTable)
        .where(
          and(
            eq(materialOrdersTable.organizationId, orgId),
            inArray(materialOrdersTable.materialOrderCode, matchingCatalog),
          ),
        )
    : [];
  const searchPredicates = [
    ilike(slabsTable.qbrSlabId, pattern),
    ilike(slabsTable.qbrRightRef, pattern),
    ilike(slabsTable.denCode, pattern),
  ];
  if (matchingBirthstones.length > 0) {
    searchPredicates.push(
      inArray(
        slabsTable.birthstoneId,
        matchingBirthstones.map((b) => b.id),
      ),
    );
  }
  if (matchingMaterialOrderRows.length > 0) {
    searchPredicates.push(
      inArray(
        slabsTable.materialOrderRowId,
        matchingMaterialOrderRows.map((m) => m.id),
      ),
    );
  }
  return or(...searchPredicates)!;
}

async function fetchSlabListRelations(
  orgId: number,
  slabs: Array<typeof slabsTable.$inferSelect>,
) {
  const bundleIds = [...new Set(slabs.map((slab) => slab.bundleId))];
  const activeQuoteIds = [
    ...new Set(slabs.flatMap((slab) => (slab.activeQuoteId == null ? [] : [slab.activeQuoteId]))),
  ];
  const birthstoneIds = [...new Set(slabs.map((slab) => slab.birthstoneId))];
  const materialOrderRowIds = [
    ...new Set(
      slabs.flatMap((slab) => (slab.materialOrderRowId == null ? [] : [slab.materialOrderRowId])),
    ),
  ];

  const [birthstones, quotes, suppliers, bundles, materialMap] = await Promise.all([
    birthstoneIds.length
      ? db
          .select()
          .from(birthstonesTable)
          .where(
            and(
              eq(birthstonesTable.organizationId, orgId),
              inArray(birthstonesTable.id, birthstoneIds),
            ),
          )
      : Promise.resolve([]),
    activeQuoteIds.length
      ? db
          .select()
          .from(salesQuotesTable)
          .where(
            and(
              eq(salesQuotesTable.organizationId, orgId),
              inArray(salesQuotesTable.id, activeQuoteIds),
            ),
          )
      : Promise.resolve([]),
    db
      .select({ supplierCode: suppliersTable.supplierCode, country: suppliersTable.country })
      .from(suppliersTable)
      .where(eq(suppliersTable.organizationId, orgId)),
    bundleIds.length
      ? db
          .select()
          .from(bundlesTable)
          .where(and(eq(bundlesTable.organizationId, orgId), inArray(bundlesTable.id, bundleIds)))
      : Promise.resolve([]),
    listMaterialCatalogByOrderRowIds(orgId, materialOrderRowIds),
  ]);

  return {
    supplierOriginMap: new Map(
      suppliers.map((sup) => [sup.supplierCode.toUpperCase(), sup.country ?? null]),
    ),
    bsMap: new Map(birthstones.map((b) => [b.id, b])),
    quoteMap: new Map(quotes.map((q) => [q.id, q])),
    bundleMap: new Map(bundles.map((bundle) => [bundle.id, bundle])),
    materialMap,
  };
}

router.get("/slabs", async (req, res, next) => {
  try {
    const parsed = ListSlabsQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const orgId = req.tenant!.organizationId;
    const pagination = parseOptionalPagination(req.query as Record<string, unknown>);
    const slabWhereClauses = [
      eq(slabsTable.organizationId, orgId),
      eq(slabsTable.status, 1),
    ];
    if (parsed.data.warehouseId !== undefined) {
      slabWhereClauses.push(eq(slabsTable.whId, parsed.data.warehouseId));
    }
    if (parsed.data.bundleId !== undefined) {
      slabWhereClauses.push(eq(slabsTable.bundleId, parsed.data.bundleId));
    }
    if (parsed.data.availableForQuote) {
      slabWhereClauses.push(eq(slabsTable.movementStage, 15));
      slabWhereClauses.push(isNull(slabsTable.activeQuoteId));
    }

    const searchTerm = parsed.data.search?.trim();
    if (searchTerm) {
      slabWhereClauses.push(await buildSlabSearchPredicate(orgId, searchTerm));
    }

    const slabs = await applyOptionalPagination(
      db
        .select()
        .from(slabsTable)
        .where(and(...slabWhereClauses))
        .$dynamic(),
      pagination,
    );

    if (slabs.length === 0) {
      res.json([]);
      return;
    }

    const { supplierOriginMap, bsMap, quoteMap, bundleMap, materialMap } =
      await fetchSlabListRelations(orgId, slabs);

    const result = await Promise.all(
      slabs.map(async (s) => {
        const formatted = await formatSlab(s, bsMap, quoteMap, bundleMap, materialMap);
        const bs = bsMap.get(s.birthstoneId);
        const supCode = (bs?.supplierId ?? formatted.birthstoneCode?.slice(0, 3) ?? "").toUpperCase();
        return {
          ...formatted,
          countryOfOrigin: supCode ? (supplierOriginMap.get(supCode) ?? null) : null,
        };
      }),
    );

    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get("/slabs/:id", async (req, res, next) => {
  try {
    const params = GetSlabParams.safeParse({ id: Number(req.params.id) });
    if (!params.success) {
      res.status(400).json({ error: "Invalid slab ID" });
      return;
    }

    const [slab] = await db.select().from(slabsTable).where(eq(slabsTable.id, params.data.id));
    if (!slab) {
      res.status(404).json({ error: "Slab not found" });
      return;
    }

    const memos = await db
      .select()
      .from(movementMemosTable)
      .where(
        and(eq(movementMemosTable.entityType, "slab"), eq(movementMemosTable.entityId, slab.id)),
      )
      .orderBy(desc(movementMemosTable.version), desc(movementMemosTable.id));

    const orgId = getTenantOrgId(req);
    const [materialMap, [parentContainer]] = await Promise.all([
      slab.materialOrderRowId == null
        ? Promise.resolve(new Map<number, MaterialCatalogEntry>())
        : listMaterialCatalogByOrderRowIds(orgId, [slab.materialOrderRowId]),
      db
        .select({ supplierInvoiceId: containersTable.supplierInvoiceId })
        .from(containersTable)
        .where(and(eq(containersTable.organizationId, orgId), eq(containersTable.id, slab.containerId)))
        .limit(1),
    ]);
    const formatted = await formatSlab(slab, undefined, undefined, undefined, materialMap);
    const nextStage =
      slab.movementStage < 20 ? getStageDef(slab.movementStage + 1) : null;

    let costBasisBreakdown: Record<string, unknown> | null = null;
    if (parentContainer?.supplierInvoiceId) {
      const orderReport = await loadOrderCostBasisForInvoice(orgId, parentContainer.supplierInvoiceId);
      const slabCost = orderReport?.slabs.find((row) => row.slabId === slab.id);
      if (orderReport && slabCost) {
        costBasisBreakdown = {
          orderCode: orderReport.orderCode,
          fobCost: slabCost.fobCost,
          allocatedFreight: slabCost.freightLogisticsCost,
          allocatedDuty: slabCost.customsDutyCost,
          landedCost: slabCost.landedCost,
          landedCostPerSqft: slabCost.landedCostPerSqft,
          equipmentWearCost: slabCost.equipmentWearCost,
          employmentCost: slabCost.employmentCost,
          grossCost: slabCost.grossCost,
          grossCostPerSqft: slabCost.grossCostPerSqft,
          rates: orderReport.rates,
        };
      }
    }

    res.json({
      slab: formatted,
      costBasisBreakdown,
      movementMemos: memos.map(mapMemoRow),
      nextStage,
      canRollback: slab.movementStage > -2 && slab.activeQuoteId == null,
    });
  } catch (err) {
    next(err);
  }
});

function validateSlabAdvanceTarget(
  slab: typeof slabsTable.$inferSelect,
  data: { targetStage?: number | null; whLocationId?: number | null; whSlot?: number | null },
): { ok: true; nextStage: number } | { ok: false; error: string } {
  if (slab.movementStage >= 5 && slab.movementStage < 8) {
    return {
      ok: false,
      error: "This slab is still nested in a material order. Advance the full order from the Warehouse drawer after the required review or unpack step.",
    };
  }
  const requestedTarget = data.targetStage;
  const isManualTcfSlabMove =
    (requestedTarget === 14 || requestedTarget === 15) &&
    slab.movementStage >= 14 &&
    slab.movementStage <= 18;
  if (isManualTcfSlabMove && requestedTarget === 15 && (data.whLocationId == null || data.whSlot == null)) {
    return {
      ok: false,
      error: "Choose a destination TCF Showroom Den (2.1.0–2.10.9) before moving this slab.",
    };
  }
  if (!isManualTcfSlabMove && slab.movementStage >= 15 && slab.activeQuoteId == null) {
    return {
      ok: false,
      error: "Slab is in Showroom Den 2.(1-10).(0-9). Attach it to a Sales Quote to advance into stages 16–20.",
    };
  }
  if (slab.movementStage >= 20) {
    return { ok: false, error: "Slab is already at final stage 3.0.1 (CLOSED)." };
  }
  return { ok: true, nextStage: isManualTcfSlabMove ? requestedTarget! : slab.movementStage + 1 };
}

function resolveNextSlabPrice(
  slab: typeof slabsTable.$inferSelect,
  nextStage: number,
  salesQuotePrice: number | null | undefined,
  defaultPricePerSqFt: number | undefined,
): number | null {
  if (salesQuotePrice !== undefined) return salesQuotePrice;
  if (nextStage === 13 && slab.salesQuotePrice == null) {
    return Math.round((defaultPricePerSqFt ?? 95) * slab.sqFt);
  }
  return slab.salesQuotePrice;
}

async function isTcfShowroomDenOccupied(denCode: string, slabId: number): Promise<boolean> {
  const [occupiedSlab] = await db
    .select({ id: slabsTable.id })
    .from(slabsTable)
    .where(and(eq(slabsTable.status, 1), eq(slabsTable.denCode, denCode), ne(slabsTable.id, slabId)))
    .limit(1);
  return Boolean(occupiedSlab);
}

function resolveSlabAdvanceDen(
  slab: typeof slabsTable.$inferSelect,
  nextStage: number,
  nextDefPhase: number,
  slabZoneCounts: { wh1ZoneCount: number; wh2ZoneCount: number },
  data: { whLocationId?: number | null; whSlot?: number | null },
) {
  return resolveDenForStage(nextStage, {
    whLocationId: data.whLocationId ?? slab.whLocationId ?? 1,
    whSlot: data.whSlot ?? slab.whSlot ?? (slab.slabSeq - 1) % 10,
    bundleRef: `B${slab.bundleId}`,
    zoneCount: nextDefPhase === 2 ? slabZoneCounts.wh2ZoneCount : slabZoneCounts.wh1ZoneCount,
  });
}

router.post("/slabs/:id/advance", async (req, res, next) => {
  try {
    const params = AdvanceSlabStageParams.safeParse({ id: Number(req.params.id) });
    const body = AdvanceSlabStageBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: "Invalid slab advance payload" });
      return;
    }

    const [slab] = await db.select().from(slabsTable).where(eq(slabsTable.id, params.data.id));
    if (!slab) {
      res.status(404).json({ error: "Slab not found" });
      return;
    }
    const targetResult = validateSlabAdvanceTarget(slab, body.data);
    if (!targetResult.ok) {
      res.status(400).json({ error: targetResult.error });
      return;
    }
    const { nextStage } = targetResult;
    const nextDef = getStageDef(nextStage);
    const [materialContext, slabZoneCounts] = await Promise.all([
      resolveSlabMaterialContext(getTenantOrgId(req), slab),
      getFacilityZoneCounts(getTenantOrgId(req), req.tenant?.organizationName),
    ]);
    const den = resolveSlabAdvanceDen(slab, nextStage, nextDef.phase, slabZoneCounts, body.data);

    if (nextStage === 15 && (await isTcfShowroomDenOccupied(den.denCode, slab.id))) {
      res.status(409).json({
        error: `Den ${den.denCode} is already occupied. Choose an empty TCF Showroom Den.`,
      });
      return;
    }

    const nextPrice = resolveNextSlabPrice(
      slab,
      nextStage,
      body.data.salesQuotePrice,
      materialContext.defaultPricePerSqFt,
    );
    const [updated] = await db
      .update(slabsTable)
      .set({
        movementStage: nextStage,
        whId: den.whId,
        whLocationId: den.whLocationId,
        whSlot: den.whSlot,
        denCode: den.denCode,
        originalDenCode: nextStage === 15 ? den.denCode : slab.originalDenCode,
        slabSetRetailPrice: nextPrice,
      })
      .where(eq(slabsTable.id, slab.id))
      .returning();

    await recordMemo({
      entityType: "slab",
      entityId: slab.id,
      entityRef: slab.qbrSlabId,
      fromDen: slab.denCode,
      toDen: den.denCode,
      fromStage: slab.movementStage,
      toStage: nextStage,
      eventLabel: nextDef.warehouseEvent,
      performedBy: body.data.performedBy,
      notes: body.data.notes ?? null,
    });

    res.json(await formatSlab(
      updated!,
      undefined,
      undefined,
      undefined,
      materialContext.materialMap,
    ));
  } catch (err) {
    next(err);
  }
});

router.post("/slabs/:id/rollback", async (req, res, next) => {
  try {
    const params = RollbackSlabStageParams.safeParse({ id: Number(req.params.id) });
    const body = RollbackSlabStageBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: "Invalid rollback payload. Manager approval and reason are required." });
      return;
    }

    const [slab] = await db.select().from(slabsTable).where(eq(slabsTable.id, params.data.id));
    if (!slab) {
      res.status(404).json({ error: "Slab not found" });
      return;
    }
    if (slab.movementStage <= -2) {
      res.status(400).json({ error: "Slab is already at the initial stage (0.0.0)." });
      return;
    }
    if (slab.activeQuoteId != null) {
      res.status(400).json({
        error: "Cannot roll back a slab locked by an active Quote/Invoice. Cancel or close the quote instead.",
      });
      return;
    }

    const prevStage = slab.movementStage - 1;
    const prevDef = getStageDef(prevStage);
    const rbZoneCounts = await getFacilityZoneCounts(
      getTenantOrgId(req),
      req.tenant?.organizationName,
    );
    const den = resolveDenForStage(prevStage, {
      whLocationId: slab.whLocationId ?? 1,
      whSlot: slab.whSlot ?? 0,
      bundleRef: `B${slab.bundleId}`,
      zoneCount: prevDef.phase === 2 ? rbZoneCounts.wh2ZoneCount : rbZoneCounts.wh1ZoneCount,
    });

    const [updated] = await db
      .update(slabsTable)
      .set({
        movementStage: prevStage,
        whId: den.whId,
        whLocationId: den.whLocationId,
        whSlot: den.whSlot,
        denCode: den.denCode,
      })
      .where(eq(slabsTable.id, slab.id))
      .returning();

    await recordMemo({
      entityType: "slab",
      entityId: slab.id,
      entityRef: slab.qbrSlabId,
      fromDen: slab.denCode,
      toDen: den.denCode,
      fromStage: slab.movementStage,
      toStage: prevStage,
      eventLabel: `ROLLBACK → ${prevDef.warehouseEvent}`,
      performedBy: body.data.performedBy,
      managerApprovedBy: body.data.managerApprovedBy,
      isRollback: true,
      notes: body.data.reason,
    });

    const materialMap = updated!.materialOrderRowId == null
      ? new Map<number, MaterialCatalogEntry>()
      : await listMaterialCatalogByOrderRowIds(
          getTenantOrgId(req),
          [updated!.materialOrderRowId],
        );
    res.json(await formatSlab(updated!, undefined, undefined, undefined, materialMap));
  } catch (err) {
    next(err);
  }
});

// --- MOVEMENT MEMOS ---

router.get("/movements", async (req, res, next) => {
  try {
    const parsed = ListMovementMemosQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const orgId = req.tenant!.organizationId;
    const limit = parsed.data.limit ?? 50;
    const rows = parsed.data.slabId
      ? await db
          .select()
          .from(movementMemosTable)
          .where(
            and(
              eq(movementMemosTable.organizationId, orgId),
              eq(movementMemosTable.entityType, "slab"),
              eq(movementMemosTable.entityId, parsed.data.slabId),
            ),
          )
          .orderBy(desc(movementMemosTable.createdAt), desc(movementMemosTable.id))
          .limit(limit)
      : await db
          .select()
          .from(movementMemosTable)
          .where(eq(movementMemosTable.organizationId, orgId))
          .orderBy(desc(movementMemosTable.createdAt), desc(movementMemosTable.id))
          .limit(limit);

    res.json(rows.map(mapMemoRow));
  } catch (err) {
    next(err);
  }
});

export default router;
