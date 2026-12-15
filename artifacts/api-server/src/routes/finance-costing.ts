import { and, asc, desc, eq, inArray, lte, or, isNull, gte, sql } from "drizzle-orm";
import { Router, type IRouter, type Request, type Response } from "express";
import {
  bundlesTable,
  containersTable,
  costAllocationsTable,
  db,
  inventoryIssuesTable,
  inventoryReceiptsTable,
  materialOrdersTable,
  organizationsTable,
  shipmentDocumentsTable,
  slabCostLedgerTable,
  slabsTable,
  standardCostsTable,
  stoneFinishesTable,
  stoneSpeciesTable,
  supplierInvoiceItemsTable,
  supplierInvoicesTable,
  supplierPackingListItemsTable,
  SLAB_COST_ALLOCATION_BASES,
  SLAB_COST_ALLOCATION_TYPES,
  INVENTORY_RECEIPT_CONDITIONS,
  INVENTORY_ISSUE_TYPES,
  type SlabCostAllocationBasis,
  type SlabCostAllocationType,
  type InventoryReceiptCondition,
  type InventoryIssueType,
} from "@workspace/db";
import {
  allocateCostAcrossSlabs,
  computeNetInvoiceLineAmount,
  computePartialSlabCogsRelief,
  computePurchasePriceVariance,
} from "../lib/line-item-costing";
import { computeOrderCostBasis } from "../lib/order-cost-basis";
import { reconcileLandedCost } from "../lib/shipment-documents-domain";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";

const router: IRouter = Router();
const SQFT_PER_SQM = 10.7639104167;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isPosInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v > 0;
}

function isIsoDate(v: unknown): v is string {
  return typeof v === "string" && ISO_DATE_RE.test(v);
}

router.get("/finance/standard-costs", async (req: Request, res: Response) => {
  const organizationId = getTenantOrgId(req);
  const rows = await db
    .select({
      id: standardCostsTable.id,
      stoneSpeciesId: standardCostsTable.stoneSpeciesId,
      speciesName: stoneSpeciesTable.name,
      finishId: standardCostsTable.finishId,
      finishName: stoneFinishesTable.name,
      thicknessCm: standardCostsTable.thicknessCm,
      costPerM2: standardCostsTable.costPerM2,
      costPerSqft: standardCostsTable.costPerSqft,
      currency: standardCostsTable.currency,
      effectiveFrom: standardCostsTable.effectiveFrom,
      effectiveTo: standardCostsTable.effectiveTo,
      notes: standardCostsTable.notes,
      createdAt: standardCostsTable.createdAt,
    })
    .from(standardCostsTable)
    .leftJoin(stoneSpeciesTable, eq(stoneSpeciesTable.id, standardCostsTable.stoneSpeciesId))
    .leftJoin(stoneFinishesTable, eq(stoneFinishesTable.id, standardCostsTable.finishId))
    .where(eq(standardCostsTable.organizationId, organizationId))
    .orderBy(desc(standardCostsTable.effectiveFrom), desc(standardCostsTable.id));
  res.json({ standardCosts: rows });
});

router.post("/finance/standard-costs", async (req: Request, res: Response) => {
  const organizationId = getTenantOrgId(req);
  const b = (req.body ?? {}) as Record<string, unknown>;
  if (!isPosInt(b.stoneSpeciesId) || typeof b.costPerM2 !== "number" || b.costPerM2 < 0 || !isIsoDate(b.effectiveFrom)) {
    res.status(400).json({ error: "stoneSpeciesId, non-negative costPerM2, and effectiveFrom (YYYY-MM-DD) are required." });
    return;
  }
  const finishId = isPosInt(b.finishId) ? b.finishId : null;
  const thicknessCm = typeof b.thicknessCm === "number" && b.thicknessCm > 0 ? b.thicknessCm.toFixed(1) : null;
  const effectiveTo = isIsoDate(b.effectiveTo) ? b.effectiveTo : null;
  const currency = typeof b.currency === "string" && b.currency.length === 3 ? b.currency.toUpperCase() : "USD";
  const costPerSqft = (b.costPerM2 / SQFT_PER_SQM).toFixed(4);

  const [created] = await db
    .insert(standardCostsTable)
    .values({
      organizationId,
      stoneSpeciesId: b.stoneSpeciesId,
      finishId,
      thicknessCm,
      costPerM2: b.costPerM2.toFixed(4),
      costPerSqft,
      currency,
      effectiveFrom: b.effectiveFrom,
      effectiveTo,
      notes: typeof b.notes === "string" ? b.notes.slice(0, 500) : null,
    })
    .returning();
  res.status(201).json({ standardCost: created });
});

router.get("/finance/cost-allocations", async (req: Request, res: Response) => {
  const organizationId = getTenantOrgId(req);
  const slabIdParam = req.query.slabId ? Number(req.query.slabId) : null;
  const whereClause =
    slabIdParam && Number.isInteger(slabIdParam)
      ? and(eq(costAllocationsTable.organizationId, organizationId), eq(costAllocationsTable.slabId, slabIdParam))
      : eq(costAllocationsTable.organizationId, organizationId);
  const rows = await db
    .select()
    .from(costAllocationsTable)
    .where(whereClause)
    .orderBy(desc(costAllocationsTable.createdAt));
  res.json({ allocations: rows });
});

router.post("/finance/cost-allocations", async (req: Request, res: Response) => {
  const organizationId = getTenantOrgId(req);
  const b = (req.body ?? {}) as Record<string, unknown>;
  const costType = b.costType as SlabCostAllocationType;
  const allocationBasis = b.allocationBasis as SlabCostAllocationBasis;
  const slabIds = Array.isArray(b.slabIds) ? b.slabIds.filter(isPosInt) : [];
  if (
    !SLAB_COST_ALLOCATION_TYPES.includes(costType) ||
    !SLAB_COST_ALLOCATION_BASES.includes(allocationBasis) ||
    typeof b.sourceTable !== "string" ||
    !b.sourceTable.trim() ||
    typeof b.totalAmount !== "number" ||
    slabIds.length === 0
  ) {
    res.status(400).json({ error: "Valid costType, allocationBasis, sourceTable, totalAmount, and slabIds are required." });
    return;
  }

  const slabs = await db
    .select({ id: slabsTable.id, slabSqft: slabsTable.slabSqft, costBasis: slabCostLedgerTable.costBasis })
    .from(slabsTable)
    .leftJoin(
      slabCostLedgerTable,
      and(eq(slabCostLedgerTable.organizationId, organizationId), eq(slabCostLedgerTable.slabId, slabsTable.id)),
    )
    .where(and(eq(slabsTable.organizationId, organizationId), inArray(slabsTable.id, slabIds)));

  if (slabs.length !== slabIds.length) {
    res.status(404).json({ error: "One or more slabs were not found in this organization." });
    return;
  }

  const plItems = await db
    .select({
      id: supplierPackingListItemsTable.id,
      slabId: supplierPackingListItemsTable.slabId,
      slabSqm: supplierPackingListItemsTable.slabSqm,
      slabGrossKg: supplierPackingListItemsTable.slabGrossKg,
    })
    .from(supplierPackingListItemsTable)
    .where(and(eq(supplierPackingListItemsTable.organizationId, organizationId), inArray(supplierPackingListItemsTable.slabId, slabIds)));
  const plBySlab = new Map(plItems.map((row) => [row.slabId, row]));

  const targets = slabs.map((s) => {
    const pl = plBySlab.get(s.id);
    const areaM2 = pl?.slabSqm ?? (s.slabSqft ? s.slabSqft / SQFT_PER_SQM : 0);
    return { slabId: s.id, areaM2, weightKg: pl?.slabGrossKg ?? 0, value: s.costBasis ?? 0 };
  });

  const spread = allocateCostAcrossSlabs(b.totalAmount, allocationBasis, targets);
  const currency = typeof b.currency === "string" && b.currency.length === 3 ? b.currency.toUpperCase() : "USD";
  const inserted = await db
    .insert(costAllocationsTable)
    .values(
      spread.map((entry) => ({
        organizationId,
        slabId: entry.slabId,
        packingListItemId: plBySlab.get(entry.slabId)?.id ?? null,
        costType,
        sourceTable: b.sourceTable as string,
        sourceId: isPosInt(b.sourceId) ? b.sourceId : null,
        allocationBasis,
        amount: entry.amount.toFixed(4),
        currency,
        notes: typeof b.notes === "string" ? b.notes.slice(0, 500) : null,
      })),
    )
    .returning();

  res.status(201).json({ allocations: inserted });
});

router.get("/finance/inventory-receipts", async (req: Request, res: Response) => {
  const organizationId = getTenantOrgId(req);
  const rows = await db
    .select()
    .from(inventoryReceiptsTable)
    .where(eq(inventoryReceiptsTable.organizationId, organizationId))
    .orderBy(desc(inventoryReceiptsTable.receivedDate), desc(inventoryReceiptsTable.id));
  res.json({ receipts: rows });
});

router.post("/finance/inventory-receipts", async (req: Request, res: Response) => {
  const organizationId = getTenantOrgId(req);
  const b = (req.body ?? {}) as Record<string, unknown>;
  const condition = (b.condition ?? "ok") as InventoryReceiptCondition;
  if (!isPosInt(b.slabId) || !isIsoDate(b.receivedDate) || !INVENTORY_RECEIPT_CONDITIONS.includes(condition)) {
    res.status(400).json({ error: "slabId, receivedDate (YYYY-MM-DD), and valid condition are required." });
    return;
  }
  const [slab] = await db
    .select({ id: slabsTable.id })
    .from(slabsTable)
    .where(and(eq(slabsTable.organizationId, organizationId), eq(slabsTable.id, b.slabId)))
    .limit(1);
  if (!slab) {
    res.status(404).json({ error: "Slab not found in this organization." });
    return;
  }
  const [created] = await db
    .insert(inventoryReceiptsTable)
    .values({
      organizationId,
      slabId: b.slabId,
      packingListItemId: isPosInt(b.packingListItemId) ? b.packingListItemId : null,
      receivedDate: b.receivedDate,
      condition,
      receivedAreaM2: typeof b.receivedAreaM2 === "number" && b.receivedAreaM2 >= 0 ? b.receivedAreaM2.toFixed(4) : null,
      location: typeof b.location === "string" ? b.location.slice(0, 80) : null,
      notes: typeof b.notes === "string" ? b.notes.slice(0, 500) : null,
      recordedBy: req.user?.id ?? null,
    })
    .returning();
  res.status(201).json({ receipt: created });
});

router.get("/finance/inventory-issues", async (req: Request, res: Response) => {
  const organizationId = getTenantOrgId(req);
  const rows = await db
    .select()
    .from(inventoryIssuesTable)
    .where(eq(inventoryIssuesTable.organizationId, organizationId))
    .orderBy(desc(inventoryIssuesTable.issueDate), desc(inventoryIssuesTable.id));
  res.json({ issues: rows });
});

async function resolveIssueCostRelieved(
  organizationId: number,
  slab: { id: number; slabSqft: number | null; costBasis: number | null },
  areaM2: number,
  explicitCostRelieved: unknown,
): Promise<number> {
  if (typeof explicitCostRelieved === "number") return explicitCostRelieved;
  const allocations = await db
    .select({ amount: costAllocationsTable.amount })
    .from(costAllocationsTable)
    .where(and(eq(costAllocationsTable.organizationId, organizationId), eq(costAllocationsTable.slabId, slab.id)));
  const totalAllocated = allocations.reduce((sum, row) => sum + Number(row.amount), 0) || (slab.costBasis ?? 0);
  const slabAreaM2 = slab.slabSqft ? slab.slabSqft / SQFT_PER_SQM : areaM2;
  return computePartialSlabCogsRelief({
    slabTotalAllocatedCost: totalAllocated,
    slabTotalAreaM2: slabAreaM2,
    issuedAreaM2: areaM2,
  }).costRelieved;
}

router.post("/finance/inventory-issues", async (req: Request, res: Response) => {
  const organizationId = getTenantOrgId(req);
  const b = (req.body ?? {}) as Record<string, unknown>;
  const issueType = b.issueType as InventoryIssueType;
  const valid =
    isPosInt(b.slabId) &&
    isIsoDate(b.issueDate) &&
    INVENTORY_ISSUE_TYPES.includes(issueType) &&
    typeof b.areaM2 === "number" &&
    b.areaM2 > 0;
  if (!valid) {
    res.status(400).json({ error: "slabId, issueDate, issueType, and positive areaM2 are required." });
    return;
  }
  const slabId = b.slabId as number;
  const issueDate = b.issueDate as string;
  const areaM2 = b.areaM2 as number;
  const [slab] = await db
    .select({ id: slabsTable.id, slabSqft: slabsTable.slabSqft, costBasis: slabCostLedgerTable.costBasis })
    .from(slabsTable)
    .leftJoin(
      slabCostLedgerTable,
      and(eq(slabCostLedgerTable.organizationId, organizationId), eq(slabCostLedgerTable.slabId, slabsTable.id)),
    )
    .where(and(eq(slabsTable.organizationId, organizationId), eq(slabsTable.id, slabId)))
    .limit(1);
  if (!slab) {
    res.status(404).json({ error: "Slab not found in this organization." });
    return;
  }

  const costRelieved = await resolveIssueCostRelieved(organizationId, slab, areaM2, b.costRelieved);

  const [created] = await db
    .insert(inventoryIssuesTable)
    .values({
      organizationId,
      slabId,
      packingListItemId: isPosInt(b.packingListItemId) ? b.packingListItemId : null,
      salesInvoiceId: isPosInt(b.salesInvoiceId) ? b.salesInvoiceId : null,
      issueDate,
      issueType,
      salesOrderRef: typeof b.salesOrderRef === "string" ? b.salesOrderRef.slice(0, 80) : null,
      areaM2: areaM2.toFixed(4),
      costRelieved: costRelieved.toFixed(4),
      notes: typeof b.notes === "string" ? b.notes.slice(0, 500) : null,
      recordedBy: req.user?.id ?? null,
    })
    .returning();
  res.status(201).json({ issue: created });
});

type InvoiceCostingLine = {
  id: number;
  lineNumber: number;
  materialOrderId: string | null;
  productDescription: string;
  invoicedSqm: number | null;
  invoicedSqft: number;
  unitPricePerSqm: number | null;
  unitPricePerSqft: number;
  lineTotal: number;
  stoneSpeciesId: number | null;
  finishId: number | null;
  grade: string | null;
  thicknessCm: string | null;
  discountPercent: string;
  discountAmount: string;
};

async function selectSupplierInvoiceItemsForCosting(
  organizationId: number,
  invoiceId: number,
): Promise<InvoiceCostingLine[]> {
  return db
    .select({
      id: supplierInvoiceItemsTable.id,
      lineNumber: supplierInvoiceItemsTable.lineNumber,
      materialOrderId: sql<string | null>`COALESCE(to_jsonb(${supplierInvoiceItemsTable})->>'material_order_id', to_jsonb(${supplierInvoiceItemsTable})->>'material_order_code')`,
      productDescription: supplierInvoiceItemsTable.productDescription,
      invoicedSqm: supplierInvoiceItemsTable.invoicedSqm,
      invoicedSqft: supplierInvoiceItemsTable.invoicedSqft,
      unitPricePerSqm: supplierInvoiceItemsTable.unitPricePerSqm,
      unitPricePerSqft: supplierInvoiceItemsTable.unitPricePerSqft,
      lineTotal: supplierInvoiceItemsTable.lineTotal,
      stoneSpeciesId: supplierInvoiceItemsTable.stoneSpeciesId,
      finishId: supplierInvoiceItemsTable.finishId,
      grade: supplierInvoiceItemsTable.grade,
      thicknessCm: supplierInvoiceItemsTable.thicknessCm,
      discountPercent: supplierInvoiceItemsTable.discountPercent,
      discountAmount: supplierInvoiceItemsTable.discountAmount,
    })
    .from(supplierInvoiceItemsTable)
    .where(
      and(
        eq(supplierInvoiceItemsTable.organizationId, organizationId),
        eq(supplierInvoiceItemsTable.supplierInvoiceId, invoiceId),
      ),
    )
    .orderBy(asc(supplierInvoiceItemsTable.lineNumber), asc(supplierInvoiceItemsTable.id));
}

function buildLineItemCostSummary(
  line: InvoiceCostingLine,
  invoice: typeof supplierInvoicesTable.$inferSelect,
  invoiceSubtotal: number,
  stdCosts: Array<typeof standardCostsTable.$inferSelect>,
) {
  const qtyM2 = line.invoicedSqm ?? (line.invoicedSqft ? line.invoicedSqft / SQFT_PER_SQM : 0);
  const unitPriceM2 = line.unitPricePerSqm ?? (qtyM2 > 0 ? line.lineTotal / qtyM2 : 0);
  const net = computeNetInvoiceLineAmount({
    quantityM2: qtyM2,
    unitPricePerM2: unitPriceM2,
    lineDiscountPercent: Number(line.discountPercent ?? 0),
    lineDiscountAmount: Number(line.discountAmount ?? 0),
    invoiceSubtotal,
    invoiceDiscountPercent: Number(invoice.discountPercent ?? 0),
    invoiceDiscountAmount: Number(invoice.discountAmount ?? 0),
  });
  const matchedStd = line.stoneSpeciesId
    ? stdCosts.find(
        (sc) => sc.stoneSpeciesId === line.stoneSpeciesId && (sc.finishId == null || sc.finishId === line.finishId),
      )
    : undefined;
  const ppv = matchedStd
    ? computePurchasePriceVariance({
        actualUnitCostPerM2: net.effectiveUnitCostPerM2,
        standardCostPerM2: Number(matchedStd.costPerM2),
        quantityM2: qtyM2,
      })
    : null;
  return {
    lineId: line.id,
    lineNumber: line.lineNumber,
    materialOrderId: line.materialOrderId,
    productDescription: line.productDescription,
    stoneSpeciesId: line.stoneSpeciesId,
    finishId: line.finishId,
    grade: line.grade,
    thicknessCm: line.thicknessCm ? Number(line.thicknessCm) : null,
    quantityM2: Number(qtyM2.toFixed(4)),
    ...net,
    purchasePriceVariance: ppv,
  };
}

router.get("/finance/invoices/:invoiceId/line-item-costs", async (req: Request, res: Response) => {
  const organizationId = getTenantOrgId(req);
  const invoiceId = Number(req.params.invoiceId);
  if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
    res.status(400).json({ error: "Invalid supplier invoice ID." });
    return;
  }
  const [invoice] = await db
    .select()
    .from(supplierInvoicesTable)
    .where(and(eq(supplierInvoicesTable.organizationId, organizationId), eq(supplierInvoicesTable.id, invoiceId)))
    .limit(1);
  if (!invoice) {
    res.status(404).json({ error: "Supplier invoice not found." });
    return;
  }

  const lines = await selectSupplierInvoiceItemsForCosting(organizationId, invoiceId);

  const asOfDate = invoice.invoiceDate ?? new Date().toISOString().slice(0, 10);
  const stdCosts = await db
    .select()
    .from(standardCostsTable)
    .where(
      and(
        eq(standardCostsTable.organizationId, organizationId),
        lte(standardCostsTable.effectiveFrom, asOfDate),
        or(isNull(standardCostsTable.effectiveTo), gte(standardCostsTable.effectiveTo, asOfDate)),
      ),
    )
    .orderBy(desc(standardCostsTable.effectiveFrom));

  const invoiceSubtotal =
    Number(invoice.subtotal ?? 0) || lines.reduce((sum, l) => sum + Number(l.lineTotal ?? 0), 0);

  const lineSummaries = lines.map((line) => buildLineItemCostSummary(line, invoice, invoiceSubtotal, stdCosts));

  const totalPurchasePriceVariance = Number(
    lineSummaries.reduce((sum, l) => sum + (l.purchasePriceVariance?.totalVariance ?? 0), 0).toFixed(4),
  );

  res.json({
    supplierInvoiceId: invoice.id,
    orderCode: invoice.orderCode,
    vendorInvoiceNumber: invoice.vendorInvoiceNumber,
    currency: invoice.currency,
    invoiceDiscountPercent: Number(invoice.discountPercent ?? 0),
    invoiceDiscountAmount: Number(invoice.discountAmount ?? 0),
    totalPurchasePriceVariance,
    lines: lineSummaries,
  });
});

async function loadInvoiceHierarchyForCostBasis(organizationId: number, invoiceId: number) {
  const materialOrders = await db
    .select({
      id: materialOrdersTable.id,
      materialOrderCode: materialOrdersTable.materialOrderCode,
    })
    .from(materialOrdersTable)
    .where(
      and(
        eq(materialOrdersTable.organizationId, organizationId),
        eq(materialOrdersTable.status, 1),
        eq(materialOrdersTable.supplierInvoiceId, invoiceId),
      ),
    );
  const moCodeById = new Map(materialOrders.map((m) => [m.id, m.materialOrderCode]));
  const moIds = materialOrders.map((m) => m.id);

  const bundles = moIds.length > 0
    ? await db
        .select({
          bundleId: bundlesTable.id,
          bundleQbrId: bundlesTable.qbrBundleId,
          materialOrderRowId: bundlesTable.materialOrderRowId,
          crateCode: bundlesTable.supplierBundleCode,
          blockCode: bundlesTable.supplierBlockCode,
          denCode: bundlesTable.denCode,
        })
        .from(bundlesTable)
        .where(
          and(
            eq(bundlesTable.organizationId, organizationId),
            eq(bundlesTable.status, 1),
            inArray(bundlesTable.materialOrderRowId, moIds),
          ),
        )
        .orderBy(asc(bundlesTable.id))
    : await db
        .select({
          bundleId: bundlesTable.id,
          bundleQbrId: bundlesTable.qbrBundleId,
          materialOrderRowId: bundlesTable.materialOrderRowId,
          crateCode: bundlesTable.supplierBundleCode,
          blockCode: bundlesTable.supplierBlockCode,
          denCode: bundlesTable.denCode,
        })
        .from(bundlesTable)
        .innerJoin(containersTable, eq(containersTable.id, bundlesTable.containerId))
        .where(
          and(
            eq(bundlesTable.organizationId, organizationId),
            eq(bundlesTable.status, 1),
            eq(containersTable.organizationId, organizationId),
            eq(containersTable.supplierInvoiceId, invoiceId),
          ),
        )
        .orderBy(asc(bundlesTable.id));

  const bundleIds = bundles.map((b) => b.bundleId);
  const bundleMoCode = new Map(
    bundles.map((b) => [
      b.bundleId,
      b.bundleQbrId.replace(/\.\d+$/, "") ||
        (b.materialOrderRowId ? moCodeById.get(b.materialOrderRowId) : null) ||
        b.bundleQbrId,
    ]),
  );
  const slabs = bundleIds.length > 0
    ? await db
        .select({
          slabId: slabsTable.id,
          qbrSlabId: slabsTable.qbrSlabId,
          bundleId: slabsTable.bundleId,
          slabSqft: slabsTable.slabSqft,
          sqFt: slabsTable.sqFt,
          denCode: slabsTable.denCode,
        })
        .from(slabsTable)
        .where(
          and(
            eq(slabsTable.organizationId, organizationId),
            eq(slabsTable.status, 1),
            inArray(slabsTable.bundleId, bundleIds),
          ),
        )
        .orderBy(asc(slabsTable.qbrSlabId))
    : [];

  return {
    bundles: bundles.map((b) => ({
      bundleId: b.bundleId,
      bundleQbrId: b.bundleQbrId,
      materialOrderCode: bundleMoCode.get(b.bundleId) ?? b.bundleQbrId.replace(/\.\d+$/, ""),
      crateCode: b.crateCode ?? null,
      blockCode: b.blockCode ?? null,
      denCode: b.denCode,
    })),
    slabs: slabs.map((s) => {
      const areaSqft = Number(s.slabSqft ?? s.sqFt ?? 0);
      return {
        slabId: s.slabId,
        qbrSlabId: s.qbrSlabId,
        bundleId: s.bundleId,
        materialOrderCode: bundleMoCode.get(s.bundleId) ?? s.qbrSlabId.replace(/\.\d+\.\d+$/, ""),
        sqFt: areaSqft,
        sqM: areaSqft / SQFT_PER_SQM,
        denCode: s.denCode,
      };
    }),
  };
}

export async function loadOrderCostBasisForInvoice(organizationId: number, invoiceId: number) {
  const [[org], [invoice]] = await Promise.all([
    db
      .select({
        equipmentWearCostPerSqft: organizationsTable.equipmentWearCostPerSqft,
        employmentCostPerSqft: organizationsTable.employmentCostPerSqft,
      })
      .from(organizationsTable)
      .where(eq(organizationsTable.id, organizationId))
      .limit(1),
    db
      .select()
      .from(supplierInvoicesTable)
      .where(and(eq(supplierInvoicesTable.organizationId, organizationId), eq(supplierInvoicesTable.id, invoiceId)))
      .limit(1),
  ]);

  if (!invoice) return null;

  const normalizedContainer = invoice.containerNumber.replace(/[\s-]/g, "").toUpperCase();
  const [lines, shipmentDocs, hierarchy] = await Promise.all([
    selectSupplierInvoiceItemsForCosting(organizationId, invoiceId),
    db
      .select()
      .from(shipmentDocumentsTable)
      .where(
        and(
          eq(shipmentDocumentsTable.organizationId, organizationId),
          eq(shipmentDocumentsTable.status, 1),
        ),
      ),
    loadInvoiceHierarchyForCostBasis(organizationId, invoiceId),
  ]);

  const matchingDocs = shipmentDocs.filter(
    (d) =>
      (invoice.orderId != null && d.orderId === invoice.orderId) ||
      (d.containerNumber ?? "").replace(/[\s-]/g, "").toUpperCase() === normalizedContainer,
  );
  const proformaDoc = matchingDocs.find((d) => d.docType === "proforma_invoice" && d.totalAmountUsd != null);
  const fobTotalUsd =
    Number(invoice.totalFob ?? invoice.totalAmount ?? 0) ||
    lines.reduce((s, l) => s + Number(l.lineTotal ?? 0), 0);
  const totalSqFt =
    lines.reduce((s, l) => s + Number(l.invoicedSqft ?? 0), 0) ||
    hierarchy.slabs.reduce((s, sl) => s + sl.sqFt, 0);
  const landed = reconcileLandedCost(matchingDocs, fobTotalUsd, totalSqFt);

  return computeOrderCostBasis({
    orderCode: invoice.orderCode ?? invoice.vendorInvoiceNumber,
    containerNumber: normalizedContainer,
    vendorInvoiceNumber: invoice.vendorInvoiceNumber,
    fobTotalUsd,
    proformaTotalUsd: proformaDoc?.totalAmountUsd != null ? Number(proformaDoc.totalAmountUsd) : null,
    customsDutyUsd: landed.customsDutyUsd,
    freightLogisticsUsd: landed.freightLogisticsUsd,
    dutyDeduplicated: landed.dutyDeduplicated,
    equipmentWearCostPerSqft: Number(org?.equipmentWearCostPerSqft ?? 0.33),
    employmentCostPerSqft: Number(org?.employmentCostPerSqft ?? 0.33),
    lines: lines.map((l) => ({
      lineId: l.id,
      lineNumber: l.lineNumber,
      materialOrderCode: l.materialOrderId ?? `LINE-${l.lineNumber}`,
      productDescription: l.productDescription,
      invoicedSqm: Number(l.invoicedSqm ?? 0),
      invoicedSqft: Number(l.invoicedSqft ?? 0),
      unitPricePerSqm: l.unitPricePerSqm != null ? Number(l.unitPricePerSqm) : null,
      unitPricePerSqft: l.unitPricePerSqft != null ? Number(l.unitPricePerSqft) : null,
      lineTotal: Number(l.lineTotal ?? 0),
    })),
    bundles: hierarchy.bundles,
    slabs: hierarchy.slabs,
  });
}

router.get("/finance/invoices/:invoiceId/cost-basis", async (req: Request, res: Response) => {
  const organizationId = getTenantOrgId(req);
  const invoiceId = Number(req.params.invoiceId);
  if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
    res.status(400).json({ error: "Invalid supplier invoice ID." });
    return;
  }

  const report = await loadOrderCostBasisForInvoice(organizationId, invoiceId);
  if (!report) {
    res.status(404).json({ error: "Supplier invoice not found." });
    return;
  }

  res.json(report);
});

export default router;
