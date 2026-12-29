import { and, desc, eq } from "drizzle-orm";
import {
  bundlesTable,
  cogsEntriesTable,
  containersTable,
  costAllocationSettingsTable,
  db,
  materialOrdersTable,
  ordersTable,
  pricingVariancesTable,
  salesInvoicesTable,
  shipmentDocumentsTable,
  slabsTable,
  stoneClassesTable,
  stoneClassDensityOverridesTable,
  supplierInvoiceItemsTable,
  supplierInvoiceMatchesTable,
  supplierInvoicesTable,
  supplierPackingListItemsTable,
  supplierPackingListsTable,
  suppliersTable,
  type CostSplitMethod,
  type CostSplitType,
} from "@workspace/db";
import {
  allocateOrderLandedCosts,
  computeAgingBuckets,
  DEFAULT_COST_SPLIT_SETTINGS,
  DEFAULT_STONE_DENSITY_KG_PER_M3,
  evaluatePriceVariance,
  evaluateThreeWayMatch,
  type OrderCostBucketsCents,
  type SlabLandedAllocation,
} from "./payments-finance-domain";
import { reconcileLandedCost } from "./shipment-documents-domain";
import { loadOrderCostBasisForInvoice } from "../routes/finance-costing";

function normContainer(value: string | null | undefined): string {
  return (value ?? "").replace(/[\s-]/g, "").toUpperCase();
}

export interface DateSupplierFilter {
  from: Date | null;
  to: Date | null;
  supplierCode: string | null;
}

export function parseDateSupplierFilter(query: Record<string, unknown>): DateSupplierFilter {
  const fromRaw = typeof query.from === "string" && query.from.trim() ? new Date(query.from.trim()) : null;
  const toRaw = typeof query.to === "string" && query.to.trim() ? new Date(query.to.trim()) : null;
  const from = fromRaw && Number.isFinite(fromRaw.getTime()) ? fromRaw : null;
  const to = toRaw && Number.isFinite(toRaw.getTime()) ? toRaw : null;
  if (to) to.setHours(23, 59, 59, 999);
  const supplierCode =
    typeof query.supplier === "string" && query.supplier.trim() && query.supplier.trim() !== "all"
      ? query.supplier.trim().toUpperCase()
      : null;
  return { from, to, supplierCode };
}

function inDateRange(d: Date | string | null | undefined, filter: DateSupplierFilter): boolean {
  if (!filter.from && !filter.to) return true;
  if (!d) return false;
  const dt = d instanceof Date ? d : new Date(d);
  if (!Number.isFinite(dt.getTime())) return false;
  if (filter.from && dt < filter.from) return false;
  if (filter.to && dt > filter.to) return false;
  return true;
}

function toCents(val: string | number | null | undefined): number {
  const n = Number(val ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

export async function loadTenantSplitSettings(orgId: number): Promise<Record<CostSplitType, CostSplitMethod>> {
  const rows = await db
    .select({ costType: costAllocationSettingsTable.costType, splitBy: costAllocationSettingsTable.splitBy })
    .from(costAllocationSettingsTable)
    .where(eq(costAllocationSettingsTable.organizationId, orgId));
  const settings: Record<CostSplitType, CostSplitMethod> = { ...DEFAULT_COST_SPLIT_SETTINGS };
  for (const r of rows) {
    settings[r.costType] = r.splitBy;
  }
  return settings;
}

export async function loadTenantStoneDensities(orgId: number) {
  const [classes, overrides] = await Promise.all([
    db
      .select({
        stoneClassId: stoneClassesTable.stoneClassId,
        name: stoneClassesTable.name,
        densityKgPerM3: stoneClassesTable.densityKgPerM3,
      })
      .from(stoneClassesTable),
    db
      .select({
        stoneClassId: stoneClassDensityOverridesTable.stoneClassId,
        densityKgPerM3: stoneClassDensityOverridesTable.densityKgPerM3,
      })
      .from(stoneClassDensityOverridesTable)
      .where(eq(stoneClassDensityOverridesTable.organizationId, orgId)),
  ]);
  const overrideMap = new Map(overrides.map((o) => [o.stoneClassId, Number(o.densityKgPerM3)]));
  return classes.map((c) => {
    const override = overrideMap.get(c.stoneClassId);
    const defaultDensity = Number(c.densityKgPerM3 ?? DEFAULT_STONE_DENSITY_KG_PER_M3);
    return {
      stoneClassId: c.stoneClassId,
      name: c.name,
      defaultDensityKgPerM3: defaultDensity,
      densityKgPerM3: override ?? defaultDensity,
      isOverridden: override != null,
    };
  });
}

export interface OrderTrueCostRow {
  supplierInvoiceId: number;
  orderCode: string;
  invoiceNumber: string;
  invoiceDate: string | null;
  supplierCode: string;
  supplierName: string;
  costs: OrderCostBucketsCents;
  totalLandedCents: number;
  totalSqft: number;
  totalWeightKg: number;
  landedCostPerSqftCents: number;
  hasEstimatedWeights: boolean;
  slabs: SlabLandedAllocation[];
}

function pushMapList<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key) ?? [];
  list.push(value);
  map.set(key, list);
}

function buildTrueCostIndexes(data: {
  orders: Array<typeof ordersTable.$inferSelect>;
  containers: Array<typeof containersTable.$inferSelect>;
  materialOrders: Array<typeof materialOrdersTable.$inferSelect>;
  bundles: Array<typeof bundlesTable.$inferSelect>;
  slabs: Array<typeof slabsTable.$inferSelect>;
  plItems: Array<typeof supplierPackingListItemsTable.$inferSelect>;
}) {
  const plBySlabId = new Map(data.plItems.map((p) => [p.slabId, p]));
  const orderById = new Map(data.orders.map((o) => [o.id, o]));
  const containerByInvoiceId = new Map<number, typeof data.containers>();
  for (const c of data.containers) {
    if (c.supplierInvoiceId) pushMapList(containerByInvoiceId, c.supplierInvoiceId, c);
  }
  const moIdsByInvoiceId = new Map<number, Set<number>>();
  for (const mo of data.materialOrders) {
    if (!mo.supplierInvoiceId) continue;
    const set = moIdsByInvoiceId.get(mo.supplierInvoiceId) ?? new Set<number>();
    set.add(mo.id);
    moIdsByInvoiceId.set(mo.supplierInvoiceId, set);
  }
  const bundlesByContainerId = new Map<number, typeof data.bundles>();
  const bundlesByMoId = new Map<number, typeof data.bundles>();
  for (const b of data.bundles) {
    if (b.containerId) pushMapList(bundlesByContainerId, b.containerId, b);
    if (b.materialOrderRowId) pushMapList(bundlesByMoId, b.materialOrderRowId, b);
  }
  const slabsByBundleId = new Map<number, typeof data.slabs>();
  for (const s of data.slabs) {
    pushMapList(slabsByBundleId, s.bundleId, s);
  }
  return {
    plBySlabId,
    orderById,
    containerByInvoiceId,
    moIdsByInvoiceId,
    bundlesByContainerId,
    bundlesByMoId,
    slabsByBundleId,
  };
}

function collectInvoiceBundles(
  invId: number,
  invContainers: Array<typeof containersTable.$inferSelect>,
  moIdsByInvoiceId: Map<number, Set<number>>,
  bundlesByMoId: Map<number, Array<typeof bundlesTable.$inferSelect>>,
  bundlesByContainerId: Map<number, Array<typeof bundlesTable.$inferSelect>>,
) {
  const bundleMap = new Map<number, typeof bundlesTable.$inferSelect>();
  for (const moId of moIdsByInvoiceId.get(invId) ?? []) {
    for (const b of bundlesByMoId.get(moId) ?? []) bundleMap.set(b.id, b);
  }
  for (const c of invContainers) {
    for (const b of bundlesByContainerId.get(c.id) ?? []) bundleMap.set(b.id, b);
  }
  return [...bundleMap.values()];
}

function buildSlabLandedInputs(
  invSlabs: Array<typeof slabsTable.$inferSelect>,
  plBySlabId: Map<number, typeof supplierPackingListItemsTable.$inferSelect>,
  densityByClassId: Map<string, number>,
) {
  return invSlabs.map((s) => {
    const pl = plBySlabId.get(s.id);
    const parts = s.qbrSlabId.split(".");
    const thicknessCm = Number(parts[1]) || 3;
    const classCode = (parts[2]?.slice(3, 6) ?? "").toUpperCase();
    const density = densityByClassId.get(classCode) ?? DEFAULT_STONE_DENSITY_KG_PER_M3;
    return {
      slabId: s.id,
      qbrSlabId: s.qbrSlabId,
      bundleId: s.bundleId,
      sqft: Number(s.slabSqft ?? s.sqFt ?? 0),
      actualWeightKg: pl?.slabGrossKg ?? pl?.slabNetKg ?? null,
      lengthIn: s.lengthIn,
      widthIn: s.widthIn,
      thicknessCm,
      densityKgPerM3: density,
    };
  });
}

function resolvePrimaryOrder(
  inv: typeof supplierInvoicesTable.$inferSelect,
  invContainers: Array<typeof containersTable.$inferSelect>,
  orderById: Map<number, typeof ordersTable.$inferSelect>,
) {
  if (inv.orderId) return orderById.get(inv.orderId) ?? null;
  const containerOrderId = invContainers[0]?.orderId;
  return containerOrderId ? orderById.get(containerOrderId) ?? null : null;
}

function buildOrderCostBuckets(
  inv: typeof supplierInvoicesTable.$inferSelect,
  reconciled: { customsDutyUsd: number; freightLogisticsUsd: number },
  fobUsd: number,
): OrderCostBucketsCents {
  return {
    supplier_invoice: toCents(fobUsd),
    duty: toCents(reconciled.customsDutyUsd),
    customs: 0,
    brokerage: 0,
    ocean_freight: toCents(reconciled.freightLogisticsUsd) + toCents(inv.freight),
    drayage: 0,
    trucking: toCents(inv.inlandFreight),
    delivery: 0,
  };
}

function resolveInvoiceSupplierName(
  inv: typeof supplierInvoicesTable.$inferSelect,
  supplierByCode: Map<string, string>,
): { supplierCode: string; supplierName: string } {
  const supplierCode = (inv.supplierCode ?? "").toUpperCase();
  const supplierName = supplierByCode.get(supplierCode) || inv.supplierName || supplierCode;
  return { supplierCode, supplierName };
}

function resolveInvoiceOrderCode(
  inv: typeof supplierInvoicesTable.$inferSelect,
  primaryOrder: typeof ordersTable.$inferSelect | null,
  invContainers: Array<typeof containersTable.$inferSelect>,
): string {
  return inv.orderCode || primaryOrder?.orderCode || invContainers[0]?.containerNumber || inv.vendorInvoiceNumber;
}

function buildOrderTrueCostRow(
  inv: typeof supplierInvoicesTable.$inferSelect,
  indexes: ReturnType<typeof buildTrueCostIndexes>,
  docs: Array<typeof shipmentDocumentsTable.$inferSelect>,
  densityByClassId: Map<string, number>,
  supplierByCode: Map<string, string>,
  splitSettings: Record<CostSplitType, CostSplitMethod>,
): OrderTrueCostRow {
  const invContainers = indexes.containerByInvoiceId.get(inv.id) ?? [];
  const normalizedInvContainer = normContainer(inv.containerNumber);
  const containerNums = new Set([
    ...invContainers.map((c) => normContainer(c.containerNumber)),
    ...(normalizedInvContainer ? [normalizedInvContainer] : []),
  ]);
  const invBundles = collectInvoiceBundles(
    inv.id,
    invContainers,
    indexes.moIdsByInvoiceId,
    indexes.bundlesByMoId,
    indexes.bundlesByContainerId,
  );
  const invSlabs = invBundles.flatMap((b) => indexes.slabsByBundleId.get(b.id) ?? []);
  const primaryOrder = resolvePrimaryOrder(inv, invContainers, indexes.orderById);
  const relatedDocs = docs.filter(
    (d) =>
      (inv.orderId != null && d.orderId === inv.orderId) ||
      (primaryOrder != null && d.orderId === primaryOrder.id) ||
      (d.containerNumber != null && containerNums.has(normContainer(d.containerNumber))),
  );

  const fobUsd = Number(inv.totalFob ?? inv.subtotal ?? inv.paymentAmount ?? 0);
  const totalSlabSqft = invSlabs.reduce((s, sl) => s + Number(sl.slabSqft ?? sl.sqFt ?? 0), 0);
  const reconciled = reconcileLandedCost(relatedDocs, fobUsd, totalSlabSqft);
  const costs = buildOrderCostBuckets(inv, reconciled, fobUsd);
  const allocated = allocateOrderLandedCosts({
    slabs: buildSlabLandedInputs(invSlabs, indexes.plBySlabId, densityByClassId),
    costs,
    splitSettings,
  });

  const { supplierCode, supplierName } = resolveInvoiceSupplierName(inv, supplierByCode);
  const orderCode = resolveInvoiceOrderCode(inv, primaryOrder, invContainers);
  const landedCostPerSqftCents =
    allocated.totals.totalSqft > 0
      ? Math.round(allocated.totals.totalLandedCents / allocated.totals.totalSqft)
      : 0;
  return {
    supplierInvoiceId: inv.id,
    orderCode,
    invoiceNumber: inv.vendorInvoiceNumber,
    invoiceDate: inv.invoiceDate || inv.createdAt.toISOString().slice(0, 10),
    supplierCode,
    supplierName,
    costs,
    totalLandedCents: allocated.totals.totalLandedCents,
    totalSqft: allocated.totals.totalSqft,
    totalWeightKg: allocated.totals.totalWeightKg,
    landedCostPerSqftCents,
    hasEstimatedWeights: allocated.totals.hasEstimatedWeights,
    slabs: allocated.slabs,
  };
}

export async function buildTrueCostReport(orgId: number, filter: DateSupplierFilter) {
  const [splitSettings, densities, invoices, allSuppliers, cogsRows, salesInvRows] = await Promise.all([
    loadTenantSplitSettings(orgId),
    loadTenantStoneDensities(orgId),
    db
      .select()
      .from(supplierInvoicesTable)
      .where(eq(supplierInvoicesTable.organizationId, orgId))
      .orderBy(desc(supplierInvoicesTable.createdAt)),
    db.select().from(suppliersTable).where(eq(suppliersTable.organizationId, orgId)),
    db.select().from(cogsEntriesTable).where(eq(cogsEntriesTable.organizationId, orgId)),
    db.select().from(salesInvoicesTable).where(eq(salesInvoicesTable.organizationId, orgId)),
  ]);

  const supplierByCode = new Map(allSuppliers.map((s) => [s.supplierCode.toUpperCase(), s.name]));
  const densityByClassId = new Map(densities.map((d) => [d.stoneClassId.toUpperCase(), d.densityKgPerM3]));

  const filteredInvoices = invoices.filter((inv) => {
    const code = (inv.supplierCode ?? "").toUpperCase();
    if (filter.supplierCode && code !== filter.supplierCode) return false;
    return inDateRange(inv.invoiceDate ?? inv.createdAt, filter);
  });

  const [orders, containers, materialOrders, bundles, slabs, plItems, docs] =
    filteredInvoices.length > 0
      ? await Promise.all([
          db.select().from(ordersTable).where(eq(ordersTable.organizationId, orgId)),
          db.select().from(containersTable).where(eq(containersTable.organizationId, orgId)),
          db
            .select()
            .from(materialOrdersTable)
            .where(and(eq(materialOrdersTable.organizationId, orgId), eq(materialOrdersTable.status, 1))),
          db.select().from(bundlesTable).where(and(eq(bundlesTable.organizationId, orgId), eq(bundlesTable.status, 1))),
          db.select().from(slabsTable).where(and(eq(slabsTable.organizationId, orgId), eq(slabsTable.status, 1))),
          db.select().from(supplierPackingListItemsTable).where(eq(supplierPackingListItemsTable.organizationId, orgId)),
          db
            .select()
            .from(shipmentDocumentsTable)
            .where(and(eq(shipmentDocumentsTable.organizationId, orgId), eq(shipmentDocumentsTable.status, 1))),
        ])
      : [[], [], [], [], [], [], []];

  const indexes = buildTrueCostIndexes({ orders, containers, materialOrders, bundles, slabs, plItems });
  const orderRows = filteredInvoices.map((inv) =>
    buildOrderTrueCostRow(inv, indexes, docs, densityByClassId, supplierByCode, splitSettings),
  );

  const landedSpendCents = orderRows.reduce((s, r) => s + r.totalLandedCents, 0);
  const supplierSpendCents = orderRows.reduce((s, r) => s + r.costs.supplier_invoice, 0);
  const totalSqft = orderRows.reduce((s, r) => s + r.totalSqft, 0);
  const avgLandedCostPerSqftCents = totalSqft > 0 ? Math.round(landedSpendCents / totalSqft) : 0;
  const landedUpliftPct =
    supplierSpendCents > 0
      ? Math.round(((landedSpendCents - supplierSpendCents) / supplierSpendCents) * 10000) / 100
      : 0;

  const periodCogs = cogsRows.filter((c) => inDateRange(c.recognizedAt, filter));
  const periodCogsCents = periodCogs.reduce((s, c) => s + Number(c.costCents), 0);
  const periodRevenueFromCogs = periodCogs.reduce((s, c) => s + Number(c.revenueCents), 0);
  const paidSalesRevenueCents = salesInvRows
    .filter((si) => si.status === "paid" && inDateRange(si.paidAt ?? si.createdAt, filter))
    .reduce((s, si) => s + toCents(si.subtotal - si.discountTotal), 0);
  const periodRevenueCents = periodRevenueFromCogs > 0 ? periodRevenueFromCogs : paidSalesRevenueCents;
  const periodGrossProfitCents = periodRevenueCents - periodCogsCents;
  const grossMarginPct =
    periodRevenueCents > 0 ? Math.round((periodGrossProfitCents / periodRevenueCents) * 10000) / 100 : 0;

  return {
    kpis: {
      landedSpendCents,
      supplierSpendCents,
      avgLandedCostPerSqftCents,
      landedUpliftPct,
      grossMarginPct,
      periodCogsCents,
      periodRevenueCents,
      periodGrossProfitCents,
    },
    orders: orderRows,
    splitSettings,
    densities,
    suppliers: allSuppliers.map((s) => ({ code: s.supplierCode.toUpperCase(), name: s.name })),
  };
}

async function syncInvoicePurchasePriceVariances(
  orgId: number,
  inv: typeof supplierInvoicesTable.$inferSelect,
): Promise<boolean> {
  const basis = await loadOrderCostBasisForInvoice(orgId, inv.id);
  if (!basis || basis.order.proformaCost <= 0) return false;
  const nonZeroLines = basis.materialOrders.filter((mo) => Math.round(mo.purchasePriceVariance * 100) !== 0);
  if (nonZeroLines.length === 0) return false;
  const createdAt = inv.invoiceDate ? new Date(`${inv.invoiceDate}T00:00:00Z`) : inv.createdAt;
  const safeCreatedAt = Number.isFinite(createdAt.getTime()) ? createdAt : new Date();
  let inserted = false;
  for (const mo of nonZeroLines) {
    const expectedCents = toCents(mo.proformaCost);
    const actualCents = toCents(mo.fobCost);
    const { varianceCents } = evaluatePriceVariance({ expectedCents, actualCents });
    if (varianceCents === 0) continue;
    await db.insert(pricingVariancesTable).values({
      organizationId: orgId,
      varianceType: "purchase_price",
      baselineSource: "po_price",
      supplierInvoiceId: inv.id,
      expectedCents,
      actualCents,
      varianceCents,
      status: "open",
      recordedBy: "system",
      notes: `${mo.materialOrderCode} — ${mo.productDescription}`,
      createdAt: safeCreatedAt,
    });
    inserted = true;
  }
  return inserted;
}

async function syncMissingPurchasePriceVariances(
  orgId: number,
  invoices: Array<typeof supplierInvoicesTable.$inferSelect>,
  existingVariances: Array<typeof pricingVariancesTable.$inferSelect>,
): Promise<boolean> {
  const syncedInvoiceIds = new Set(
    existingVariances.map((v) => v.supplierInvoiceId).filter((id): id is number => id != null),
  );
  let insertedAny = false;
  for (const inv of invoices) {
    if (syncedInvoiceIds.has(inv.id)) continue;
    if (await syncInvoicePurchasePriceVariances(orgId, inv)) insertedAny = true;
  }
  return insertedAny;
}

function resolveVarianceSupplierMeta(
  inv: typeof supplierInvoicesTable.$inferSelect | null,
  supplierByCode: Map<string, string>,
) {
  if (!inv) {
    return { supplierCode: "—", supplierName: "—", purchaseOrder: "—", invoiceNumber: "—" };
  }
  const supCode = (inv.supplierCode ?? "").toUpperCase();
  return {
    supplierCode: supCode || "—",
    supplierName: supCode ? supplierByCode.get(supCode) ?? inv.supplierName ?? supCode : "—",
    purchaseOrder: inv.orderCode ?? inv.vendorInvoiceNumber,
    invoiceNumber: inv.vendorInvoiceNumber,
  };
}

function formatVarianceRow(
  v: typeof pricingVariancesTable.$inferSelect,
  invById: Map<number, typeof supplierInvoicesTable.$inferSelect>,
  supplierByCode: Map<string, string>,
) {
  const inv = v.supplierInvoiceId ? invById.get(v.supplierInvoiceId) ?? null : null;
  const meta = resolveVarianceSupplierMeta(inv, supplierByCode);
  return {
    id: v.id,
    date: inv?.invoiceDate ?? v.createdAt.toISOString().slice(0, 10),
    ...meta,
    item: v.notes ?? `${v.varianceType} (${v.baselineSource})`,
    expectedCents: Number(v.expectedCents),
    actualCents: Number(v.actualCents),
    differenceCents: Number(v.varianceCents),
    status: v.status,
    resolutionNote: v.resolutionNote,
    resolvedBy: v.resolvedBy,
    resolvedAt: v.resolvedAt,
    varianceType: v.varianceType,
  };
}

type ThreeWayMatchContext = {
  containers: Array<typeof containersTable.$inferSelect>;
  materialOrders: Array<typeof materialOrdersTable.$inferSelect>;
  bundles: Array<typeof bundlesTable.$inferSelect>;
  slabs: Array<typeof slabsTable.$inferSelect>;
  packingLists: Array<typeof supplierPackingListsTable.$inferSelect>;
  items: Array<typeof supplierInvoiceItemsTable.$inferSelect>;
  docs: Array<typeof shipmentDocumentsTable.$inferSelect>;
  matchByInvId: Map<number, typeof supplierInvoiceMatchesTable.$inferSelect>;
  supplierByCode: Map<string, string>;
};

function gatherInvoiceMatchEvidence(
  inv: typeof supplierInvoicesTable.$inferSelect,
  ctx: ThreeWayMatchContext,
) {
  const invContainers = ctx.containers.filter((c) => c.supplierInvoiceId === inv.id);
  const containerIds = new Set(invContainers.map((c) => c.id));
  const invMoIds = new Set(ctx.materialOrders.filter((m) => m.supplierInvoiceId === inv.id).map((m) => m.id));
  const normalizedInvContainer = normContainer(inv.containerNumber);
  const containerNums = new Set([
    ...invContainers.map((c) => normContainer(c.containerNumber)),
    ...(normalizedInvContainer ? [normalizedInvContainer] : []),
  ]);
  const invBundles = ctx.bundles.filter(
    (b) =>
      (b.containerId != null && containerIds.has(b.containerId)) ||
      (b.materialOrderRowId != null && invMoIds.has(b.materialOrderRowId)),
  );
  const bundleIds = new Set(invBundles.map((b) => b.id));
  const invSlabs = ctx.slabs.filter((s) => bundleIds.has(s.bundleId));
  const invPls = ctx.packingLists.filter((pl) => pl.supplierInvoiceId === inv.id);
  const invItems = ctx.items.filter((it) => it.supplierInvoiceId === inv.id);
  const proforma = ctx.docs.find(
    (d) =>
      d.docType === "proforma_invoice" &&
      ((inv.orderId != null && d.orderId === inv.orderId) ||
        (d.containerNumber != null && containerNums.has(normContainer(d.containerNumber)))),
  );
  return { invSlabs, invPls, invItems, proforma };
}

function extractSavedMatchFields(saved: typeof supplierInvoiceMatchesTable.$inferSelect | undefined) {
  if (!saved) {
    return {
      payableStatus: "pending" as const,
      paidAt: null,
      overrideApprovedBy: null,
      overrideReason: null,
      overrideApprovedAt: null,
    };
  }
  return {
    payableStatus: saved.payableStatus,
    paidAt: saved.paidAt,
    overrideApprovedBy: saved.overrideApprovedBy,
    overrideReason: saved.overrideReason,
    overrideApprovedAt: saved.overrideApprovedAt,
  };
}

function computeThreeWayMatchNumbers(
  inv: typeof supplierInvoicesTable.$inferSelect,
  evidence: ReturnType<typeof gatherInvoiceMatchEvidence>,
) {
  const invoicedCents = toCents(inv.totalFob ?? inv.subtotal ?? inv.paymentAmount);
  const poExpectedCents = evidence.proforma?.totalAmountUsd
    ? toCents(evidence.proforma.totalAmountUsd)
    : invoicedCents;
  const expectedSlabs = inv.totalSlabs ?? evidence.invItems.reduce((s, it) => s + (it.slabCount ?? 0), 0);
  const receivedSlabs = evidence.invSlabs.length;
  const expectedSqft = inv.totalAreaM2 ? Math.round(Number(inv.totalAreaM2) * 10.7639 * 100) / 100 : 0;
  const receivedSqft =
    Math.round(evidence.invSlabs.reduce((s, sl) => s + Number(sl.slabSqft ?? sl.sqFt ?? 0), 0) * 100) / 100;
  const hasReceipt = evidence.invPls.length > 0 || receivedSlabs > 0;
  return { invoicedCents, poExpectedCents, expectedSlabs, receivedSlabs, expectedSqft, receivedSqft, hasReceipt };
}

function buildThreeWayMatchRow(
  inv: typeof supplierInvoicesTable.$inferSelect,
  ctx: ThreeWayMatchContext,
) {
  const evidence = gatherInvoiceMatchEvidence(inv, ctx);
  const numbers = computeThreeWayMatchNumbers(inv, evidence);
  const matchStatus = evaluateThreeWayMatch({ hasInvoice: true, ...numbers });
  const savedFields = extractSavedMatchFields(ctx.matchByInvId.get(inv.id));
  const { supplierCode, supplierName } = resolveInvoiceSupplierName(inv, ctx.supplierByCode);

  return {
    supplierInvoiceId: inv.id,
    invoiceNumber: inv.vendorInvoiceNumber,
    invoiceDate: inv.invoiceDate ?? inv.createdAt.toISOString().slice(0, 10),
    dueDate: inv.paymentDueDate ?? null,
    supplierCode,
    supplierName,
    matchStatus,
    ...savedFields,
    poExpectedCents: numbers.poExpectedCents,
    invoicedCents: numbers.invoicedCents,
    expectedSlabs: numbers.expectedSlabs,
    receivedSlabs: numbers.receivedSlabs,
    expectedSqft: numbers.expectedSqft,
    receivedSqft: numbers.receivedSqft,
  };
}

export async function buildVarianceAndMatchReport(orgId: number, filter: DateSupplierFilter) {
  const [initialVariances, invoices, items, matches, packingLists, containers, materialOrders, bundles, slabs, allSuppliers, docs] =
    await Promise.all([
      db
        .select()
        .from(pricingVariancesTable)
        .where(eq(pricingVariancesTable.organizationId, orgId))
        .orderBy(desc(pricingVariancesTable.createdAt)),
      db
        .select()
        .from(supplierInvoicesTable)
        .where(eq(supplierInvoicesTable.organizationId, orgId))
        .orderBy(desc(supplierInvoicesTable.createdAt)),
      db.select().from(supplierInvoiceItemsTable).where(eq(supplierInvoiceItemsTable.organizationId, orgId)),
      db.select().from(supplierInvoiceMatchesTable).where(eq(supplierInvoiceMatchesTable.organizationId, orgId)),
      db.select().from(supplierPackingListsTable).where(eq(supplierPackingListsTable.organizationId, orgId)),
      db.select().from(containersTable).where(eq(containersTable.organizationId, orgId)),
      db
        .select()
        .from(materialOrdersTable)
        .where(and(eq(materialOrdersTable.organizationId, orgId), eq(materialOrdersTable.status, 1))),
      db.select().from(bundlesTable).where(and(eq(bundlesTable.organizationId, orgId), eq(bundlesTable.status, 1))),
      db.select().from(slabsTable).where(and(eq(slabsTable.organizationId, orgId), eq(slabsTable.status, 1))),
      db.select().from(suppliersTable).where(eq(suppliersTable.organizationId, orgId)),
      db
        .select()
        .from(shipmentDocumentsTable)
        .where(and(eq(shipmentDocumentsTable.organizationId, orgId), eq(shipmentDocumentsTable.status, 1))),
    ]);

  const insertedAny = await syncMissingPurchasePriceVariances(orgId, invoices, initialVariances);
  const variances = insertedAny
    ? await db
        .select()
        .from(pricingVariancesTable)
        .where(eq(pricingVariancesTable.organizationId, orgId))
        .orderBy(desc(pricingVariancesTable.createdAt))
    : initialVariances;

  const supplierByCode = new Map(allSuppliers.map((s) => [s.supplierCode.toUpperCase(), s.name]));
  const invById = new Map(invoices.map((i) => [i.id, i]));
  const matchByInvId = new Map(matches.map((m) => [m.supplierInvoiceId, m]));

  const filteredVariances = variances
    .filter((v) => {
      const inv = v.supplierInvoiceId ? invById.get(v.supplierInvoiceId) : null;
      const code = (inv?.supplierCode ?? "").toUpperCase();
      if (filter.supplierCode && code !== filter.supplierCode) return false;
      return inDateRange(inv?.invoiceDate ?? v.createdAt, filter);
    })
    .map((v) => formatVarianceRow(v, invById, supplierByCode));

  const totalVarianceCents = filteredVariances.reduce((s, v) => s + v.differenceCents, 0);
  const totalExpectedCents = filteredVariances.reduce((s, v) => s + v.expectedCents, 0);
  const totalVariancePct =
    totalExpectedCents !== 0 ? Math.round((totalVarianceCents / totalExpectedCents) * 10000) / 100 : 0;
  const largestVarianceCents = filteredVariances.reduce(
    (max, v) => (Math.abs(v.differenceCents) > Math.abs(max) ? v.differenceCents : max),
    0,
  );
  const bySupplierMap = new Map<string, { supplierCode: string; supplierName: string; varianceCents: number; count: number }>();
  for (const v of filteredVariances) {
    const cur = bySupplierMap.get(v.supplierCode) ?? {
      supplierCode: v.supplierCode,
      supplierName: v.supplierName,
      varianceCents: 0,
      count: 0,
    };
    cur.varianceCents += v.differenceCents;
    cur.count += 1;
    bySupplierMap.set(v.supplierCode, cur);
  }

  const threeWayCtx = {
    containers,
    materialOrders,
    bundles,
    slabs,
    packingLists,
    items,
    docs,
    matchByInvId,
    supplierByCode,
  };
  const threeWayMatches = invoices
    .filter((inv) => {
      const code = (inv.supplierCode ?? "").toUpperCase();
      if (filter.supplierCode && code !== filter.supplierCode) return false;
      return inDateRange(inv.invoiceDate ?? inv.createdAt, filter);
    })
    .map((inv) => buildThreeWayMatchRow(inv, threeWayCtx));

  return {
    kpis: {
      totalVarianceCents,
      totalVariancePct,
      linesWithVariance: filteredVariances.filter((v) => v.differenceCents !== 0).length,
      largestVarianceCents,
      varianceBySupplier: [...bySupplierMap.values()],
    },
    variances: filteredVariances,
    threeWayMatches,
  };
}

export async function buildBooksReport(orgId: number, filter: DateSupplierFilter, asOf = new Date()) {
  const [supplierInvoices, matches, salesInvoices, allSuppliers] = await Promise.all([
    db
      .select()
      .from(supplierInvoicesTable)
      .where(eq(supplierInvoicesTable.organizationId, orgId))
      .orderBy(desc(supplierInvoicesTable.createdAt)),
    db.select().from(supplierInvoiceMatchesTable).where(eq(supplierInvoiceMatchesTable.organizationId, orgId)),
    db
      .select()
      .from(salesInvoicesTable)
      .where(eq(salesInvoicesTable.organizationId, orgId))
      .orderBy(desc(salesInvoicesTable.createdAt)),
    db.select().from(suppliersTable).where(eq(suppliersTable.organizationId, orgId)),
  ]);

  const supplierByCode = new Map(allSuppliers.map((s) => [s.supplierCode.toUpperCase(), s.name]));
  const matchByInvId = new Map(matches.map((m) => [m.supplierInvoiceId, m]));

  const filteredPayables = supplierInvoices.filter((inv) => {
    const code = (inv.supplierCode ?? "").toUpperCase();
    if (filter.supplierCode && code !== filter.supplierCode) return false;
    return inDateRange(inv.invoiceDate ?? inv.createdAt, filter);
  });

  const payableItems = filteredPayables.map((inv) => {
    const saved = matchByInvId.get(inv.id);
    const totalCents = toCents(inv.paymentAmount ?? inv.totalFob ?? inv.subtotal);
    const isPaid = saved?.payableStatus === "paid";
    const paidCents = isPaid ? Number(saved?.paidAmountCents ?? totalCents) : 0;
    const balanceCents = Math.max(0, totalCents - paidCents);
    const supCode = (inv.supplierCode ?? "").toUpperCase();
    return {
      id: inv.id,
      invoiceNumber: inv.vendorInvoiceNumber,
      supplierCode: supCode,
      supplierName: supplierByCode.get(supCode) ?? inv.supplierName ?? supCode,
      dueDate: inv.paymentDueDate ?? inv.invoiceDate ?? inv.createdAt.toISOString().slice(0, 10),
      totalCents,
      paidCents,
      balanceCents,
      isPaid,
      payableStatus: saved?.payableStatus ?? "pending",
    };
  });

  const filteredReceivables = salesInvoices.filter(
    (si) => si.status !== "void" && inDateRange(si.issuedAt ?? si.createdAt, filter),
  );

  const receivableItems = filteredReceivables.map((si) => {
    const totalCents = toCents(si.totalAmount);
    const isPaid = si.status === "paid" || Boolean(si.paidAt);
    const paidCents = isPaid ? totalCents : 0;
    const balanceCents = Math.max(0, totalCents - paidCents);
    return {
      id: si.id,
      invoiceCode: si.invoiceCode,
      clientName: si.clientName,
      dueDate: si.issuedAt.toISOString().slice(0, 10),
      totalCents,
      paidCents,
      balanceCents,
      isPaid,
      status: si.status,
    };
  });

  return {
    payables: {
      summary: computeAgingBuckets(payableItems, asOf),
      items: payableItems,
    },
    receivables: {
      summary: computeAgingBuckets(receivableItems, asOf),
      items: receivableItems,
    },
  };
}
