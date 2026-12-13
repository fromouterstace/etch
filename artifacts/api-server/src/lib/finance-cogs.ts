export interface SlabSqftInput {
  slabId: number;
  sqft: number;
}

export interface SlabCostAllocation {
  slabId: number;
  sqft: number;
  allocatedCents: number;
}

/**
 * Distributes an exact integer cent amount proportionally across slabs by square footage
 * using largest-remainder rounding so the sum of allocations always equals totalAmountCents.
 */
export function allocateLandedCostBySqft(
  totalAmountCents: number,
  slabs: SlabSqftInput[],
): SlabCostAllocation[] {
  if (!Number.isInteger(totalAmountCents) || totalAmountCents <= 0) {
    throw new Error("totalAmountCents must be a positive integer.");
  }
  if (slabs.length === 0) {
    throw new Error("At least one slab is required to allocate landed cost.");
  }
  const totalSqft = slabs.reduce((sum, s) => sum + s.sqft, 0);
  if (!(totalSqft > 0)) {
    throw new Error("Total square footage must be greater than zero.");
  }

  const raw = slabs.map((slab, idx) => {
    if (!(slab.sqft > 0)) {
      throw new Error(`Slab ${slab.slabId} must have positive square footage.`);
    }
    const exact = (totalAmountCents * slab.sqft) / totalSqft;
    const floor = Math.floor(exact);
    return { idx, slabId: slab.slabId, sqft: slab.sqft, floor, remainder: exact - floor };
  });

  const remainingCents = totalAmountCents - raw.reduce((sum, item) => sum + item.floor, 0);
  const byRemainder = [...raw].sort((a, b) => b.remainder - a.remainder || a.slabId - b.slabId);
  for (let i = 0; i < remainingCents; i++) {
    byRemainder[i]!.floor += 1;
  }

  return raw
    .sort((a, b) => a.idx - b.idx)
    .map((item) => ({
      slabId: item.slabId,
      sqft: item.sqft,
      allocatedCents: item.floor,
    }));
}

export interface RemnantAreaSplitResult {
  originalSqft: number;
  consumedSqft: number;
  remnantSqft: number;
  consumedCostCents: number;
  remnantCostCents: number;
}

/**
 * Splits a slab's cost basis proportionally by square footage between the consumed job portion
 * and the remaining stone remnant. Conserves totalCostCents to the exact cent.
 */
export function splitSlabCostForRemnant(
  totalCostCents: number,
  originalSqft: number,
  consumedSqft: number,
): RemnantAreaSplitResult {
  if (!Number.isInteger(totalCostCents) || totalCostCents < 0) {
    throw new Error("totalCostCents must be a non-negative integer.");
  }
  if (!(originalSqft > 0)) {
    throw new Error("originalSqft must be greater than zero.");
  }
  if (!(consumedSqft > 0) || !(consumedSqft < originalSqft)) {
    throw new Error("consumedSqft must be strictly between 0 and originalSqft.");
  }

  const remnantSqft = Number((originalSqft - consumedSqft).toFixed(4));
  const consumedCostCents = Math.round((totalCostCents * consumedSqft) / originalSqft);
  const remnantCostCents = totalCostCents - consumedCostCents;
  return {
    originalSqft: Number(originalSqft.toFixed(4)),
    consumedSqft: Number(consumedSqft.toFixed(4)),
    remnantSqft,
    consumedCostCents,
    remnantCostCents,
  };
}

export interface PricingVarianceResult {
  expectedCents: number;
  actualCents: number;
  varianceCents: number;
  isFavorable: boolean;
}

export function computePricingVariance(
  expectedCents: number,
  actualCents: number,
): PricingVarianceResult {
  if (!Number.isInteger(expectedCents) || !Number.isInteger(actualCents)) {
    throw new Error("expectedCents and actualCents must be integers.");
  }
  const varianceCents = actualCents - expectedCents;
  return {
    expectedCents,
    actualCents,
    varianceCents,
    isFavorable: varianceCents <= 0,
  };
}
