import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMaterialOrderCode,
  buildOrderOrdinal,
  buildProcurementPlanCode,
  calculateProcurementLineTotal,
  getProcurementStage,
  nextOrderOrdinalForYear,
} from "../lib/procurement";

const SEEDED_2026 = new Date("2026-12-11T12:00:00.000Z");

test("draft plans use the Open; Ordered Den milestone", () => {
  assert.deepEqual(getProcurementStage("draft"), {
    denCode: "0.0.0",
    movementStage: -2,
  });
});

test("approved plans use the Approved Material Orders Den milestone", () => {
  assert.deepEqual(getProcurementStage("approved"), {
    denCode: "0.0.1",
    movementStage: -1,
  });
});

test("material estimates multiply planned slab area by supplier unit price", () => {
  const total = calculateProcurementLineTotal({
    bundleCount: 2,
    slabsPerBundle: 4,
    sqFtPerSlab: 61.67,
    pricePerSqFt: 15.25,
  });
  assert.equal(total, 7523.74);
});

test("order ordinals combine yearly order sequence with 2-digit year (N-one)", () => {
  assert.equal(buildOrderOrdinal(1, SEEDED_2026), 126);
  assert.equal(buildOrderOrdinal(2, SEEDED_2026), 226);
  assert.equal(buildOrderOrdinal(10, SEEDED_2026), 1026);
  assert.equal(nextOrderOrdinalForYear(["126.7.THR"], SEEDED_2026), 226);
  assert.equal(nextOrderOrdinalForYear(["126.7.THR", 926], SEEDED_2026), 1026);
});

test("builds canonical material_order_id and multi-line order_id codes", () => {
  assert.equal(buildMaterialOrderCode(226, 1, "THRQTEBELPOL"), "226.1.THRQTEBELPOL");
  assert.equal(
    buildProcurementPlanCode({
      orderOrdinal: 226,
      supplierCode: "THR",
      lines: [{ bundleCount: 1, birthstoneCode: "THRQTEBELPOL" }],
    }),
    "226.1.THRQTEBELPOL",
  );
  assert.equal(
    buildProcurementPlanCode({
      orderOrdinal: 226,
      supplierCode: "THR",
      lines: [
        { bundleCount: 3, birthstoneCode: "THRQTETAJPOL" },
        { bundleCount: 4, birthstoneCode: "THRQTEBELPOL" },
      ],
    }),
    "226.7.THR",
  );
});
