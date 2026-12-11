import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { validateFacilityInput } from "../lib/facilities.js";
import {
  generateInviteToken,
  hashInviteToken,
  slugifyOrganizationName,
} from "../lib/invitations.js";
import {
  computeTrialDaysRemaining,
  resolveEffectivePlanTier,
} from "../lib/usageQuotas.js";

const SEEDED_NOW = new Date("2026-12-11T12:00:00Z");

describe("Facilities — Input Validation Boundaries (Pure Unit)", () => {
  it("normalizes a valid Site 1 warehouse facility code to uppercase", () => {
    const res = validateFacilityInput({
      whId: 1,
      code: "dal",
      name: "Dallas Nonpublic Warehouse",
      zoneCount: 10,
      baysPerZone: 10,
      isShowroom: false,
    });
    assert.equal(res.ok, true);
    if (res.ok) assert.equal(res.value.code, "DAL");
  });

  it("rejects zoneCount outside the 1..20 boundary", () => {
    const tooLow = validateFacilityInput({ whId: 1, code: "DAL", name: "Warehouse", zoneCount: 0, baysPerZone: 10 });
    const tooHigh = validateFacilityInput({ whId: 1, code: "DAL", name: "Warehouse", zoneCount: 21, baysPerZone: 10 });
    assert.equal(tooLow.ok, false);
    assert.equal(tooHigh.ok, false);
  });

  it("rejects whId values other than Site 1 (warehouse) or Site 2 (retail storefront)", () => {
    const res = validateFacilityInput({ whId: 3, code: "EXT", name: "Invalid Site", zoneCount: 5, baysPerZone: 10 });
    assert.equal(res.ok, false);
  });
});

describe("Invitations & Slugs — Determinism Boundaries (Pure Unit)", () => {
  it("hashes invitation tokens deterministically without exposing plaintext", () => {
    const raw = generateInviteToken();
    const h1 = hashInviteToken(raw);
    const h2 = hashInviteToken(raw);
    assert.equal(h1, h2);
    assert.notEqual(h1, raw);
    assert.equal(h1.length, 64);
  });

  it("slugifies organization names into lowercase URL-safe slugs", () => {
    const slug = slugifyOrganizationName("  Apex Marble & Granite Co.! ");
    assert.equal(slug, "apex-marble-granite-co");
  });
});

describe("Usage Quotas — Trial & Plan Tier Boundaries (Pure Unit)", () => {
  it("computes remaining trial days with a seeded clock and clamps expired trials to zero", () => {
    const future = new Date("2026-12-14T18:00:00Z");
    const past = new Date("2026-12-10T00:00:00Z");
    assert.equal(computeTrialDaysRemaining(future, SEEDED_NOW), 4);
    assert.equal(computeTrialDaysRemaining(past, SEEDED_NOW), 0);
  });

  it("maps Stripe product names to starter/pro while preserving enterprise override", () => {
    assert.equal(
      resolveEffectivePlanTier({ storedTier: "enterprise", stripeSubscriptionId: null }),
      "enterprise",
    );
    assert.equal(
      resolveEffectivePlanTier({
        storedTier: "trial",
        stripeSubscriptionId: "sub_123",
        stripeProductName: "etch Distributor Pro",
      }),
      "pro",
    );
    assert.equal(
      resolveEffectivePlanTier({
        storedTier: "trial",
        stripeSubscriptionId: "sub_456",
        stripeProductName: "etch Yard Starter",
      }),
      "starter",
    );
  });
});
