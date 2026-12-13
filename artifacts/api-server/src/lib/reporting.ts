import { getStageDef, WAREHOUSE_NAMES } from "./nqt-standards";
import { buildInventoryRollups, getPhysicalContainerNumber } from "./inventory-rollups";
import { isSalesRepUser } from "./sales-dashboard";

export type ReportRangeKey = "7d" | "30d" | "60d" | "90d" | "ytd" | "12m" | "all" | "custom";
export type ReportExportSection =
  | "executive"
  | "sales-reps"
  | "clients"
  | "inventory"
  | "aging"
  | "suppliers"
  | "operations";

export interface ReportDateWindow {
  range: ReportRangeKey;
  label: string;
  from: Date | null;
  to: Date;
  previousFrom: Date | null;
  previousTo: Date | null;
}

export interface ReportingFacility {
  whId: number;
  code: string;
  name: string;
  isShowroom: boolean;
}

export interface ReportingSlab {
  id: number;
  containerId: number;
  birthstoneId: number;
  qbrSlabId: string;
  sqFt: number;
  salesQuotePrice: number | null;
  whId: number;
  denCode: string;
  movementStage: number;
  activeQuoteId: number | null;
  status: number;
  createdAt: Date;
}

export interface ReportingContainer {
  id: number;
  containerNumber: string;
  birthstoneId: number;
  supplierInvoiceId: number | null;
  whId: number;
  movementStage: number;
  status: number;
  createdAt: Date;
}

export interface ReportingBirthstone {
  id: number;
  supplierId: string;
  supplierName: string;
  stoneClassName: string;
  stoneSpeciesName: string;
  stoneFinishName: string;
  birthstoneCode: string;
  defaultPricePerSqFt: number;
}

export interface ReportingSupplier {
  id: number;
  supplierCode: string;
  name: string;
  country: string | null;
}

export interface ReportingSupplierInvoice {
  id: number;
  supplierCode: string;
  supplierName: string;
  containerNumber: string;
  totalAmount: number | null;
  currency: string;
  movementStage: number;
  createdAt: Date;
}

export interface ReportingQuote {
  id: number;
  quoteCode: string;
  invoiceCode: string | null;
  clientId?: number | null;
  clientName: string;
  employeeInitials: string;
  salesRepUserId: string;
  stage: number;
  subtotal: number;
  discountTotal: number;
  totalAmount: number;
  status: number;
  quotedAt: Date | null;
  invoicedAt: Date | null;
  cancelledAt: Date | null;
  paidAt: Date | null;
  createdAt: Date;
}

export interface ReportingInvoice {
  id: number;
  sourceQuoteId: number;
  clientId: number | null;
  clientName: string;
  employeeInitials: string;
  salesRepUserId: string;
  status: string;
  subtotal: number;
  discountTotal: number;
  totalAmount: number;
  issuedAt: Date;
  paidAt: Date | null;
  createdAt: Date;
}

export interface ReportingPayment {
  id: number;
  salesInvoiceId: number | null;
  salesQuoteId: number | null;
  status: string;
  amount: number;
  paidAt: Date | null;
  createdAt: Date;
}

export interface ReportingClient {
  id: number;
  nameKey: string;
  name: string;
  tags: string[];
}

export interface ReportingMemo {
  id: number;
  entityType: string;
  entityRef: string;
  fromStage: number;
  toStage: number;
  eventLabel: string;
  performedBy: string;
  isRollback: boolean;
  qaConfirmed: boolean;
  createdAt: Date;
}

export interface ReportingUser {
  userCode: string;
  fullName: string;
  initials: string;
  role: string;
  team?: string;
  isActive?: boolean;
}

export interface ReportingSalesGoal {
  salesRepUserId: string;
  amount: number;
  kpiTargets?: Array<{ kpi: string; target: number; label?: string | null }>;
}

export interface ReportingDataset {
  organizationName: string;
  facilities: ReportingFacility[];
  slabs: ReportingSlab[];
  containers: ReportingContainer[];
  birthstones: ReportingBirthstone[];
  suppliers: ReportingSupplier[];
  supplierInvoices: ReportingSupplierInvoice[];
  quotes: ReportingQuote[];
  invoices: ReportingInvoice[];
  payments: ReportingPayment[];
  clients: ReportingClient[];
  memos: ReportingMemo[];
  users: ReportingUser[];
  salesGoals?: ReportingSalesGoal[];
}

export interface ReportingFilters {
  range?: string;
  from?: string;
  to?: string;
  facilityWhId?: number | null;
  supplierCode?: string | null;
}

const MS_PER_DAY = 86_400_000;

function extractRepRevenueGoal(
  goal: ReportingSalesGoal | undefined,
): { kpi: "closed_revenue" | "invoiced_revenue" | "quoted_revenue"; target: number } | null {
  if (!goal) return null;
  const targets = goal.kpiTargets ?? [];
  for (const kpi of ["closed_revenue", "invoiced_revenue", "quoted_revenue"] as const) {
    const match = targets.find((t) => t.kpi === kpi && t.target > 0);
    if (match) return { kpi, target: round2(match.target) };
  }
  return goal.amount > 0 ? { kpi: "closed_revenue", target: round2(goal.amount) } : null;
}

function computeMeanAgeDays(dates: Array<Date | null | undefined>, now: Date): number | null {
  let sum = 0;
  let count = 0;
  for (const d of dates) {
    if (!d) continue;
    sum += Math.max(0, (now.getTime() - d.getTime()) / MS_PER_DAY);
    count += 1;
  }
  return count > 0 ? round1(sum / count) : null;
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function round1(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 10) / 10;
}

function invoiceForPayment(
  payment: ReportingPayment,
  invoicesById: Map<number, ReportingInvoice>,
): ReportingInvoice | undefined {
  return payment.salesInvoiceId == null ? undefined : invoicesById.get(payment.salesInvoiceId);
}

function quoteForPayment(
  payment: ReportingPayment,
  invoice: ReportingInvoice | undefined,
  quotesById: Map<number, ReportingQuote>,
): ReportingQuote | undefined {
  if (invoice || payment.salesQuoteId == null) return undefined;
  return quotesById.get(payment.salesQuoteId);
}

function firstNonEmptyText(...values: Array<string | null | undefined>): string {
  return values.find((value) => Boolean(value)) ?? "UNASSIGNED";
}

function clientReference(
  clientId: number | null,
  clientName: string,
  clientById: Map<number, ReportingClient>,
) {
  const matchedClient = clientId == null ? undefined : clientById.get(clientId);
  const key = clientId == null ? `name:${clientName.trim().toLowerCase()}` : `client:${clientId}`;
  return { matchedClient, key };
}

function pctDelta(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? 100 : null;
  return round1(((current - previous) / previous) * 100);
}

export function resolveReportWindow(
  filters: Pick<ReportingFilters, "range" | "from" | "to">,
  now: Date = new Date(),
): ReportDateWindow {
  const raw = (filters.range ?? "90d").toLowerCase();
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);

  if (raw === "custom" && filters.from) {
    const parsedFrom = new Date(filters.from);
    const parsedTo = filters.to ? new Date(filters.to) : new Date(end);
    if (!Number.isNaN(parsedFrom.getTime()) && !Number.isNaN(parsedTo.getTime())) {
      parsedFrom.setHours(0, 0, 0, 0);
      parsedTo.setHours(23, 59, 59, 999);
      const spanMs = Math.max(MS_PER_DAY, parsedTo.getTime() - parsedFrom.getTime());
      return {
        range: "custom",
        label: `${parsedFrom.toISOString().slice(0, 10)} to ${parsedTo.toISOString().slice(0, 10)}`,
        from: parsedFrom,
        to: parsedTo,
        previousFrom: new Date(parsedFrom.getTime() - spanMs),
        previousTo: new Date(parsedFrom.getTime() - 1),
      };
    }
  }

  if (raw === "all") {
    return {
      range: "all",
      label: "All Time",
      from: null,
      to: end,
      previousFrom: null,
      previousTo: null,
    };
  }

  if (raw === "ytd") {
    const from = new Date(Date.UTC(now.getUTCFullYear(), 0, 1, 0, 0, 0, 0));
    const spanMs = Math.max(MS_PER_DAY, end.getTime() - from.getTime());
    return {
      range: "ytd",
      label: "Year to Date",
      from,
      to: end,
      previousFrom: new Date(from.getTime() - spanMs),
      previousTo: new Date(from.getTime() - 1),
    };
  }

  const dayMap: Record<string, { key: ReportRangeKey; days: number; label: string }> = {
    "7d": { key: "7d", days: 7, label: "Last 7 Days" },
    "30d": { key: "30d", days: 30, label: "Last 30 Days" },
    "60d": { key: "60d", days: 60, label: "Last 60 Days" },
    "90d": { key: "90d", days: 90, label: "Last 90 Days" },
    "12m": { key: "12m", days: 365, label: "Last 12 Months" },
  };
  const chosen = dayMap[raw] ?? dayMap["90d"];
  const from = new Date(end.getTime() - chosen.days * MS_PER_DAY + 1);
  const previousTo = new Date(from.getTime() - 1);
  const previousFrom = new Date(previousTo.getTime() - chosen.days * MS_PER_DAY + 1);

  return {
    range: chosen.key,
    label: chosen.label,
    from,
    to: end,
    previousFrom,
    previousTo,
  };
}

function inRange(date: Date | null | undefined, from: Date | null, to: Date | null): boolean {
  if (!date) return false;
  if (from && date < from) return false;
  if (to && date > to) return false;
  return true;
}

function effectiveSlabValue(slab: ReportingSlab, bs: ReportingBirthstone | undefined): number {
  if (slab.salesQuotePrice != null && slab.salesQuotePrice > 0) {
    return slab.salesQuotePrice;
  }
  const pricePerSqFt = bs?.defaultPricePerSqFt ?? 0;
  return slab.sqFt * pricePerSqFt;
}

function formatBucketKey(date: Date, mode: "day" | "week" | "month"): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  if (mode === "month") return `${y}-${m}`;
  if (mode === "day") return `${y}-${m}-${d}`;
  // ISO week start (Monday)
  const copy = new Date(Date.UTC(y, date.getUTCMonth(), date.getUTCDate()));
  const day = copy.getUTCDay();
  const diff = (day === 0 ? -6 : 1) - day;
  copy.setUTCDate(copy.getUTCDate() + diff);
  return `${copy.getUTCFullYear()}-${String(copy.getUTCMonth() + 1).padStart(2, "0")}-${String(copy.getUTCDate()).padStart(2, "0")}`;
}

function bucketModeForWindow(window: ReportDateWindow): "day" | "week" | "month" {
  if (window.range === "7d" || window.range === "30d") return "day";
  if (window.range === "90d") return "week";
  if (window.range === "custom" && window.from) {
    const days = (window.to.getTime() - window.from.getTime()) / MS_PER_DAY;
    if (days <= 35) return "day";
    if (days <= 120) return "week";
  }
  return "month";
}

function facilityLabel(whId: number, facilityMap: Map<number, ReportingFacility>): string {
  const fac = facilityMap.get(whId);
  if (fac) return `${fac.name} (${fac.code})`;
  if (whId === 0) return "On The Water (OTW)";
  if (whId === 3) return "Sold / Closed";
  return WAREHOUSE_NAMES[whId] ?? `Site ${whId}`;
}

function facilityCode(whId: number, facilityMap: Map<number, ReportingFacility>): string {
  const fac = facilityMap.get(whId);
  if (fac) return fac.code;
  if (whId === 0) return "OTW";
  if (whId === 3) return "SOLD";
  return `S${whId}`;
}

export function buildBusinessReport(
  dataset: ReportingDataset,
  filters: ReportingFilters = {},
  now: Date = new Date(),
) {
  const window = resolveReportWindow(filters, now);
  const bucketMode = bucketModeForWindow(window);
  const facilityMap = new Map(dataset.facilities.map((f) => [f.whId, f]));
  const bsMap = new Map(dataset.birthstones.map((b) => [b.id, b]));
  const userByCode = new Map(dataset.users.map((u) => [u.userCode, u]));
  const clientByKey = new Map(dataset.clients.map((c) => [c.nameKey, c]));
  const clientById = new Map(dataset.clients.map((c) => [c.id, c]));

  const reportRows = (() => {
  const supplierFilter = filters.supplierCode?.trim().toUpperCase() || null;
  const facilityFilter =
    filters.facilityWhId !== undefined && filters.facilityWhId !== null && Number.isInteger(filters.facilityWhId)
      ? filters.facilityWhId
      : null;

  // Filter active slabs & containers according to optional facility/supplier filters
  const activeSlabsAll = dataset.slabs.filter((s) => s.status === 1);
  const filteredSlabs = activeSlabsAll.filter((s) => {
    if (facilityFilter !== null && s.whId !== facilityFilter) return false;
    if (supplierFilter) {
      const bs = bsMap.get(s.birthstoneId);
      if (!bs || bs.supplierId.toUpperCase() !== supplierFilter) return false;
    }
    return true;
  });

  const activeContainers = dataset.containers.filter((c) => {
    if (c.status !== 1) return false;
    if (facilityFilter !== null && c.whId !== facilityFilter) return false;
    if (supplierFilter) {
      const bs = bsMap.get(c.birthstoneId);
      if (!bs || bs.supplierId.toUpperCase() !== supplierFilter) return false;
    }
    return true;
  });

  const filteredInvoices = dataset.supplierInvoices.filter((inv) => {
    if (supplierFilter && inv.supplierCode.toUpperCase() !== supplierFilter) return false;
    return true;
  });

  const activeQuotes = dataset.quotes.filter((q) => q.status === 1);
  const invoicesById = new Map(dataset.invoices.map((invoice) => [invoice.id, invoice]));
  const quotesById = new Map(activeQuotes.map((quote) => [quote.id, quote]));
  const paidInvoices = dataset.invoices.filter((invoice) => invoice.status === "paid");
  const periodPaidInvoices = paidInvoices.filter((invoice) =>
    invoice.paidAt != null && inRange(invoice.paidAt, window.from, window.to),
  );
  const paidPayments = dataset.payments.filter((payment) => payment.status === "paid");
  const periodCollectedPayments = paidPayments.filter((payment) =>
    inRange(payment.paidAt ?? payment.createdAt, window.from, window.to),
  );
  const prevCollectedPayments =
    window.previousFrom && window.previousTo
      ? paidPayments.filter((payment) =>
          inRange(payment.paidAt ?? payment.createdAt, window.previousFrom, window.previousTo),
        )
      : [];
  const periodQuotes = activeQuotes.filter((q) => inRange(q.createdAt, window.from, window.to));
  const prevPeriodQuotes =
    window.previousFrom && window.previousTo
      ? activeQuotes.filter((q) => inRange(q.createdAt, window.previousFrom, window.previousTo))
      : [];

  const isPaid = (q: ReportingQuote) => q.stage === 4 || q.stage === 5 || q.paidAt != null;
  const isCancelled = (q: ReportingQuote) => q.stage === 0 || q.cancelledAt != null;
  const isOpen = (q: ReportingQuote) => !isPaid(q) && !isCancelled(q);

  const periodOpenQuotes = periodQuotes.filter(isOpen);
  const prevOpenQuotes = prevPeriodQuotes.filter(isOpen);
  const periodCancelledQuotes = periodQuotes.filter(isCancelled);
  return {
    supplierFilter,
    filteredSlabs,
    activeContainers,
    filteredInvoices,
    invoicesById,
    quotesById,
    periodPaidInvoices,
    periodCollectedPayments,
    prevCollectedPayments,
    periodQuotes,
    prevPeriodQuotes,
    isPaid,
    isCancelled,
    isOpen,
    periodOpenQuotes,
    prevOpenQuotes,
    periodCancelledQuotes,
  };
  })();
  const {
    supplierFilter,
    filteredSlabs,
    activeContainers,
    filteredInvoices,
    invoicesById,
    quotesById,
    periodPaidInvoices,
    periodCollectedPayments,
    prevCollectedPayments,
    periodQuotes,
    prevPeriodQuotes,
    isPaid,
    isCancelled,
    isOpen,
    periodOpenQuotes,
    prevOpenQuotes,
    periodCancelledQuotes,
  } = reportRows;

  // Executive KPIs
  const executiveMetrics = (() => {
  const collectedRevenue = round2(periodCollectedPayments.reduce((sum, payment) => sum + payment.amount, 0));
  const prevCollectedRevenue = round2(prevCollectedPayments.reduce((sum, payment) => sum + payment.amount, 0));
  const grossSales = round2(periodPaidInvoices.reduce((sum, invoice) => sum + invoice.subtotal, 0));
  const discountsGranted = round2(periodPaidInvoices.reduce((sum, invoice) => sum + invoice.discountTotal, 0));
  const discountRatePct = grossSales > 0 ? round1((discountsGranted / grossSales) * 100) : 0;
  const estimatedFees = round2(periodCollectedPayments.reduce((sum, payment) => sum + payment.amount * 0.029 + 0.3, 0));
  const netCollectedRevenue = round2(Math.max(0, collectedRevenue - estimatedFees));

  const openPipelineValue = round2(periodOpenQuotes.reduce((s, q) => s + q.totalAmount, 0));
  const prevOpenPipelineValue = round2(prevOpenQuotes.reduce((s, q) => s + q.totalAmount, 0));

  const decidedPeriodQuotes = periodQuotes.filter((q) => isPaid(q) || isCancelled(q));
  const conversionRatePct =
    periodQuotes.length > 0
      ? round1((periodQuotes.filter(isPaid).length / periodQuotes.length) * 100)
      : 0;
  const prevConversionRatePct =
    prevPeriodQuotes.length > 0
      ? round1((prevPeriodQuotes.filter(isPaid).length / prevPeriodQuotes.length) * 100)
      : 0;
  const winRateVsDecidedPct =
    decidedPeriodQuotes.length > 0
      ? round1((decidedPeriodQuotes.filter(isPaid).length / decidedPeriodQuotes.length) * 100)
      : 0;

  const avgDealSize =
    periodPaidInvoices.length > 0 ? round2(collectedRevenue / periodPaidInvoices.length) : 0;

  const closeDurations = periodPaidInvoices
    .map((invoice) => {
      const sourceQuote = quotesById.get(invoice.sourceQuoteId);
      const start = sourceQuote?.quotedAt ?? sourceQuote?.createdAt ?? invoice.issuedAt;
      return Math.max(0, (invoice.paidAt!.getTime() - start.getTime()) / MS_PER_DAY);
    });
  const avgDaysToClose =
    closeDurations.length > 0
      ? round1(closeDurations.reduce((a, b) => a + b, 0) / closeDurations.length)
      : 0;
  return {
    collectedRevenue,
    prevCollectedRevenue,
    grossSales,
    discountsGranted,
    discountRatePct,
    netCollectedRevenue,
    openPipelineValue,
    prevOpenPipelineValue,
    conversionRatePct,
    prevConversionRatePct,
    winRateVsDecidedPct,
    avgDealSize,
    avgDaysToClose,
  };
  })();
  const {
    collectedRevenue,
    prevCollectedRevenue,
    grossSales,
    discountsGranted,
    discountRatePct,
    netCollectedRevenue,
    openPipelineValue,
    prevOpenPipelineValue,
    conversionRatePct,
    prevConversionRatePct,
    winRateVsDecidedPct,
    avgDealSize,
    avgDaysToClose,
  } = executiveMetrics;

  // Inventory Valuation (on-hand = whId !== 3)
  const inventoryMetrics = (() => {
  const onHandSlabs = filteredSlabs.filter((s) => s.whId !== 3);
  const soldSlabs = filteredSlabs.filter((s) => s.whId === 3);
  const onHandRollup = buildInventoryRollups({
    slabs: onHandSlabs.map((slab) => ({
      id: slab.id,
      whId: slab.whId,
      movementStage: slab.movementStage,
      status: slab.status,
      sqFt: slab.sqFt,
    })),
  });
  const soldRollup = buildInventoryRollups({
    slabs: soldSlabs.map((slab) => ({
      id: slab.id,
      whId: slab.whId,
      movementStage: slab.movementStage,
      status: slab.status,
      sqFt: slab.sqFt,
    })),
  });
  const filteredInventoryRollup = buildInventoryRollups({
    slabs: filteredSlabs.map((slab) => ({
      id: slab.id,
      whId: slab.whId,
      movementStage: slab.movementStage,
      status: slab.status,
      sqFt: slab.sqFt,
    })),
  });
  const onHandSqFt = round2(onHandRollup.totalSquareFeet);
  const soldSqFt = round2(soldRollup.totalSquareFeet);
  const inventoryRetailValue = round2(
    onHandSlabs.reduce((s, x) => s + effectiveSlabValue(x, bsMap.get(x.birthstoneId)), 0),
  );
  const soldRetailValue = round2(
    soldSlabs.reduce((s, x) => s + effectiveSlabValue(x, bsMap.get(x.birthstoneId)), 0),
  );
  const lockedSlabsCount = onHandSlabs.filter((s) => s.activeQuoteId != null).length;
  const availableShowroomSlabs = onHandSlabs.filter(
    (s) => s.movementStage === 15 && s.activeQuoteId == null,
  ).length;

  const periodSupplierInvoices = filteredInvoices.filter((inv) =>
    inRange(inv.createdAt, window.from, window.to),
  );
  const landedSpendPeriod = round2(
    periodSupplierInvoices.reduce((s, inv) => s + (inv.totalAmount ?? 0), 0),
  );
  const totalLandedSpendAll = round2(
    filteredInvoices.reduce((s, inv) => s + (inv.totalAmount ?? 0), 0),
  );
  return {
    onHandSlabs,
    onHandRollup,
    soldRollup,
    filteredInventoryRollup,
    onHandSqFt,
    soldSqFt,
    inventoryRetailValue,
    soldRetailValue,
    lockedSlabsCount,
    availableShowroomSlabs,
    landedSpendPeriod,
    totalLandedSpendAll,
  };
  })();
  const {
    onHandSlabs,
    onHandRollup,
    soldRollup,
    filteredInventoryRollup,
    onHandSqFt,
    soldSqFt,
    inventoryRetailValue,
    soldRetailValue,
    lockedSlabsCount,
    availableShowroomSlabs,
    landedSpendPeriod,
    totalLandedSpendAll,
  } = inventoryMetrics;

  // Movement Memos in period
  const movementMetrics = (() => {
  const periodMemos = dataset.memos.filter((m) => inRange(m.createdAt, window.from, window.to));
  const prevPeriodMemos =
    window.previousFrom && window.previousTo
      ? dataset.memos.filter((m) => inRange(m.createdAt, window.previousFrom, window.previousTo))
      : [];
  const rollbackCount = periodMemos.filter((m) => m.isRollback).length;
  const qaConfirmedCount = periodMemos.filter((m) => m.qaConfirmed).length;
  const rollbackRatePct =
    periodMemos.length > 0 ? round1((rollbackCount / periodMemos.length) * 100) : 0;
  const qaRatePct =
    periodMemos.length > 0 ? round1((qaConfirmedCount / periodMemos.length) * 100) : 100;
  return { periodMemos, prevPeriodMemos, rollbackCount, rollbackRatePct, qaRatePct };
  })();
  const { periodMemos, prevPeriodMemos, rollbackCount, rollbackRatePct, qaRatePct } = movementMetrics;

  // 1. Revenue & Pipeline Trend
  const revenueTrend = (() => {
    const revBucketMap = new Map<
    string,
    {
      bucket: string;
      collectedRevenue: number;
      pipelineCreated: number;
      discounts: number;
      quotesCreated: number;
      paidDeals: number;
    }
    >();
    const ensureRevBucket = (key: string) => {
      let row = revBucketMap.get(key);
      if (!row) {
        row = {
          bucket: key,
          collectedRevenue: 0,
          pipelineCreated: 0,
          discounts: 0,
          quotesCreated: 0,
          paidDeals: 0,
        };
        revBucketMap.set(key, row);
      }
      return row;
    };

    for (const q of periodQuotes) {
      const b = ensureRevBucket(formatBucketKey(q.createdAt, bucketMode));
      b.quotesCreated += 1;
      if (!isCancelled(q)) {
        b.pipelineCreated = round2(b.pipelineCreated + q.totalAmount);
      }
    }
    for (const payment of periodCollectedPayments) {
      const b = ensureRevBucket(formatBucketKey(payment.paidAt ?? payment.createdAt, bucketMode));
      b.collectedRevenue = round2(b.collectedRevenue + payment.amount);
    }
    for (const invoice of periodPaidInvoices) {
      const b = ensureRevBucket(formatBucketKey(invoice.paidAt!, bucketMode));
      b.discounts = round2(b.discounts + invoice.discountTotal);
      b.paidDeals += 1;
    }
    return Array.from(revBucketMap.values()).sort((a, b) =>
      a.bucket.localeCompare(b.bucket),
    );
  })();

  // 2. Quote Funnel
  const quoteFunnel = (() => {
    const funnelDefs = [
      { key: "draft", label: "Draft / Unsent", match: (q: ReportingQuote) => q.stage === -1 && !isPaid(q) && !isCancelled(q) },
      { key: "quoted", label: "Quoted (Locked)", match: (q: ReportingQuote) => q.stage === 1 && !isPaid(q) && !isCancelled(q) },
      { key: "invoiced", label: "Invoiced / Payment Pending", match: (q: ReportingQuote) => (q.stage === 2 || q.stage === 3) && !isPaid(q) && !isCancelled(q) },
      { key: "paid", label: "Paid & Closed", match: isPaid },
      { key: "cancelled", label: "Cancelled / Released", match: isCancelled },
    ];
    return funnelDefs.map((def) => {
      const rows = periodQuotes.filter(def.match);
      return {
        key: def.key,
        label: def.label,
        count: rows.length,
        value: round2(rows.reduce((s, q) => s + q.totalAmount, 0)),
        sharePct: periodQuotes.length > 0 ? round1((rows.length / periodQuotes.length) * 100) : 0,
      };
    });
  })();

  // 3. Sales Rep Leaderboard (seeded with ALL active Sales reps + ranked + goals/coverage/aging)
  const goalByRepCode = new Map<string, ReportingSalesGoal>(
    (dataset.salesGoals ?? []).map((g) => [g.salesRepUserId, g]),
  );
  const { salesReps, teamSummary } = (() => {
    type RepSummary = {
      repCode: string;
      repName: string;
      initials: string;
      totalQuotes: number;
      paidDeals: number;
      cancelledQuotes: number;
      openQuotes: number;
      collectedRevenue: number;
      quotedRevenue: number;
      openPipeline: number;
      discountsGiven: number;
      closeDaysSum: number;
      closeDaysCount: number;
      openQuoteDates: Date[];
      openInvoiceDates: Date[];
    };
    const repMap = new Map<string, RepSummary>();
    const ensureRep = (code: string, initials?: string | null): RepSummary => {
      const existing = repMap.get(code);
      if (existing) return existing;
      const user = userByCode.get(code);
      const rep: RepSummary = {
        repCode: code,
        repName: user?.fullName ?? code,
        initials: user?.initials ?? initials ?? "--",
        totalQuotes: 0,
        paidDeals: 0,
        cancelledQuotes: 0,
        openQuotes: 0,
        collectedRevenue: 0,
        quotedRevenue: 0,
        openPipeline: 0,
        discountsGiven: 0,
        closeDaysSum: 0,
        closeDaysCount: 0,
        openQuoteDates: [],
        openInvoiceDates: [],
      };
      repMap.set(code, rep);
      return rep;
    };

    // Seed ALL active Sales reps so every salesperson appears on the leaderboard even with 0 quotes
    for (const u of dataset.users) {
      if (u.isActive !== false && isSalesRepUser({ team: u.team ?? "", role: u.role })) {
        ensureRep(u.userCode, u.initials);
      }
    }

    const addQuote = (q: ReportingQuote) => {
      const code = q.salesRepUserId || q.employeeInitials || "UNASSIGNED";
      const rep = ensureRep(code, q.employeeInitials);
      rep.totalQuotes += 1;
      if (q.stage >= 1) rep.quotedRevenue = round2(rep.quotedRevenue + q.totalAmount);
      if (isCancelled(q)) {
        rep.cancelledQuotes += 1;
      } else if (isOpen(q)) {
        rep.openQuotes += 1;
        rep.openPipeline = round2(rep.openPipeline + q.totalAmount);
        if (q.stage >= 2 || q.invoiceCode || q.invoicedAt) {
          rep.openInvoiceDates.push(q.invoicedAt ?? q.createdAt);
        } else {
          rep.openQuoteDates.push(q.quotedAt ?? q.createdAt);
        }
      }
    };
    const addPaidInvoice = (invoice: ReportingInvoice) => {
      const code = invoice.salesRepUserId || invoice.employeeInitials || "UNASSIGNED";
      const rep = ensureRep(code, invoice.employeeInitials);
      rep.paidDeals += 1;
      rep.discountsGiven = round2(rep.discountsGiven + invoice.discountTotal);
      const sourceQuote = quotesById.get(invoice.sourceQuoteId);
      const start = sourceQuote?.quotedAt ?? sourceQuote?.createdAt ?? invoice.issuedAt;
      rep.closeDaysSum += Math.max(0, (invoice.paidAt!.getTime() - start.getTime()) / MS_PER_DAY);
      rep.closeDaysCount += 1;
    };
    const addPayment = (payment: ReportingPayment) => {
      const invoice = invoiceForPayment(payment, invoicesById);
      const quote = quoteForPayment(payment, invoice, quotesById);
      const code = firstNonEmptyText(
        invoice?.salesRepUserId,
        quote?.salesRepUserId,
        invoice?.employeeInitials,
        quote?.employeeInitials,
      );
      const rep = ensureRep(code, invoice?.employeeInitials ?? quote?.employeeInitials ?? "--");
      rep.collectedRevenue = round2(rep.collectedRevenue + payment.amount);
    };
    periodQuotes.forEach(addQuote);
    periodPaidInvoices.forEach(addPaidInvoice);
    periodCollectedPayments.forEach(addPayment);

    const sortedReps = Array.from(repMap.values())
      .map((r) => {
        const goalRef = extractRepRevenueGoal(goalByRepCode.get(r.repCode));
        const goalActual = goalRef?.kpi === "quoted_revenue" ? r.quotedRevenue : r.collectedRevenue;
        const remainingGoal = goalRef ? round2(Math.max(0, goalRef.target - goalActual)) : null;
        const pipeCoverage =
          remainingGoal !== null && remainingGoal > 0
            ? round2(r.openPipeline / remainingGoal)
            : null;
        const decided = r.paidDeals + r.cancelledQuotes;
        return {
          repCode: r.repCode,
          repName: r.repName,
          initials: r.initials,
          totalQuotes: r.totalQuotes,
          paidDeals: r.paidDeals,
          openQuotes: r.openQuotes,
          cancelledQuotes: r.cancelledQuotes,
          collectedRevenue: r.collectedRevenue,
          quotedRevenue: r.quotedRevenue,
          openPipeline: r.openPipeline,
          discountsGiven: r.discountsGiven,
          winRatePct: decided > 0 ? round1((r.paidDeals / decided) * 100) : 0,
          avgDealSize: r.paidDeals > 0 ? round2(r.collectedRevenue / r.paidDeals) : 0,
          avgDaysToClose: r.closeDaysCount > 0 ? round1(r.closeDaysSum / r.closeDaysCount) : 0,
          revenueGoal: goalRef?.target ?? null,
          remainingRevenueGoal: remainingGoal,
          pipelineCoverage: pipeCoverage,
          avgOpenQuoteAgeDays: computeMeanAgeDays(r.openQuoteDates, now),
          avgOpenInvoiceAgeDays: computeMeanAgeDays(r.openInvoiceDates, now),
          _openQuoteDates: r.openQuoteDates,
          _openInvoiceDates: r.openInvoiceDates,
          _goalActual: goalRef ? goalActual : 0,
        };
      })
      .sort(
        (a, b) =>
          b.collectedRevenue - a.collectedRevenue ||
          b.openPipeline - a.openPipeline ||
          b.totalQuotes - a.totalQuotes ||
          a.repName.localeCompare(b.repName),
      );

    const rankedReps = sortedReps.map(({ _openQuoteDates: _q, _openInvoiceDates: _i, _goalActual: _g, ...rest }, idx) => ({
      rank: idx + 1,
      ...rest,
    }));

    const allOpenQuoteDates = sortedReps.flatMap((r) => r._openQuoteDates);
    const allOpenInvoiceDates = sortedReps.flatMap((r) => r._openInvoiceDates);
    const totalPaidDeals = sortedReps.reduce((s, r) => s + r.paidDeals, 0);
    const totalCancelled = sortedReps.reduce((s, r) => s + r.cancelledQuotes, 0);
    const totalDecided = totalPaidDeals + totalCancelled;
    const totalCollected = round2(sortedReps.reduce((s, r) => s + r.collectedRevenue, 0));
    const totalOpenPipe = round2(sortedReps.reduce((s, r) => s + r.openPipeline, 0));
    const totalOpenCount = sortedReps.reduce((s, r) => s + r.openQuotes, 0);
    const totalGoalSum = round2(sortedReps.reduce((s, r) => s + (r.revenueGoal ?? 0), 0));
    const totalGoalActual = round2(sortedReps.reduce((s, r) => s + r._goalActual, 0));
    const hasTeamGoal = totalGoalSum > 0;
    const teamRemainingGoal = hasTeamGoal ? round2(Math.max(0, totalGoalSum - totalGoalActual)) : null;
    const teamPipeCoverage =
      teamRemainingGoal !== null && teamRemainingGoal > 0
        ? round2(totalOpenPipe / teamRemainingGoal)
        : null;
    const teamPipeGap =
      teamRemainingGoal !== null ? round2(Math.max(0, teamRemainingGoal * 3 - totalOpenPipe)) : null;

    return {
      salesReps: rankedReps,
      teamSummary: {
        totalActiveReps: rankedReps.length,
        teamWinRatePct: totalDecided > 0 ? round1((totalPaidDeals / totalDecided) * 100) : 0,
        teamAvgDealSize: totalPaidDeals > 0 ? round2(totalCollected / totalPaidDeals) : 0,
        teamAvgOpenQuoteSize: totalOpenCount > 0 ? round2(totalOpenPipe / totalOpenCount) : 0,
        teamAvgOpenQuoteAgeDays: computeMeanAgeDays(allOpenQuoteDates, now),
        teamAvgOpenInvoiceAgeDays: computeMeanAgeDays(allOpenInvoiceDates, now),
        teamRevenueGoal: hasTeamGoal ? totalGoalSum : null,
        teamRevenueActual: hasTeamGoal ? totalGoalActual : totalCollected,
        teamRemainingRevenueGoal: teamRemainingGoal,
        teamRevenueGoalProgressPct: hasTeamGoal ? round1(Math.min(100, (totalGoalActual / totalGoalSum) * 100)) : null,
        teamOpenPipeline: totalOpenPipe,
        teamPipelineCoverage: teamPipeCoverage,
        teamPipelineGap: teamPipeGap,
      },
    };
  })();

  // 4. Top Clients & Client Segments
  const { topClients, clientSegments } = (() => {
  type ClientAggregate = {
      clientName: string;
      tags: string[];
      quoteCount: number;
      paidDeals: number;
      collectedRevenue: number;
      openPipeline: number;
      lastActivityAt: Date;
  };
  const clientAggMap = new Map<string, ClientAggregate>();
  const ensureClient = (
    key: string,
    clientName: string,
    tags: string[],
    activityAt: Date,
  ): ClientAggregate => {
    const existing = clientAggMap.get(key);
    if (existing) return existing;
    const entry: ClientAggregate = {
      clientName,
      tags,
      quoteCount: 0,
      paidDeals: 0,
      collectedRevenue: 0,
      openPipeline: 0,
      lastActivityAt: activityAt,
    };
    clientAggMap.set(key, entry);
    return entry;
  };
  const addQuote = (q: ReportingQuote) => {
    const nameKey = q.clientName.trim().toLowerCase();
    const hasClientId = q.stage < 2 && q.clientId != null;
    const matchedClient = hasClientId ? clientById.get(q.clientId!) : clientByKey.get(nameKey);
    const key = hasClientId ? `client:${q.clientId}` : `name:${nameKey}`;
    const entry = ensureClient(key, matchedClient?.name ?? q.clientName, matchedClient?.tags ?? [], q.createdAt);
    entry.quoteCount += 1;
    if (q.createdAt > entry.lastActivityAt) entry.lastActivityAt = q.createdAt;
    if (isOpen(q)) {
      entry.openPipeline = round2(entry.openPipeline + q.totalAmount);
    }
  };
  const addPaidInvoice = (invoice: ReportingInvoice) => {
    const matchedClient = invoice.clientId == null ? undefined : clientById.get(invoice.clientId);
    const key = invoice.clientId == null
      ? `name:${invoice.clientName.trim().toLowerCase()}`
      : `client:${invoice.clientId}`;
    const entry = ensureClient(key, matchedClient?.name ?? invoice.clientName, matchedClient?.tags ?? [], invoice.paidAt!);
    entry.paidDeals += 1;
    if (invoice.paidAt! > entry.lastActivityAt) entry.lastActivityAt = invoice.paidAt!;
  };
  const addPayment = (payment: ReportingPayment) => {
    const invoice = invoiceForPayment(payment, invoicesById);
    const quote = quoteForPayment(payment, invoice, quotesById);
    const clientId = invoice?.clientId ?? quote?.clientId ?? null;
    const clientName = invoice?.clientName ?? quote?.clientName ?? "Unassigned Client";
    const { matchedClient, key } = clientReference(clientId, clientName, clientById);
    const activityAt = payment.paidAt ?? payment.createdAt;
    const entry = ensureClient(key, matchedClient?.name ?? clientName, matchedClient?.tags ?? [], activityAt);
    entry.collectedRevenue = round2(entry.collectedRevenue + payment.amount);
    if (activityAt > entry.lastActivityAt) entry.lastActivityAt = activityAt;
  };
  periodQuotes.forEach(addQuote);
  periodPaidInvoices.forEach(addPaidInvoice);
  periodCollectedPayments.forEach(addPayment);
  const topClients = Array.from(clientAggMap.values())
    .map((c) => ({
      clientName: c.clientName,
      tags: c.tags,
      quoteCount: c.quoteCount,
      paidDeals: c.paidDeals,
      collectedRevenue: c.collectedRevenue,
      openPipeline: c.openPipeline,
      avgDealSize: c.paidDeals > 0 ? round2(c.collectedRevenue / c.paidDeals) : 0,
      lastActivityAt: c.lastActivityAt.toISOString(),
    }))
    .sort((a, b) => b.collectedRevenue - a.collectedRevenue || b.openPipeline - a.openPipeline)
    .slice(0, 20);

  const clientSegments = (() => {
    const segmentMap = new Map<string, { segment: string; clients: number; revenue: number; pipeline: number }>();
    for (const client of clientAggMap.values()) {
      const tags = client.tags.length > 0 ? client.tags : ["untagged"];
      for (const tag of tags) {
        const segment = segmentMap.get(tag) ?? { segment: tag, clients: 0, revenue: 0, pipeline: 0 };
        segment.clients += 1;
        segment.revenue = round2(segment.revenue + client.collectedRevenue);
        segment.pipeline = round2(segment.pipeline + client.openPipeline);
        segmentMap.set(tag, segment);
      }
    }
    return Array.from(segmentMap.values()).sort(
      (a, b) => b.revenue - a.revenue || b.pipeline - a.pipeline,
    );
  })();
  return { topClients, clientSegments };
  })();

  // 5. Facility Breakdown (dynamic organization_facilities)
  const rollupByWarehouse = new Map(filteredInventoryRollup.byWarehouse.map((row) => [row.whId, row]));
  const facilityBreakdown = [0, 1, 2, 3].map((whId) => {
    const rows = filteredSlabs.filter((s) => s.whId === whId);
    const rollup = rollupByWarehouse.get(whId);
    const sqFt = round2(rollup?.squareFeet ?? 0);
    const value = round2(rows.reduce((sum, s) => sum + effectiveSlabValue(s, bsMap.get(s.birthstoneId)), 0));
    return {
      whId,
      code: facilityCode(whId, facilityMap),
      name: facilityLabel(whId, facilityMap),
      slabCount: rollup?.slabCount ?? 0,
      sqFt,
      estimatedValue: value,
      sharePct: filteredSlabs.length > 0 ? round1((rows.length / filteredSlabs.length) * 100) : 0,
    };
  });

  // 6. Stone Class & Species Mix
  const { stoneClassMix, topSpecies } = (() => {
  const classMap = new Map<
    string,
    { stoneClass: string; onHandSlabs: number; soldSlabs: number; onHandSqFt: number; onHandValue: number }
  >();
  const speciesMap = new Map<
    string,
    {
      species: string;
      stoneClass: string;
      finish: string;
      onHandSlabs: number;
      soldSlabs: number;
      onHandSqFt: number;
      soldSqFt: number;
      onHandValue: number;
      priceSum: number;
      priceCount: number;
    }
  >();

  for (const s of filteredSlabs) {
    const bs = bsMap.get(s.birthstoneId);
    const stoneClass = bs?.stoneClassName || "Uncategorized";
    const species = bs?.stoneSpeciesName || "Unknown Species";
    const finish = bs?.stoneFinishName || "Standard";
    const val = effectiveSlabValue(s, bs);
    const sold = s.whId === 3;

    const cls = classMap.get(stoneClass) ?? {
      stoneClass,
      onHandSlabs: 0,
      soldSlabs: 0,
      onHandSqFt: 0,
      onHandValue: 0,
    };
    if (sold) {
      cls.soldSlabs += 1;
    } else {
      cls.onHandSlabs += 1;
      cls.onHandSqFt = round2(cls.onHandSqFt + s.sqFt);
      cls.onHandValue = round2(cls.onHandValue + val);
    }
    classMap.set(stoneClass, cls);

    const spKey = `${species}||${finish}`;
    const sp = speciesMap.get(spKey) ?? {
      species,
      stoneClass,
      finish,
      onHandSlabs: 0,
      soldSlabs: 0,
      onHandSqFt: 0,
      soldSqFt: 0,
      onHandValue: 0,
      priceSum: 0,
      priceCount: 0,
    };
    if (sold) {
      sp.soldSlabs += 1;
      sp.soldSqFt = round2(sp.soldSqFt + s.sqFt);
    } else {
      sp.onHandSlabs += 1;
      sp.onHandSqFt = round2(sp.onHandSqFt + s.sqFt);
      sp.onHandValue = round2(sp.onHandValue + val);
    }
    if (bs?.defaultPricePerSqFt) {
      sp.priceSum += bs.defaultPricePerSqFt;
      sp.priceCount += 1;
    }
    speciesMap.set(spKey, sp);
  }

  const stoneClassMix = Array.from(classMap.values())
    .map((c) => {
      const total = c.onHandSlabs + c.soldSlabs;
      return {
        ...c,
        sellThroughPct: total > 0 ? round1((c.soldSlabs / total) * 100) : 0,
      };
    })
    .sort((a, b) => b.onHandValue - a.onHandValue || b.onHandSlabs - a.onHandSlabs);

  const topSpecies = Array.from(speciesMap.values())
    .map((sp) => {
      const total = sp.onHandSlabs + sp.soldSlabs;
      return {
        species: sp.species,
        stoneClass: sp.stoneClass,
        finish: sp.finish,
        onHandSlabs: sp.onHandSlabs,
        soldSlabs: sp.soldSlabs,
        onHandSqFt: sp.onHandSqFt,
        soldSqFt: sp.soldSqFt,
        onHandValue: sp.onHandValue,
        avgPricePerSqFt: sp.priceCount > 0 ? round2(sp.priceSum / sp.priceCount) : 0,
        sellThroughPct: total > 0 ? round1((sp.soldSlabs / total) * 100) : 0,
      };
    })
    .sort((a, b) => b.onHandValue - a.onHandValue || b.onHandSlabs - a.onHandSlabs)
    .slice(0, 20);
  return { stoneClassMix, topSpecies };
  })();

  // 7. Slab Aging & Slow-Moving Alerts (unsold slabs)
  const { agingBuckets, slowMovingSlabs } = (() => {
  const agingDefs = [
    { key: "0-30", label: "0–30 Days", min: 0, max: 30 },
    { key: "31-60", label: "31–60 Days", min: 31, max: 60 },
    { key: "61-90", label: "61–90 Days", min: 61, max: 90 },
    { key: "90+", label: "90+ Days", min: 91, max: Infinity },
  ];
  const agingBuckets = agingDefs.map((b) => ({
    key: b.key,
    label: b.label,
    slabCount: 0,
    sqFt: 0,
    estimatedValue: 0,
  }));

  const slowMovingCandidates: Array<{
    id: number;
    qbrSlabId: string;
    species: string;
    stoneClass: string;
    facilityCode: string;
    denCode: string;
    sqFt: number;
    estimatedValue: number;
    daysOnHand: number;
    lockedInQuote: boolean;
  }> = [];

  for (const s of onHandSlabs) {
    const days = Math.max(0, Math.floor((now.getTime() - s.createdAt.getTime()) / MS_PER_DAY));
    const bs = bsMap.get(s.birthstoneId);
    const val = round2(effectiveSlabValue(s, bs));
    const idx = agingDefs.findIndex((d) => days >= d.min && days <= d.max);
    if (idx >= 0) {
      agingBuckets[idx].slabCount += 1;
      agingBuckets[idx].sqFt = round2(agingBuckets[idx].sqFt + s.sqFt);
      agingBuckets[idx].estimatedValue = round2(agingBuckets[idx].estimatedValue + val);
    }
    slowMovingCandidates.push({
      id: s.id,
      qbrSlabId: s.qbrSlabId,
      species: bs?.stoneSpeciesName ?? "Unknown",
      stoneClass: bs?.stoneClassName ?? "Uncategorized",
      facilityCode: facilityCode(s.whId, facilityMap),
      denCode: s.denCode,
      sqFt: round2(s.sqFt),
      estimatedValue: val,
      daysOnHand: days,
      lockedInQuote: s.activeQuoteId != null,
    });
  }
  const slowMovingSlabs = slowMovingCandidates
    .sort((a, b) => b.daysOnHand - a.daysOnHand || b.estimatedValue - a.estimatedValue)
    .slice(0, 25);
  return { agingBuckets, slowMovingSlabs };
  })();

  // 8. Supplier Scorecard
  const supplierScorecard = (() => {
  const supplierAgg = new Map<
    string,
    {
      supplierCode: string;
      supplierName: string;
      country: string | null;
      invoiceCount: number;
      physicalContainers: Set<string>;
      otwContainers: Set<string>;
      landedSpend: number;
      totalSlabs: number;
      onHandSlabs: number;
      soldSlabs: number;
      totalSqFt: number;
      estimatedRetailValue: number;
    }
  >();
  const ensureSup = (code: string, name: string, country: string | null = null) => {
    const key = code.trim().toUpperCase();
    let row = supplierAgg.get(key);
    if (!row) {
      row = {
        supplierCode: key,
        supplierName: name || key,
        country,
        invoiceCount: 0,
        physicalContainers: new Set(),
        otwContainers: new Set(),
        landedSpend: 0,
        totalSlabs: 0,
        onHandSlabs: 0,
        soldSlabs: 0,
        totalSqFt: 0,
        estimatedRetailValue: 0,
      };
      supplierAgg.set(key, row);
    }
    if (!row.country && country) row.country = country;
    return row;
  };

  const addSupplier = (sup: ReportingSupplier) => {
    if (supplierFilter && sup.supplierCode.toUpperCase() !== supplierFilter) return;
    ensureSup(sup.supplierCode, sup.name, sup.country);
  };
  const addInvoice = (inv: ReportingSupplierInvoice) => {
    const row = ensureSup(inv.supplierCode, inv.supplierName);
    row.invoiceCount += 1;
    row.landedSpend = round2(row.landedSpend + (inv.totalAmount ?? 0));
    const norm = getPhysicalContainerNumber(inv.containerNumber);
    if (norm) {
      row.physicalContainers.add(norm);
      if (inv.movementStage <= 4) row.otwContainers.add(norm);
    }
  };
  const addContainer = (c: ReportingContainer) => {
    const bs = bsMap.get(c.birthstoneId);
    if (!bs) return;
    const row = ensureSup(bs.supplierId, bs.supplierName);
    const norm = getPhysicalContainerNumber(c.containerNumber);
    if (norm) {
      row.physicalContainers.add(norm);
      if (c.whId === 0) row.otwContainers.add(norm);
    }
  };
  const addSlab = (s: ReportingSlab) => {
    const bs = bsMap.get(s.birthstoneId);
    if (!bs) return;
    const row = ensureSup(bs.supplierId, bs.supplierName);
    row.totalSlabs += 1;
    row.totalSqFt = round2(row.totalSqFt + s.sqFt);
    row.estimatedRetailValue = round2(row.estimatedRetailValue + effectiveSlabValue(s, bs));
    if (s.whId === 3) row.soldSlabs += 1;
    else row.onHandSlabs += 1;
  };
  dataset.suppliers.forEach(addSupplier);
  filteredInvoices.forEach(addInvoice);
  activeContainers.forEach(addContainer);
  filteredSlabs.forEach(addSlab);

  return Array.from(supplierAgg.values())
    .map((r) => ({
      supplierCode: r.supplierCode,
      supplierName: r.supplierName,
      country: r.country,
      invoiceCount: r.invoiceCount,
      containerCount: r.physicalContainers.size,
      otwContainerCount: r.otwContainers.size,
      landedSpend: r.landedSpend,
      totalSlabs: r.totalSlabs,
      onHandSlabs: r.onHandSlabs,
      soldSlabs: r.soldSlabs,
      totalSqFt: r.totalSqFt,
      estimatedRetailValue: r.estimatedRetailValue,
      sellThroughPct: r.totalSlabs > 0 ? round1((r.soldSlabs / r.totalSlabs) * 100) : 0,
      retailMultiple: r.landedSpend > 0 ? round2(r.estimatedRetailValue / r.landedSpend) : null,
    }))
    .sort((a, b) => b.estimatedRetailValue - a.estimatedRetailValue || b.landedSpend - a.landedSpend);
  })();

  // 9. Operations & Movement Velocity
  const { movementTrend, operatorVelocity, stageDistribution, activeOtwContainers } = (() => {
  const moveBucketMap = new Map<string, { bucket: string; advances: number; rollbacks: number; total: number }>();
  const opMap = new Map<string, { operator: string; total: number; rollbacks: number; qaConfirmed: number }>();

  for (const m of periodMemos) {
    const key = formatBucketKey(m.createdAt, bucketMode);
    const b = moveBucketMap.get(key) ?? { bucket: key, advances: 0, rollbacks: 0, total: 0 };
    b.total += 1;
    if (m.isRollback) b.rollbacks += 1;
    else b.advances += 1;
    moveBucketMap.set(key, b);

    const opKey = m.performedBy || "system";
    const op = opMap.get(opKey) ?? { operator: opKey, total: 0, rollbacks: 0, qaConfirmed: 0 };
    op.total += 1;
    if (m.isRollback) op.rollbacks += 1;
    if (m.qaConfirmed) op.qaConfirmed += 1;
    opMap.set(opKey, op);
  }

  const movementTrend = Array.from(moveBucketMap.values()).sort((a, b) =>
    a.bucket.localeCompare(b.bucket),
  );

  const operatorVelocity = Array.from(opMap.values())
    .map((o) => {
      const u = userByCode.get(o.operator);
      return {
        operatorCode: o.operator,
        operatorName: u?.fullName ?? o.operator,
        movements: o.total,
        rollbacks: o.rollbacks,
        qaConfirmedRatePct: o.total > 0 ? round1((o.qaConfirmed / o.total) * 100) : 100,
        rollbackRatePct: o.total > 0 ? round1((o.rollbacks / o.total) * 100) : 0,
      };
    })
    .sort((a, b) => b.movements - a.movements)
    .slice(0, 15);

  const stageCountsMap = new Map<number, number>();
  for (const s of filteredSlabs) {
    stageCountsMap.set(s.movementStage, (stageCountsMap.get(s.movementStage) ?? 0) + 1);
  }
  const stageDistribution = Array.from(stageCountsMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([stage, count]) => {
      const def = getStageDef(stage);
      const whId = Number(def.denPattern.split(".")[0]) || 0;
      return {
        stage,
        denPattern: def.denPattern,
        label: def.warehouseEvent,
        whId,
        facilityCode: facilityCode(whId, facilityMap),
        count,
      };
    });

  const activeOtwContainers = new Set(
    activeContainers
      .filter((c) => c.whId === 0)
      .map((c) => getPhysicalContainerNumber(c.containerNumber)),
  ).size;
  return { movementTrend, operatorVelocity, stageDistribution, activeOtwContainers };
  })();

  return {
    generatedAt: now.toISOString(),
    organizationName: dataset.organizationName,
    window: {
      range: window.range,
      label: window.label,
      from: window.from ? window.from.toISOString() : null,
      to: window.to.toISOString(),
      bucketMode,
    },
    filterOptions: {
      facilities: [0, 1, 2, 3].map((whId) => ({
        whId,
        code: facilityCode(whId, facilityMap),
        name: facilityLabel(whId, facilityMap),
      })),
      suppliers: Array.from(
        new Map(
          dataset.suppliers.map((s) => [s.supplierCode.toUpperCase(), { code: s.supplierCode.toUpperCase(), name: s.name }]),
        ).values(),
      ).sort((a, b) => a.name.localeCompare(b.name)),
    },
    executive: {
      collectedRevenue,
      collectedRevenueDeltaPct: pctDelta(collectedRevenue, prevCollectedRevenue),
      grossSales,
      discountsGranted,
      discountRatePct,
      netCollectedRevenue,
      openPipelineValue,
      openPipelineDeltaPct: pctDelta(openPipelineValue, prevOpenPipelineValue),
      totalQuotes: periodQuotes.length,
      quotesDeltaPct: pctDelta(periodQuotes.length, prevPeriodQuotes.length),
      paidDealsCount: periodPaidInvoices.length,
      openQuotesCount: periodOpenQuotes.length,
      cancelledQuotesCount: periodCancelledQuotes.length,
      conversionRatePct,
      conversionDeltaPts:
        window.previousFrom ? round1(conversionRatePct - prevConversionRatePct) : null,
      winRateVsDecidedPct,
      avgDealSize,
      avgDaysToClose,
      inventoryRetailValue,
      soldRetailValue,
      onHandSqFt,
      soldSqFt,
      onHandSlabsCount: onHandRollup.totalSlabs,
      soldSlabsCount: soldRollup.totalSlabs,
      availableShowroomSlabs,
      lockedSlabsCount,
      landedSpendPeriod,
      totalLandedSpendAll,
      movementsCount: periodMemos.length,
      movementsDeltaPct: pctDelta(periodMemos.length, prevPeriodMemos.length),
      qaRatePct,
      rollbackRatePct,
      activeOtwContainers,
    },
    sales: {
      revenueTrend,
      quoteFunnel,
      salesReps,
      teamSummary,
      topClients,
      clientSegments,
    },
    inventory: {
      facilityBreakdown,
      stoneClassMix,
      topSpecies,
      agingBuckets,
      slowMovingSlabs,
    },
    suppliers: {
      scorecard: supplierScorecard,
    },
    operations: {
      movementTrend,
      stageDistribution,
      operatorVelocity,
      totalMovements: periodMemos.length,
      rollbackCount,
      qaRatePct,
      rollbackRatePct,
      activeOtwContainers,
    },
  };
}

export type BusinessReportPayload = ReturnType<typeof buildBusinessReport>;

function csvCell(value: unknown): string {
  const s = value == null ? "" : String(value);
  return `"${s.replace(/"/g, '""')}"`;
}

function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\n");
}

export function buildReportingCsv(
  report: BusinessReportPayload,
  section: ReportExportSection,
): { filename: string; csv: string } {
  const stamp = report.generatedAt.slice(0, 10);
  const slug = `${section}-${report.window.range}-${stamp}.csv`;

  switch (section) {
    case "executive":
      return {
        filename: `etch-executive-${report.window.range}-${stamp}.csv`,
        csv: toCsv(
          ["Metric", "Value"],
          [
            ["Organization", report.organizationName],
            ["Window", report.window.label],
            ["Collected Revenue (USD)", report.executive.collectedRevenue],
            ["Net Collected Revenue (USD)", report.executive.netCollectedRevenue],
            ["Discounts Granted (USD)", report.executive.discountsGranted],
            ["Discount Rate (%)", report.executive.discountRatePct],
            ["Open Pipeline Value (USD)", report.executive.openPipelineValue],
            ["Total Quotes", report.executive.totalQuotes],
            ["Paid Deals", report.executive.paidDealsCount],
            ["Quote-to-Paid Conversion (%)", report.executive.conversionRatePct],
            ["Avg Deal Size (USD)", report.executive.avgDealSize],
            ["Avg Days to Close", report.executive.avgDaysToClose],
            ["On-Hand Inventory Retail Value (USD)", report.executive.inventoryRetailValue],
            ["On-Hand Slabs", report.executive.onHandSlabsCount],
            ["On-Hand Sq Ft", report.executive.onHandSqFt],
            ["Available Showroom Slabs", report.executive.availableShowroomSlabs],
            ["Locked in Quotes Slabs", report.executive.lockedSlabsCount],
            ["Landed Supplier Spend (Period USD)", report.executive.landedSpendPeriod],
            ["Movement Memos (Period)", report.executive.movementsCount],
            ["QA Confirmation Rate (%)", report.executive.qaRatePct],
            ["Rollback Rate (%)", report.executive.rollbackRatePct],
          ],
        ),
      };
    case "sales-reps":
      return {
        filename: `etch-${slug}`,
        csv: toCsv(
          [
            "Rep Code",
            "Rep Name",
            "Total Quotes",
            "Paid Deals",
            "Open Quotes",
            "Cancelled",
            "Win Rate %",
            "Collected Revenue",
            "Open Pipeline",
            "Discounts Given",
            "Avg Deal Size",
            "Avg Days to Close",
          ],
          report.sales.salesReps.map((r) => [
            r.repCode,
            r.repName,
            r.totalQuotes,
            r.paidDeals,
            r.openQuotes,
            r.cancelledQuotes,
            r.winRatePct,
            r.collectedRevenue,
            r.openPipeline,
            r.discountsGiven,
            r.avgDealSize,
            r.avgDaysToClose,
          ]),
        ),
      };
    case "clients":
      return {
        filename: `etch-${slug}`,
        csv: toCsv(
          ["Client", "Segments", "Quotes", "Paid Deals", "Collected Revenue", "Open Pipeline", "Avg Deal Size", "Last Activity"],
          report.sales.topClients.map((c) => [
            c.clientName,
            c.tags.join("; "),
            c.quoteCount,
            c.paidDeals,
            c.collectedRevenue,
            c.openPipeline,
            c.avgDealSize,
            c.lastActivityAt,
          ]),
        ),
      };
    case "inventory":
      return {
        filename: `etch-${slug}`,
        csv: toCsv(
          ["Species", "Stone Class", "Finish", "On-Hand Slabs", "Sold Slabs", "On-Hand Sq Ft", "On-Hand Value", "Avg $/SqFt", "Sell-Through %"],
          report.inventory.topSpecies.map((sp) => [
            sp.species,
            sp.stoneClass,
            sp.finish,
            sp.onHandSlabs,
            sp.soldSlabs,
            sp.onHandSqFt,
            sp.onHandValue,
            sp.avgPricePerSqFt,
            sp.sellThroughPct,
          ]),
        ),
      };
    case "aging":
      return {
        filename: `etch-${slug}`,
        csv: toCsv(
          ["QBR Slab ID", "Species", "Stone Class", "Facility", "Den Code", "Sq Ft", "Est. Value", "Days On Hand", "Locked In Quote"],
          report.inventory.slowMovingSlabs.map((s) => [
            s.qbrSlabId,
            s.species,
            s.stoneClass,
            s.facilityCode,
            s.denCode,
            s.sqFt,
            s.estimatedValue,
            s.daysOnHand,
            s.lockedInQuote ? "Yes" : "No",
          ]),
        ),
      };
    case "suppliers":
      return {
        filename: `etch-${slug}`,
        csv: toCsv(
          [
            "Supplier Code",
            "Supplier Name",
            "Country",
            "Invoices",
            "Containers",
            "OTW Containers",
            "Landed Spend",
            "Total Slabs",
            "On-Hand Slabs",
            "Sold Slabs",
            "Total Sq Ft",
            "Est. Retail Value",
            "Sell-Through %",
            "Retail Multiple",
          ],
          report.suppliers.scorecard.map((s) => [
            s.supplierCode,
            s.supplierName,
            s.country ?? "",
            s.invoiceCount,
            s.containerCount,
            s.otwContainerCount,
            s.landedSpend,
            s.totalSlabs,
            s.onHandSlabs,
            s.soldSlabs,
            s.totalSqFt,
            s.estimatedRetailValue,
            s.sellThroughPct,
            s.retailMultiple ?? "",
          ]),
        ),
      };
    case "operations":
      return {
        filename: `etch-${slug}`,
        csv: toCsv(
          ["Operator Code", "Operator Name", "Movements", "Rollbacks", "QA Confirmed %", "Rollback %"],
          report.operations.operatorVelocity.map((o) => [
            o.operatorCode,
            o.operatorName,
            o.movements,
            o.rollbacks,
            o.qaConfirmedRatePct,
            o.rollbackRatePct,
          ]),
        ),
      };
  }
}
