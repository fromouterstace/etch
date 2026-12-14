import { and, eq, sql } from "drizzle-orm";
import {
  db,
  birthstonesTable,
  bundlesTable,
  containersTable,
  materialOrderCodesTable,
  materialOrdersTable,
  ordersTable,
  physicalContainersTable,
  slabsTable,
  supplierInvoicesTable,
} from "@workspace/db";

export interface InventoryRollupOrder {
  id: number;
  denCode: string;
  status: number;
  supplierCode?: string | null;
}

export interface InventoryRollupMaterialOrder {
  id: number;
  orderId?: number | null;
  supplierInvoiceId?: number | null;
  containerNumber: string;
  vendorInvoiceNumber: string;
  denCode: string;
  whId: number;
  status: number;
  supplierCode?: string | null;
}

export interface InventoryRollupBundle {
  id: number;
  containerId: number;
  whId: number;
  status: number;
  supplierCode?: string | null;
}

export interface InventoryRollupSlab {
  id: number;
  whId: number;
  movementStage: number;
  status: number;
  sqFt: number;
  supplierCode?: string | null;
}

export interface InventoryRollupInput {
  orders?: InventoryRollupOrder[];
  materialOrders?: InventoryRollupMaterialOrder[];
  bundles?: InventoryRollupBundle[];
  slabs?: InventoryRollupSlab[];
  supplierCode?: string;
}

export interface WarehouseInventoryRollup {
  whId: number;
  physicalOrderCount: number;
  materialOrderCount: number;
  bundleCount: number;
  slabCount: number;
  squareFeet: number;
}

export function getPhysicalContainerNumber(raw: string): string {
  return raw.trim().replace(/-\d+$/, "").replace(/[\s-]/g, "").toUpperCase();
}

function normalizedSupplierCode(value?: string | null): string | null {
  return value?.trim().toUpperCase() || null;
}

function denWarehouseId(denCode: string): number | null {
  const first = denCode.split(".")[0];
  return first && /^\d+$/.test(first) ? Number(first) : null;
}

export function getPhysicalOrderKey(
  material: Pick<
    InventoryRollupMaterialOrder,
    "orderId" | "supplierInvoiceId" | "containerNumber" | "vendorInvoiceNumber"
  >,
): string {
  if (material.orderId != null) return `order:${material.orderId}`;
  if (material.supplierInvoiceId != null) return `invoice:${material.supplierInvoiceId}`;
  const container = getPhysicalContainerNumber(material.containerNumber);
  return `legacy:${container}::${material.vendorInvoiceNumber.trim().toUpperCase()}`;
}

export function buildInventoryRollups(input: InventoryRollupInput) {
  const wantedSuppliers = new Set(
    (input.supplierCode ?? "")
      .split(",")
      .map((code) => normalizedSupplierCode(code))
      .filter((code): code is string => Boolean(code)),
  );
  const matchesSupplier = (code?: string | null) =>
    wantedSuppliers.size === 0 || wantedSuppliers.has(normalizedSupplierCode(code) ?? "");
  const orders = (input.orders ?? []).filter((row) => row.status === 1 && matchesSupplier(row.supplierCode));
  const materials = (input.materialOrders ?? []).filter((row) => row.status === 1 && matchesSupplier(row.supplierCode));
  const bundles = (input.bundles ?? []).filter((row) => row.status === 1 && matchesSupplier(row.supplierCode));
  const slabs = (input.slabs ?? []).filter((row) => row.status === 1 && matchesSupplier(row.supplierCode));
  const warehouses: WarehouseInventoryRollup[] = [0, 1, 2, 3].map((whId) => ({
    whId,
    physicalOrderCount: 0,
    materialOrderCount: materials.filter((row) => row.whId === whId).length,
    bundleCount: bundles.filter((row) => row.whId === whId).length,
    slabCount: slabs.filter((row) => row.whId === whId).length,
    squareFeet: roundArea(slabs.filter((row) => row.whId === whId).reduce((sum, row) => sum + row.sqFt, 0)),
  }));
  const warehouseById = new Map(warehouses.map((row) => [row.whId, row]));
  const physicalOrderKeys = new Set<string>();
  const materialWarehouseByOrderKey = new Map<string, number>();
  for (const material of materials) {
    const key = getPhysicalOrderKey(material);
    if (!materialWarehouseByOrderKey.has(key)) materialWarehouseByOrderKey.set(key, material.whId);
  }

  for (const order of orders) {
    const key = `order:${order.id}`;
    physicalOrderKeys.add(key);
    const whId = materialWarehouseByOrderKey.get(key) ?? denWarehouseId(order.denCode);
    if (whId != null) {
      const warehouse = warehouseById.get(whId);
      if (warehouse) warehouse.physicalOrderCount += 1;
    }
  }
  for (const material of materials) {
    const key = getPhysicalOrderKey(material);
    if (physicalOrderKeys.has(key)) continue;
    physicalOrderKeys.add(key);
    const warehouse = warehouseById.get(material.whId);
    if (warehouse) warehouse.physicalOrderCount += 1;
  }

  return {
    totalOrders: physicalOrderKeys.size,
    totalMaterialOrders: materials.length,
    totalBundles: bundles.length,
    totalSlabs: slabs.length,
    totalSquareFeet: roundArea(slabs.reduce((sum, row) => sum + row.sqFt, 0)),
    byWarehouse: warehouses,
    byStage: Array.from(
      slabs.reduce((counts, row) => counts.set(row.movementStage, (counts.get(row.movementStage) ?? 0) + 1), new Map<number, number>()),
      ([stage, count]) => ({ stage, count }),
    ).sort((left, right) => left.stage - right.stage),
  };
}

type BundleRollupAggRow = {
  whId: number;
  materialOrderRowId: number | null;
  containerId: number;
  bundleCount: number;
};

type SlabRollupAggRow = {
  whId: number;
  movementStage: number;
  materialOrderRowId: number | null;
  containerId: number;
  slabCount: number;
  squareFeet: number;
};

function queryBundleRollupAggs(organizationId: number, hasSupplierFilter: boolean) {
  if (hasSupplierFilter) {
    return db
      .select({
        whId: bundlesTable.whId,
        materialOrderRowId: bundlesTable.materialOrderRowId,
        containerId: bundlesTable.containerId,
        bundleCount: sql<number>`count(*)::int`,
      })
      .from(bundlesTable)
      .where(and(eq(bundlesTable.organizationId, organizationId), eq(bundlesTable.status, 1)))
      .groupBy(bundlesTable.whId, bundlesTable.materialOrderRowId, bundlesTable.containerId);
  }
  return db
    .select({
      whId: bundlesTable.whId,
      materialOrderRowId: sql<number | null>`null`,
      containerId: sql<number>`0`,
      bundleCount: sql<number>`count(*)::int`,
    })
    .from(bundlesTable)
    .where(and(eq(bundlesTable.organizationId, organizationId), eq(bundlesTable.status, 1)))
    .groupBy(bundlesTable.whId);
}

function querySlabRollupAggs(organizationId: number, hasSupplierFilter: boolean) {
  if (hasSupplierFilter) {
    return db
      .select({
        whId: slabsTable.whId,
        movementStage: slabsTable.movementStage,
        materialOrderRowId: slabsTable.materialOrderRowId,
        containerId: slabsTable.containerId,
        slabCount: sql<number>`count(*)::int`,
        squareFeet: sql<number>`coalesce(sum(coalesce(${slabsTable.slabSqft}, ${slabsTable.sqFt})), 0)::double precision`,
      })
      .from(slabsTable)
      .where(and(eq(slabsTable.organizationId, organizationId), eq(slabsTable.status, 1)))
      .groupBy(
        slabsTable.whId,
        slabsTable.movementStage,
        slabsTable.materialOrderRowId,
        slabsTable.containerId,
      );
  }
  return db
    .select({
      whId: slabsTable.whId,
      movementStage: slabsTable.movementStage,
      materialOrderRowId: sql<number | null>`null`,
      containerId: sql<number>`0`,
      slabCount: sql<number>`count(*)::int`,
      squareFeet: sql<number>`coalesce(sum(coalesce(${slabsTable.slabSqft}, ${slabsTable.sqFt})), 0)::double precision`,
    })
    .from(slabsTable)
    .where(and(eq(slabsTable.organizationId, organizationId), eq(slabsTable.status, 1)))
    .groupBy(slabsTable.whId, slabsTable.movementStage);
}

function resolveAggSupplier(
  row: { materialOrderRowId: number | null; containerId: number },
  supplierByMaterialOrderId: Map<number, string | null>,
  supplierByLegacyRowId: Map<number, string | null>,
): string | null {
  return row.materialOrderRowId != null
    ? (supplierByMaterialOrderId.get(row.materialOrderRowId) ?? null)
    : (supplierByLegacyRowId.get(row.containerId) ?? null);
}

function mergeSqlRollupAggs(input: {
  baseRollups: ReturnType<typeof buildInventoryRollups>;
  bundleAggs: BundleRollupAggRow[];
  slabAggs: SlabRollupAggRow[];
  hasSupplierFilter: boolean;
  matchesSupplier: (code?: string | null) => boolean;
  supplierByMaterialOrderId: Map<number, string | null>;
  supplierByLegacyRowId: Map<number, string | null>;
}) {
  const warehouseById = new Map(input.baseRollups.byWarehouse.map((row) => [row.whId, row]));
  let totalBundles = 0;
  for (const row of input.bundleAggs) {
    if (
      input.hasSupplierFilter &&
      !input.matchesSupplier(
        resolveAggSupplier(row, input.supplierByMaterialOrderId, input.supplierByLegacyRowId),
      )
    ) {
      continue;
    }
    const count = Number(row.bundleCount ?? 0);
    totalBundles += count;
    const wh = warehouseById.get(row.whId);
    if (wh) wh.bundleCount += count;
  }

  let totalSlabs = 0;
  let totalSquareFeet = 0;
  const stageCounts = new Map<number, number>();
  for (const row of input.slabAggs) {
    if (
      input.hasSupplierFilter &&
      !input.matchesSupplier(
        resolveAggSupplier(row, input.supplierByMaterialOrderId, input.supplierByLegacyRowId),
      )
    ) {
      continue;
    }
    const count = Number(row.slabCount ?? 0);
    const area = Number(row.squareFeet ?? 0);
    totalSlabs += count;
    totalSquareFeet += area;
    stageCounts.set(row.movementStage, (stageCounts.get(row.movementStage) ?? 0) + count);
    const wh = warehouseById.get(row.whId);
    if (wh) {
      wh.slabCount += count;
      wh.squareFeet = roundArea(wh.squareFeet + area);
    }
  }

  return {
    ...input.baseRollups,
    totalBundles,
    totalSlabs,
    totalSquareFeet: roundArea(totalSquareFeet),
    byStage: Array.from(stageCounts, ([stage, count]) => ({ stage, count })).sort(
      (left, right) => left.stage - right.stage,
    ),
  };
}

export async function loadTenantInventoryRollups(organizationId: number, supplierCode?: string) {
  const wantedSuppliers = new Set(
    (supplierCode ?? "")
      .split(",")
      .map((code) => normalizedSupplierCode(code))
      .filter((code): code is string => Boolean(code)),
  );
  const hasSupplierFilter = wantedSuppliers.size > 0;
  const matchesSupplier = (code?: string | null) =>
    !hasSupplierFilter || wantedSuppliers.has(normalizedSupplierCode(code) ?? "");

  const [
    orders,
    canonicalMaterialOrders,
    legacyMaterialOrders,
    physicalContainers,
    bundleAggs,
    slabAggs,
    birthstones,
    invoices,
    materialOrderCodes,
  ] = await Promise.all([
    db
      .select({
        id: ordersTable.id,
        denCode: ordersTable.denCode,
        status: ordersTable.status,
        supplierCode: ordersTable.supplierCode,
      })
      .from(ordersTable)
      .where(and(eq(ordersTable.organizationId, organizationId), eq(ordersTable.status, 1))),
    db
      .select({
        id: materialOrdersTable.id,
        orderRowId: materialOrdersTable.orderRowId,
        physicalContainerRowId: materialOrdersTable.physicalContainerRowId,
        legacyContainerRowId: materialOrdersTable.legacyContainerRowId,
        materialOrderId: materialOrdersTable.materialOrderId,
        materialOrderCode: materialOrdersTable.materialOrderCode,
        status: materialOrdersTable.status,
      })
      .from(materialOrdersTable)
      .where(and(eq(materialOrdersTable.organizationId, organizationId), eq(materialOrdersTable.status, 1))),
    db
      .select({
        id: containersTable.id,
        orderId: containersTable.orderId,
        supplierInvoiceId: containersTable.supplierInvoiceId,
        containerNumber: containersTable.containerNumber,
        vendorInvoiceNumber: containersTable.vendorInvoiceNumber,
        denCode: containersTable.denCode,
        whId: containersTable.whId,
        status: containersTable.status,
        birthstoneId: containersTable.birthstoneId,
      })
      .from(containersTable)
      .where(and(eq(containersTable.organizationId, organizationId), eq(containersTable.status, 1))),
    db
      .select({
        id: physicalContainersTable.id,
        containerId: physicalContainersTable.containerId,
        vendorInvoiceNumber: physicalContainersTable.vendorInvoiceNumber,
        denCode: physicalContainersTable.denCode,
      })
      .from(physicalContainersTable)
      .where(eq(physicalContainersTable.organizationId, organizationId)),
    queryBundleRollupAggs(organizationId, hasSupplierFilter),
    querySlabRollupAggs(organizationId, hasSupplierFilter),
    db
      .select({
        id: birthstonesTable.id,
        supplierId: birthstonesTable.supplierId,
      })
      .from(birthstonesTable)
      .where(eq(birthstonesTable.organizationId, organizationId)),
    db
      .select({
        id: supplierInvoicesTable.id,
        orderId: supplierInvoicesTable.orderId,
      })
      .from(supplierInvoicesTable)
      .where(eq(supplierInvoicesTable.organizationId, organizationId)),
    db
      .select({
        materialOrderCode: materialOrderCodesTable.materialOrderCode,
        stoneSupplierId: materialOrderCodesTable.stoneSupplierId,
      })
      .from(materialOrderCodesTable)
      .where(eq(materialOrderCodesTable.organizationId, organizationId)),
  ]);

  const physicalContainerById = new Map(physicalContainers.map((row) => [row.id, row]));
  const supplierByOrderCode = new Map(
    materialOrderCodes.map((row) => [row.materialOrderCode, row.stoneSupplierId]),
  );
  const birthstoneSupplierById = new Map(
    birthstones.map((stone) => [stone.id, stone.supplierId]),
  );
  const supplierByLegacyRowId = new Map(
    legacyMaterialOrders.map((row) => [
      row.id,
      birthstoneSupplierById.get(row.birthstoneId) ?? null,
    ]),
  );
  const supplierByMaterialOrderId = new Map(
    canonicalMaterialOrders.map((row) => [
      row.id,
      supplierByOrderCode.get(row.materialOrderCode) ?? null,
    ]),
  );
  const canonicalByLegacyRowId = new Map(
    canonicalMaterialOrders
      .filter((row) => row.legacyContainerRowId != null)
      .map((row) => [row.legacyContainerRowId!, row]),
  );
  const legacyOnlyMaterialOrders = legacyMaterialOrders.filter(
    (row) => !canonicalByLegacyRowId.has(row.id),
  );
  const orderIdByInvoiceId = new Map(invoices.map((row) => [row.id, row.orderId]));

  const materialOrderRows: InventoryRollupMaterialOrder[] = [
    ...canonicalMaterialOrders.map((row) => {
      const physicalContainer = row.physicalContainerRowId == null
        ? undefined
        : physicalContainerById.get(row.physicalContainerRowId);
      const denCode = physicalContainer?.denCode ?? "0.0.0";
      return {
        id: row.id,
        orderId: row.orderRowId,
        supplierInvoiceId: null,
        containerNumber: physicalContainer?.containerId ?? row.materialOrderId,
        vendorInvoiceNumber: physicalContainer?.vendorInvoiceNumber ?? "",
        denCode,
        whId: Number(denCode.split(".")[0]) || 0,
        status: row.status,
        supplierCode: supplierByMaterialOrderId.get(row.id) ?? null,
      };
    }),
    ...legacyOnlyMaterialOrders.map((row) => ({
      id: row.id,
      orderId: row.orderId ?? orderIdByInvoiceId.get(row.supplierInvoiceId ?? -1) ?? null,
      supplierInvoiceId: row.supplierInvoiceId,
      containerNumber: row.containerNumber,
      vendorInvoiceNumber: row.vendorInvoiceNumber,
      denCode: row.denCode,
      whId: row.whId,
      status: row.status,
      supplierCode: supplierByLegacyRowId.get(row.id) ?? null,
    })),
  ];

  const baseRollups = buildInventoryRollups({
    supplierCode,
    orders,
    materialOrders: materialOrderRows,
    bundles: [],
    slabs: [],
  });

  return mergeSqlRollupAggs({
    baseRollups,
    bundleAggs,
    slabAggs,
    hasSupplierFilter,
    matchesSupplier,
    supplierByMaterialOrderId,
    supplierByLegacyRowId,
  });
}

function roundArea(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 10_000) / 10_000;
}
