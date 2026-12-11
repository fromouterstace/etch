import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isPublicShowroomSlab } from "../routes/public-inventory.js";

function makeShowroomSlab(overrides: Partial<Parameters<typeof isPublicShowroomSlab>[0]> = {}) {
  return {
    status: 1,
    whId: 2,
    movementStage: 15,
    activeQuoteId: null,
    denCode: "2.1.0",
    ...overrides,
  };
}

describe("Public On-Site Inventory — Showroom Visibility Canon", () => {
  it("includes active unheld stage-15 slabs stored in TCF Showroom Dens 2.(1-10).(0-9)", () => {
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ denCode: "2.1.0" })), true);
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ denCode: "2.10.9" })), true);
  });

  it("excludes TCF intake and hold dens 2.0.0, 2.0.1, and 2.0.2 from public showroom inventory", () => {
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ denCode: "2.0.0", movementStage: 12 })), false);
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ denCode: "2.0.1", movementStage: 13 })), false);
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ denCode: "2.0.2", movementStage: 14 })), false);
  });

  it("excludes slabs locked by an active Sales Quote or sitting in virtual quote dens", () => {
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ activeQuoteId: 42 })), false);
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ denCode: "2.11.SB_040126_1", movementStage: 16 })), false);
  });

  it("excludes HOU warehouse slabs, sold slabs, and soft-deleted slabs", () => {
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ whId: 1, denCode: "1.2.4", movementStage: 8 })), false);
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ whId: 3, denCode: "3.0.0", movementStage: 19 })), false);
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ status: -1 })), false);
  });
});
