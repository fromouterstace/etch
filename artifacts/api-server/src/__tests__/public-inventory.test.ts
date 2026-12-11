import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isPublicShowroomSlab, resolveStorefrontForDen, type PublicStorefrontInfo } from "../routes/public-inventory.js";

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

  it("excludes slabs locked by an active Sales Quote or sitting in Zone 0 quote dens", () => {
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ activeQuoteId: 42 })), false);
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ denCode: "2.0.4.SB_040126_1", movementStage: 16 })), false);
  });

  it("excludes HOU warehouse slabs, sold slabs, and soft-deleted slabs", () => {
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ whId: 1, denCode: "1.2.4", movementStage: 8 })), false);
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ whId: 3, denCode: "3.0.0", movementStage: 19 })), false);
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ status: -1 })), false);
  });

  it("resolves and validates available slabs across multiple retail storefronts (2A, 2B, 2C)", () => {
    const storefronts: PublicStorefrontInfo[] = [
      { siteKey: "2A", code: "DAL", name: "Dallas Retail Storefront", zoneCount: 10, baysPerZone: 10 },
      { siteKey: "2B", code: "AUS", name: "Austin Retail Storefront", zoneCount: 6, baysPerZone: 8 },
      { siteKey: "2C", code: "SAT", name: "San Antonio Storefront", zoneCount: 4, baysPerZone: 6 },
    ];
    assert.equal(resolveStorefrontForDen("2A.3.5", storefronts)?.code, "DAL");
    assert.equal(resolveStorefrontForDen("2B.6.7", storefronts)?.code, "AUS");
    assert.equal(resolveStorefrontForDen("2C.4.5", storefronts)?.code, "SAT");
    assert.equal(resolveStorefrontForDen("2.1.0", storefronts)?.siteKey, "2A");
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ denCode: "2B.6.7" }), storefronts), true);
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ denCode: "2B.7.0" }), storefronts), false);
    assert.equal(isPublicShowroomSlab(makeShowroomSlab({ denCode: "2B.0.2" }), storefronts), false);
  });
});
