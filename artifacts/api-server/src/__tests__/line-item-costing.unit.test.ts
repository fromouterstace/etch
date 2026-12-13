import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  allocateCostAcrossSlabs,
  computeNetInvoiceLineAmount,
  computePartialSlabCogsRelief,
  computePurchasePriceVariance,
} from "../lib/line-item-costing.js";

describe("Line-Item Costing, COGS & Purchase Price Variance — Pure Unit Rules", () => {
  it("applies line-level and prorated invoice-level discounts to derive net unit cost per m²", () => {
    const net = computeNetInvoiceLineAmount({
      quantityM2: 100,
      unitPricePerM2: 200,
      lineDiscountPercent: 5,
      lineDiscountAmount: 500,
      invoiceSubtotal: 37000,
      invoiceDiscountPercent: 0,
      invoiceDiscountAmount: 1850,
    });
    assert.equal(net.grossAmount, 20000);
    assert.equal(net.lineDiscount, 1500);
    assert.equal(net.proratedInvoiceDiscount, 925);
    assert.equal(net.netAmount, 17575);
    assert.equal(net.effectiveUnitCostPerM2, 175.75);
  });

  it("computes favorable and unfavorable Purchase Price Variance (PPV) against standard cost", () => {
    const unfavorable = computePurchasePriceVariance({
      actualUnitCostPerM2: 195.5,
      standardCostPerM2: 180.0,
      quantityM2: 140,
    });
    assert.equal(unfavorable.variancePerM2, 15.5);
    assert.equal(unfavorable.totalVariance, 2170);
    assert.equal(unfavorable.favorable, false);

    const favorable = computePurchasePriceVariance({
      actualUnitCostPerM2: 172.0,
      standardCostPerM2: 180.0,
      quantityM2: 50,
    });
    assert.equal(favorable.totalVariance, -400);
    assert.equal(favorable.favorable, true);
  });

  it("allocates freight, duty, and brokerage costs across slabs conserving exact total to 4 decimals", () => {
    const slabs = [
      { slabId: 1, areaM2: 6.45, weightKg: 520, value: 1200 },
      { slabId: 2, areaM2: 6.62, weightKg: 540, value: 1250 },
      { slabId: 3, areaM2: 6.51, weightKg: 530, value: 1210 },
    ];
    const byArea = allocateCostAcrossSlabs(13801.12, "area_m2", slabs);
    const sum = Number(byArea.reduce((s, r) => s + r.amount, 0).toFixed(4));
    assert.equal(sum, 13801.12);
    assert.ok(byArea[1]!.amount > byArea[0]!.amount);
  });

  it("relieves partial-slab COGS proportionally to issued area_m2", () => {
    const relief = computePartialSlabCogsRelief({
      slabTotalAllocatedCost: 1650.5,
      slabTotalAreaM2: 6.5,
      issuedAreaM2: 3.25,
    });
    assert.equal(relief.reliefRatio, 0.5);
    assert.equal(relief.costRelieved, 825.25);
    assert.equal(relief.remainingCost, 825.25);
  });
});
