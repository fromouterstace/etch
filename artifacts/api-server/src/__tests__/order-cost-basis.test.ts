import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeOrderCostBasis } from "../lib/order-cost-basis.js";

const ORDER_126_7_THR_LINES = [
  { lineId: 12, lineNumber: 1, materialOrderCode: "126.2.THRGRABLDLTH", productDescription: "BLACK DIAMOND", invoicedSqm: 73.76, invoicedSqft: 793.95, unitPricePerSqm: 118.4, unitPricePerSqft: 11, lineTotal: 8733.18 },
  { lineId: 9, lineNumber: 2, materialOrderCode: "126.3.THRQTETAJPOL", productDescription: "TAJ MAHAL", invoicedSqm: 139.99, invoicedSqft: 1506.84, unitPricePerSqm: 242.2, unitPricePerSqft: 22.5, lineTotal: 33905.57 },
  { lineId: 10, lineNumber: 3, materialOrderCode: "126.1.THRQTEBELPOL", productDescription: "BELLAGIO POL", invoicedSqm: 32.23, invoicedSqft: 346.92, unitPricePerSqm: 150.7, unitPricePerSqft: 14, lineTotal: 4857.06 },
  { lineId: 11, lineNumber: 4, materialOrderCode: "126.1.THRQTEBELHON", productDescription: "BELLAGIO HON", invoicedSqm: 32.45, invoicedSqft: 349.29, unitPricePerSqm: 150.7, unitPricePerSqft: 14, lineTotal: 4890.22 },
];

describe("Order Cost Basis & COGS Engine (Order 126.7.THR)", () => {
  it("computes exact $1.74 purchase price variance, landed cost, and $0.33/ft² equipment + employment gross cost", () => {
    const report = computeOrderCostBasis({
      orderCode: "126.7.THR",
      containerNumber: "FCIU6384095",
      vendorInvoiceNumber: "TH-0236/25",
      fobTotalUsd: 52386.03,
      proformaTotalUsd: 52384.29,
      customsDutyUsd: 8646.12,
      freightLogisticsUsd: 4955.0,
      dutyDeduplicated: true,
      equipmentWearCostPerSqft: 0.33,
      employmentCostPerSqft: 0.33,
      lines: ORDER_126_7_THR_LINES,
      bundles: [],
      slabs: [],
    });

    assert.equal(report.order.fobCost, 52386.03);
    assert.equal(report.order.proformaCost, 52384.29);
    assert.equal(report.order.purchasePriceVariance, 1.74);
    assert.equal(report.order.landedCost, 65987.15);
    assert.equal(report.order.equipmentWearCost, 989.01);
    assert.equal(report.order.employmentCost, 989.01);
    assert.equal(report.order.grossCost, 67965.17);
    assert.equal(report.order.cogsBasis, 67965.17);
  });

  it("reconciles exact cost sums across Order = Material Orders = Bundles = Slabs with zero penny drift", () => {
    const bundles = [
      { bundleId: 5, bundleQbrId: "126.2.THRGRABLDLTH.1", materialOrderCode: "THRGRABLDLTH", crateCode: "169286TH", blockCode: "TH42904R", denCode: "1.1.7" },
      { bundleId: 7, bundleQbrId: "126.3.THRQTETAJPOL.1", materialOrderCode: "THRQTETAJPOL", crateCode: "169447TH", blockCode: "TH43058", denCode: "1.10.6" },
      { bundleId: 10, bundleQbrId: "126.1.THRQTEBELPOL.1", materialOrderCode: "THRQTEBELPOL", crateCode: "169460TH", blockCode: "TH42923", denCode: "1.1.0" },
      { bundleId: 11, bundleQbrId: "126.1.THRQTEBELHON.1", materialOrderCode: "THRQTEBELHON", crateCode: "169459TH", blockCode: "TH42923R", denCode: "1.10.9" },
    ];
    const slabs = [
      { slabId: 1, qbrSlabId: "126.2.THRGRABLDLTH.1.1", bundleId: 5, materialOrderCode: "THRGRABLDLTH", sqFt: 400, sqM: 37.16, denCode: "1.1.7" },
      { slabId: 2, qbrSlabId: "126.2.THRGRABLDLTH.1.2", bundleId: 5, materialOrderCode: "THRGRABLDLTH", sqFt: 393.95, sqM: 36.6, denCode: "1.1.7" },
      { slabId: 3, qbrSlabId: "126.3.THRQTETAJPOL.1.1", bundleId: 7, materialOrderCode: "THRQTETAJPOL", sqFt: 1506.84, sqM: 139.99, denCode: "1.10.6" },
      { slabId: 4, qbrSlabId: "126.1.THRQTEBELPOL.1.1", bundleId: 10, materialOrderCode: "THRQTEBELPOL", sqFt: 346.92, sqM: 32.23, denCode: "1.1.0" },
      { slabId: 5, qbrSlabId: "126.1.THRQTEBELHON.1.1", bundleId: 11, materialOrderCode: "THRQTEBELHON", sqFt: 349.29, sqM: 32.45, denCode: "1.10.9" },
    ];

    const report = computeOrderCostBasis({
      orderCode: "126.7.THR",
      containerNumber: "FCIU6384095",
      vendorInvoiceNumber: "TH-0236/25",
      fobTotalUsd: 52386.03,
      proformaTotalUsd: 52384.29,
      customsDutyUsd: 8646.12,
      freightLogisticsUsd: 4955.0,
      dutyDeduplicated: true,
      equipmentWearCostPerSqft: 0.33,
      employmentCostPerSqft: 0.33,
      lines: ORDER_126_7_THR_LINES,
      bundles,
      slabs,
    });

    const moSum = Math.round(report.materialOrders.reduce((s, r) => s + r.grossCost, 0) * 100) / 100;
    const bundleSum = Math.round(report.bundles.reduce((s, r) => s + r.grossCost, 0) * 100) / 100;
    const slabSum = Math.round(report.slabs.reduce((s, r) => s + r.grossCost, 0) * 100) / 100;
    assert.equal(moSum, report.order.grossCost);
    assert.equal(bundleSum, report.order.grossCost);
    assert.equal(slabSum, report.order.grossCost);

    const bundlePpvSum = Math.round(report.bundles.reduce((s, r) => s + r.purchasePriceVariance, 0) * 100) / 100;
    const slabPpvSum = Math.round(report.slabs.reduce((s, r) => s + r.purchasePriceVariance, 0) * 100) / 100;
    assert.equal(bundlePpvSum, report.order.purchasePriceVariance);
    assert.equal(slabPpvSum, report.order.purchasePriceVariance);
    assert.equal(report.order.ppvPerSqft, 0.0006);
  });
});
