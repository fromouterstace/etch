import type { SlabCostAllocationBasis } from "@workspace/db";

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export interface NetInvoiceLineInput {
  quantityM2: number;
  unitPricePerM2: number;
  lineDiscountPercent?: number;
  lineDiscountAmount?: number;
  invoiceSubtotal?: number;
  invoiceDiscountPercent?: number;
  invoiceDiscountAmount?: number;
}

export interface NetInvoiceLineResult {
  grossAmount: number;
  lineDiscount: number;
  proratedInvoiceDiscount: number;
  netAmount: number;
  effectiveUnitCostPerM2: number;
}

export function computeNetInvoiceLineAmount(input: NetInvoiceLineInput): NetInvoiceLineResult {
  const grossAmount = round4(Math.max(0, input.quantityM2) * Math.max(0, input.unitPricePerM2));
  const pctDisc = grossAmount * (Math.max(0, input.lineDiscountPercent ?? 0) / 100);
  const lineDiscount = round4(Math.min(grossAmount, pctDisc + Math.max(0, input.lineDiscountAmount ?? 0)));
  const afterLineDiscount = Math.max(0, grossAmount - lineDiscount);

  let proratedInvoiceDiscount = 0;
  if (input.invoiceSubtotal && input.invoiceSubtotal > 0) {
    const invDiscTotal =
      input.invoiceSubtotal * (Math.max(0, input.invoiceDiscountPercent ?? 0) / 100) +
      Math.max(0, input.invoiceDiscountAmount ?? 0);
    const share = afterLineDiscount / input.invoiceSubtotal;
    proratedInvoiceDiscount = round4(Math.min(afterLineDiscount, invDiscTotal * share));
  }

  const netAmount = round4(Math.max(0, afterLineDiscount - proratedInvoiceDiscount));
  const effectiveUnitCostPerM2 = input.quantityM2 > 0 ? round4(netAmount / input.quantityM2) : 0;
  return { grossAmount, lineDiscount, proratedInvoiceDiscount, netAmount, effectiveUnitCostPerM2 };
}

export interface PurchasePriceVarianceResult {
  quantityM2: number;
  standardCostPerM2: number;
  actualUnitCostPerM2: number;
  variancePerM2: number;
  totalVariance: number;
  favorable: boolean;
}

/**
 * Purchase Price Variance (PPV) = (Actual Unit Cost - Standard Unit Cost) * Quantity (m²).
 * Negative or zero variance is favorable (paid at or below standard); positive is unfavorable.
 */
export function computePurchasePriceVariance(input: {
  actualUnitCostPerM2: number;
  standardCostPerM2: number;
  quantityM2: number;
}): PurchasePriceVarianceResult {
  const variancePerM2 = round4(input.actualUnitCostPerM2 - input.standardCostPerM2);
  const totalVariance = round4(variancePerM2 * Math.max(0, input.quantityM2));
  return {
    quantityM2: round4(Math.max(0, input.quantityM2)),
    standardCostPerM2: round4(input.standardCostPerM2),
    actualUnitCostPerM2: round4(input.actualUnitCostPerM2),
    variancePerM2,
    totalVariance,
    favorable: totalVariance <= 0,
  };
}

export interface SlabAllocationTarget {
  slabId: number;
  areaM2: number;
  weightKg: number;
  value: number;
}

export function allocateCostAcrossSlabs(
  totalAmount: number,
  basis: SlabCostAllocationBasis,
  slabs: SlabAllocationTarget[],
): Array<{ slabId: number; amount: number }> {
  if (slabs.length === 0) return [];
  if (basis === "direct") {
    const perSlab = round4(totalAmount / slabs.length);
    const results = slabs.map((s) => ({ slabId: s.slabId, amount: perSlab }));
    const residual = round4(totalAmount - results.reduce((sum, r) => sum + r.amount, 0));
    results[0]!.amount = round4(results[0]!.amount + residual);
    return results;
  }

  const weights = slabs.map((s) => {
    if (basis === "area_m2") return Math.max(0, s.areaM2);
    if (basis === "weight_kg") return Math.max(0, s.weightKg);
    return Math.max(0, s.value);
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  if (totalWeight <= 0) {
    return allocateCostAcrossSlabs(totalAmount, "direct", slabs);
  }

  const results = slabs.map((s, idx) => ({
    slabId: s.slabId,
    amount: round4((totalAmount * weights[idx]!) / totalWeight),
  }));
  const allocated = results.reduce((sum, r) => sum + r.amount, 0);
  const residual = round4(totalAmount - allocated);
  if (residual !== 0) {
    let largestIdx = 0;
    for (let i = 1; i < weights.length; i++) {
      if (weights[i]! > weights[largestIdx]!) largestIdx = i;
    }
    results[largestIdx]!.amount = round4(results[largestIdx]!.amount + residual);
  }
  return results;
}

export function computePartialSlabCogsRelief(input: {
  slabTotalAllocatedCost: number;
  slabTotalAreaM2: number;
  issuedAreaM2: number;
}): { costRelieved: number; remainingCost: number; reliefRatio: number } {
  if (input.slabTotalAreaM2 <= 0 || input.issuedAreaM2 <= 0) {
    return { costRelieved: 0, remainingCost: round4(input.slabTotalAllocatedCost), reliefRatio: 0 };
  }
  const clampedRatio = Math.min(1, input.issuedAreaM2 / input.slabTotalAreaM2);
  const costRelieved = round4(input.slabTotalAllocatedCost * clampedRatio);
  const remainingCost = round4(Math.max(0, input.slabTotalAllocatedCost - costRelieved));
  return { costRelieved, remainingCost, reliefRatio: round4(clampedRatio) };
}
