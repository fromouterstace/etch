import test from "node:test";
import assert from "node:assert/strict";
import {
  buildProcurementPlanCode,
  calculateProcurementLineTotal,
  getProcurementStage,
} from "../lib/procurement";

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

test("plan codes are stable and zero padded", () => {
  assert.equal(buildProcurementPlanCode(42), "PROC-00042");
});
