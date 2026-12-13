import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  allocateLandedCostBySqft,
  computePricingVariance,
  splitSlabCostForRemnant,
} from "../lib/finance-cogs.js";

describe("Finance COGS & Remnant Allocation — Pure Unit Rules", () => {
  it("distributes landed cost proportionally by square footage with exact cent conservation", () => {
    const allocations = allocateLandedCostBySqft(10000, [
      { slabId: 1, sqft: 33.33 },
      { slabId: 2, sqft: 33.33 },
      { slabId: 3, sqft: 33.34 },
    ]);
    const totalAllocated = allocations.reduce((sum, a) => sum + a.allocatedCents, 0);
    assert.equal(totalAllocated, 10000);
    assert.deepEqual(
      allocations.map((a) => a.allocatedCents),
      [3333, 3333, 3334],
    );
  });

  it("splits slab cost basis proportionally by area for a 70% job / 30% remnant cut", () => {
    const split = splitSlabCostForRemnant(100000, 60, 42);
    assert.equal(split.remnantSqft, 18);
    assert.equal(split.consumedCostCents, 70000);
    assert.equal(split.remnantCostCents, 30000);
    assert.equal(split.consumedCostCents + split.remnantCostCents, 100000);
  });

  it("rejects remnant cuts that consume zero or the entire slab", () => {
    assert.throws(() => splitSlabCostForRemnant(50000, 60, 0), /strictly between/);
    assert.throws(() => splitSlabCostForRemnant(50000, 60, 60), /strictly between/);
  });

  it("computes pricing variance as actual minus expected and marks unfavorable overruns", () => {
    const overrun = computePricingVariance(250000, 275000);
    assert.deepEqual(overrun, {
      expectedCents: 250000,
      actualCents: 275000,
      varianceCents: 25000,
      isFavorable: false,
    });
    const savings = computePricingVariance(250000, 240000);
    assert.equal(savings.varianceCents, -10000);
    assert.equal(savings.isFavorable, true);
  });
});
