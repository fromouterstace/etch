import type {
  CostSplitMethod,
  CostSplitType,
  ThreeWayMatchStatus,
} from "@workspace/db";

export const DEFAULT_COST_SPLIT_SETTINGS: Record<CostSplitType, CostSplitMethod> = {
  supplier_invoice: "sqft",
  duty: "sqft",
  customs: "sqft",
  brokerage: "sqft",
  ocean_freight: "weight",
  drayage: "weight",
  trucking: "weight",
  delivery: "weight",
};

export const DEFAULT_STONE_DENSITY_KG_PER_M3 = 2700;

// Canonical 1959 International Yard & Pound Agreement: 1 inch = 0.0254 m exact
const METERS_PER_INCH = 0.0254;
const METERS_PER_CM = 0.01;

function dimensionToMeters(cm?: number | null, inches?: number | null): number {
  if (cm != null && cm > 0) return cm * METERS_PER_CM;
  if (inches != null && inches > 0) return inches * METERS_PER_INCH;
  return 0;
}

export function estimateSlabWeightKg(input: {
  lengthIn?: number | null;
  widthIn?: number | null;
  lengthCm?: number | null;
  widthCm?: number | null;
  thicknessCm?: number | null;
  densityKgPerM3?: number | null;
}): number {
  const density =
    input.densityKgPerM3 != null && input.densityKgPerM3 > 0
      ? input.densityKgPerM3
      : DEFAULT_STONE_DENSITY_KG_PER_M3;
  const lengthM = dimensionToMeters(input.lengthCm, input.lengthIn);
  const widthM = dimensionToMeters(input.widthCm, input.widthIn);
  const thicknessM =
    input.thicknessCm != null && input.thicknessCm > 0
      ? input.thicknessCm * METERS_PER_CM
      : 0.03;
  if (lengthM <= 0 || widthM <= 0 || thicknessM <= 0) return 0;
  return Math.round(lengthM * widthM * thicknessM * density * 100) / 100;
}

export function resolveSlabWeight(input: {
  actualWeightKg?: number | null;
  lengthIn?: number | null;
  widthIn?: number | null;
  lengthCm?: number | null;
  widthCm?: number | null;
  thicknessCm?: number | null;
  densityKgPerM3?: number | null;
}): { weightKg: number; isEstimated: boolean } {
  if (input.actualWeightKg != null && Number.isFinite(input.actualWeightKg) && input.actualWeightKg > 0) {
    return { weightKg: Math.round(input.actualWeightKg * 100) / 100, isEstimated: false };
  }
  return { weightKg: estimateSlabWeightKg(input), isEstimated: true };
}

/**
 * Exact integer-cent allocation using largest-remainder method.
 * Guarantees sum(result) === totalCents with zero rounding drift.
 */
export function allocateCentsExact(totalCents: number, weights: number[]): number[] {
  if (weights.length === 0) return [];
  const cleanTotal = Math.round(totalCents);
  if (cleanTotal === 0) return weights.map(() => 0);

  const sign = cleanTotal < 0 ? -1 : 1;
  const absTotal = Math.abs(cleanTotal);
  const safeWeights = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const totalWeight = safeWeights.reduce((a, b) => a + b, 0);
  const effectiveWeights = totalWeight > 0 ? safeWeights : weights.map(() => 1);
  const denom = effectiveWeights.reduce((a, b) => a + b, 0);

  const exact = effectiveWeights.map((w, idx) => {
    const raw = (absTotal * w) / denom;
    const floor = Math.floor(raw);
    return { idx, floor, rem: raw - floor };
  });

  const remaining = absTotal - exact.reduce((s, e) => s + e.floor, 0);
  const byRem = [...exact].sort((a, b) => b.rem - a.rem || a.idx - b.idx);
  for (let i = 0; i < remaining; i++) {
    byRem[i % byRem.length]!.floor += 1;
  }

  const out = new Array<number>(weights.length).fill(0);
  for (const e of exact) {
    out[e.idx] = sign * e.floor;
  }
  return out;
}

export interface SlabLandedInput {
  slabId: number;
  qbrSlabId: string;
  bundleId: number | null;
  sqft: number;
  actualWeightKg?: number | null;
  lengthIn?: number | null;
  widthIn?: number | null;
  lengthCm?: number | null;
  widthCm?: number | null;
  thicknessCm?: number | null;
  densityKgPerM3?: number | null;
  directSupplierCents?: number | null;
}

export interface OrderCostBucketsCents {
  supplier_invoice: number;
  duty: number;
  customs: number;
  brokerage: number;
  ocean_freight: number;
  drayage: number;
  trucking: number;
  delivery: number;
}

export interface SlabLandedAllocation {
  slabId: number;
  qbrSlabId: string;
  bundleId: number | null;
  sqft: number;
  weightKg: number;
  isEstimatedWeight: boolean;
  byCostType: OrderCostBucketsCents;
  sqftAllocatedCents: number;
  weightAllocatedCents: number;
  totalLandedCents: number;
  landedCostPerSqftCents: number;
}

function normalizeOrderCostBuckets(costs: Partial<OrderCostBucketsCents>): OrderCostBucketsCents {
  return {
    supplier_invoice: Math.round(costs.supplier_invoice ?? 0),
    duty: Math.round(costs.duty ?? 0),
    customs: Math.round(costs.customs ?? 0),
    brokerage: Math.round(costs.brokerage ?? 0),
    ocean_freight: Math.round(costs.ocean_freight ?? 0),
    drayage: Math.round(costs.drayage ?? 0),
    trucking: Math.round(costs.trucking ?? 0),
    delivery: Math.round(costs.delivery ?? 0),
  };
}

function hasExactDirectSupplierCosts(slabs: SlabLandedInput[], supplierInvoiceCents: number): boolean {
  if (slabs.length === 0) return false;
  const allDirect = slabs.every(
    (s) => s.directSupplierCents != null && Number.isInteger(s.directSupplierCents) && s.directSupplierCents >= 0,
  );
  if (!allDirect) return false;
  return slabs.reduce((sum, s) => sum + (s.directSupplierCents ?? 0), 0) === supplierInvoiceCents;
}

function buildSlabLandedAllocation(
  s: SlabLandedInput,
  idx: number,
  resolvedWeight: { weightKg: number; isEstimated: boolean },
  perTypeAlloc: Record<CostSplitType, number[]>,
  settings: Record<CostSplitType, CostSplitMethod>,
  costTypes: CostSplitType[],
): SlabLandedAllocation {
  const byCostType: OrderCostBucketsCents = {
    supplier_invoice: perTypeAlloc.supplier_invoice[idx] ?? 0,
    duty: perTypeAlloc.duty[idx] ?? 0,
    customs: perTypeAlloc.customs[idx] ?? 0,
    brokerage: perTypeAlloc.brokerage[idx] ?? 0,
    ocean_freight: perTypeAlloc.ocean_freight[idx] ?? 0,
    drayage: perTypeAlloc.drayage[idx] ?? 0,
    trucking: perTypeAlloc.trucking[idx] ?? 0,
    delivery: perTypeAlloc.delivery[idx] ?? 0,
  };
  let sqftAllocatedCents = 0;
  let weightAllocatedCents = 0;
  for (const ct of costTypes) {
    const amt = byCostType[ct];
    if (settings[ct] === "weight") weightAllocatedCents += amt;
    else sqftAllocatedCents += amt;
  }
  const totalLandedCents = sqftAllocatedCents + weightAllocatedCents;
  const landedCostPerSqftCents = s.sqft > 0 ? Math.round(totalLandedCents / s.sqft) : 0;
  return {
    slabId: s.slabId,
    qbrSlabId: s.qbrSlabId,
    bundleId: s.bundleId,
    sqft: s.sqft,
    weightKg: resolvedWeight.weightKg,
    isEstimatedWeight: resolvedWeight.isEstimated,
    byCostType,
    sqftAllocatedCents,
    weightAllocatedCents,
    totalLandedCents,
    landedCostPerSqftCents,
  };
}

export function allocateOrderLandedCosts(input: {
  slabs: SlabLandedInput[];
  costs: Partial<OrderCostBucketsCents>;
  splitSettings?: Partial<Record<CostSplitType, CostSplitMethod>>;
}): {
  slabs: SlabLandedAllocation[];
  totals: OrderCostBucketsCents & {
    totalLandedCents: number;
    totalSqft: number;
    totalWeightKg: number;
    hasEstimatedWeights: boolean;
  };
} {
  const settings: Record<CostSplitType, CostSplitMethod> = {
    ...DEFAULT_COST_SPLIT_SETTINGS,
    ...(input.splitSettings ?? {}),
  };
  const costs = normalizeOrderCostBuckets(input.costs);
  const resolvedWeights = input.slabs.map((s) => resolveSlabWeight(s));
  const sqftWeights = input.slabs.map((s) => Math.max(0, s.sqft));
  const kgWeights = resolvedWeights.map((w) => Math.max(0, w.weightKg));
  const costTypes = Object.keys(DEFAULT_COST_SPLIT_SETTINGS) as CostSplitType[];
  const perTypeAlloc = {} as Record<CostSplitType, number[]>;
  const hasAllDirectSupplier = hasExactDirectSupplierCosts(input.slabs, costs.supplier_invoice);

  for (const ct of costTypes) {
    if (ct === "supplier_invoice" && hasAllDirectSupplier) {
      perTypeAlloc[ct] = input.slabs.map((s) => s.directSupplierCents!);
      continue;
    }
    const method = settings[ct];
    perTypeAlloc[ct] = allocateCentsExact(costs[ct], method === "weight" ? kgWeights : sqftWeights);
  }

  const slabs = input.slabs.map((s, idx) =>
    buildSlabLandedAllocation(s, idx, resolvedWeights[idx]!, perTypeAlloc, settings, costTypes),
  );

  const totalLandedCents = costTypes.reduce((sum, ct) => sum + costs[ct], 0);
  const totalSqft = Math.round(input.slabs.reduce((s, x) => s + x.sqft, 0) * 100) / 100;
  const totalWeightKg = Math.round(resolvedWeights.reduce((s, x) => s + x.weightKg, 0) * 100) / 100;
  return {
    slabs,
    totals: {
      ...costs,
      totalLandedCents,
      totalSqft,
      totalWeightKg,
      hasEstimatedWeights: resolvedWeights.some((w) => w.isEstimated),
    },
  };
}

/**
 * Exact integer-cent price variance. Never dropped or rounded to zero.
 */
export function evaluatePriceVariance(input: { expectedCents: number; actualCents: number }): {
  expectedCents: number;
  actualCents: number;
  varianceCents: number;
  variancePercent: number | null;
  hasVariance: boolean;
  isFavorable: boolean;
} {
  const expectedCents = Math.round(input.expectedCents);
  const actualCents = Math.round(input.actualCents);
  const varianceCents = actualCents - expectedCents;
  const variancePercent =
    expectedCents !== 0 ? Math.round((varianceCents / expectedCents) * 10000) / 100 : null;
  return {
    expectedCents,
    actualCents,
    varianceCents,
    variancePercent,
    hasVariance: varianceCents !== 0,
    isFavorable: varianceCents <= 0,
  };
}

export function evaluateThreeWayMatch(input: {
  hasInvoice: boolean;
  hasReceipt: boolean;
  expectedSlabs: number;
  receivedSlabs: number;
  expectedSqft: number;
  receivedSqft: number;
  poExpectedCents: number;
  invoicedCents: number;
}): ThreeWayMatchStatus {
  if (!input.hasInvoice) return "missing_invoice";
  if (!input.hasReceipt) return "missing_receipt";
  const slabDiff = Math.abs(input.expectedSlabs - input.receivedSlabs);
  const sqftDiff = Math.abs(input.expectedSqft - input.receivedSqft);
  if (slabDiff > 0 || sqftDiff > 0.05) return "quantity_mismatch";
  if (Math.round(input.poExpectedCents) !== Math.round(input.invoicedCents)) return "price_mismatch";
  return "matched";
}

export interface AgingItemInput {
  dueDate: string | Date | null;
  balanceCents: number;
  paidCents: number;
  isPaid: boolean;
}

export interface AgingSummary {
  dueCents: number;
  overdueCents: number;
  paidCents: number;
  bucket0To30Cents: number;
  bucket31To60Cents: number;
  bucket61To90Cents: number;
  bucket90PlusCents: number;
}

const MS_PER_DAY = 86_400_000;

function addOverdueBucket(out: AgingSummary, daysPastDue: number, bal: number): void {
  out.overdueCents += bal;
  if (daysPastDue <= 30) out.bucket0To30Cents += bal;
  else if (daysPastDue <= 60) out.bucket31To60Cents += bal;
  else if (daysPastDue <= 90) out.bucket61To90Cents += bal;
  else out.bucket90PlusCents += bal;
}

export function computeAgingBuckets(items: AgingItemInput[], asOf: Date): AgingSummary {
  const out: AgingSummary = {
    dueCents: 0,
    overdueCents: 0,
    paidCents: 0,
    bucket0To30Cents: 0,
    bucket31To60Cents: 0,
    bucket61To90Cents: 0,
    bucket90PlusCents: 0,
  };
  const asOfMs = asOf.getTime();
  for (const item of items) {
    out.paidCents += Math.round(item.paidCents);
    if (item.isPaid || item.balanceCents <= 0) continue;
    const bal = Math.round(item.balanceCents);
    const dueMs = item.dueDate ? new Date(item.dueDate).getTime() : asOfMs;
    const daysPastDue = Number.isFinite(dueMs) ? Math.floor((asOfMs - dueMs) / MS_PER_DAY) : 0;
    if (daysPastDue <= 0) {
      out.dueCents += bal;
      out.bucket0To30Cents += bal;
    } else {
      addOverdueBucket(out, daysPastDue, bal);
    }
  }
  return out;
}
