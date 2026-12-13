import { and, eq } from "drizzle-orm";
import {
  db,
  birthstonesTable,
  bundlesTable,
  containersTable,
  materialOrdersTable,
  ordersTable,
  physicalContainersTable,
  slabsTable,
  supplierInvoicesTable,
} from "@workspace/db";
import { listMaterialCatalog } from "./material-catalog";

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

export async function loadTenantInventoryRollups(organizationId: number, supplierCode?: string) {
  const [
    orders,
    canonicalMaterialOrders,
    legacyMaterialOrders,
    physicalContainers,
    bundles,
    slabs,
    birthstones,
    invoices,
    catalog,
  ] = await Promise.all([
    db.select().from(ordersTable).where(and(
      eq(ordersTable.organizationId, organizationId),
      eq(ordersTable.status, 1),
    )),
    db.select().from(materialOrdersTable).where(and(
      eq(materialOrdersTable.organizationId, organizationId),
      eq(materialOrdersTable.status, 1),
    )),
    db.select().from(containersTable).where(and(
      eq(containersTable.organizationId, organizationId),
      eq(containersTable.status, 1),
    )),
    db.select().from(physicalContainersTable).where(eq(physicalContainersTable.organizationId, organizationId)),
    db.select().from(bundlesTable).where(and(
      eq(bundlesTable.organizationId, organizationId),
      eq(bundlesTable.status, 1),
    )),
    db.select().from(slabsTable).where(and(
      eq(slabsTable.organizationId, organizationId),
      eq(slabsTable.status, 1),
    )),
    db.select().from(birthstonesTable).where(eq(birthstonesTable.organizationId, organizationId)),
    db.select({
      id: supplierInvoicesTable.id,
      orderId: supplierInvoicesTable.orderId,
    }).from(supplierInvoicesTable).where(eq(supplierInvoicesTable.organizationId, organizationId)),
    listMaterialCatalog(organizationId),
  ]);
  const physicalContainerById = new Map(physicalContainers.map((row) => [row.id, row]));
  const materialByCode = new Map(catalog.map((row) => [row.materialOrderCode, row]));
  const supplierByLegacyRowId = new Map(
    legacyMaterialOrders.map((row) => [
      row.id,
      birthstones.find((stone) => stone.id === row.birthstoneId)?.supplierId ?? null,
    ]),
  );
  const supplierByMaterialOrderId = new Map(
    canonicalMaterialOrders.map((row) => [
      row.id,
      materialByCode.get(row.materialOrderCode)?.stoneSupplierId ?? null,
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
  const supplierByBundleId = new Map(bundles.map((row) => [
    row.id,
    row.materialOrderRowId != null
      ? supplierByMaterialOrderId.get(row.materialOrderRowId) ?? null
      : supplierByLegacyRowId.get(row.containerId) ?? null,
  ]));
  const materialOrderRows = [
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

  return buildInventoryRollups({
    supplierCode,
    orders: orders.map((row) => ({
      id: row.id,
      denCode: row.denCode,
      status: row.status,
      supplierCode: row.supplierCode,
    })),
    materialOrders: materialOrderRows,
    bundles: bundles.map((row) => ({
      id: row.id,
      containerId: row.containerId,
      whId: row.whId,
      status: row.status,
      supplierCode: supplierByBundleId.get(row.id),
    })),
    slabs: slabs.map((row) => ({
      id: row.id,
      whId: row.whId,
      movementStage: row.movementStage,
      status: row.status,
      sqFt: row.slabSqft ?? row.sqFt,
      supplierCode: row.materialOrderRowId != null
        ? supplierByMaterialOrderId.get(row.materialOrderRowId) ?? null
        : supplierByLegacyRowId.get(row.containerId) ?? null,
    })),
  });
}

function roundArea(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 10_000) / 10_000;
}
