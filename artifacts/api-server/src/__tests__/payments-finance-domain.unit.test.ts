import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  allocateOrderLandedCosts,
  computeAgingBuckets,
  evaluatePriceVariance,
  evaluateThreeWayMatch,
  resolveSlabWeight,
} from "../lib/payments-finance-domain";
import { canApproveManagerOverride, canViewFinance } from "../lib/finance-rbac";
import { signQuickbooksOAuthState, verifyQuickbooksOAuthState } from "../lib/quickbooks-oauth";

const SEEDED_NOW = new Date("2026-12-14T12:00:00.000Z");

describe("Payments & Finance — Pure Domain Rules", () => {
  it("allocates freight by weight and duty by square footage summing exactly to order total", () => {
    const result = allocateOrderLandedCosts({
      slabs: [
        { slabId: 1, qbrSlabId: "126.3.THRQTETAJLPOL.2.1", bundleId: 10, sqft: 60, actualWeightKg: 400 },
        { slabId: 2, qbrSlabId: "126.3.THRQTETAJLPOL.2.2", bundleId: 10, sqft: 40, actualWeightKg: 600 },
      ],
      costs: { supplier_invoice: 100_000, duty: 10_001, ocean_freight: 20_003 },
    });
    const sumLanded = result.slabs.reduce((s, r) => s + r.totalLandedCents, 0);
    assert.equal(sumLanded, result.totals.totalLandedCents);
    assert.equal(result.totals.totalLandedCents, 130_004);
    assert.equal(result.slabs[0]!.byCostType.duty, 6_001);
    assert.equal(result.slabs[1]!.byCostType.duty, 4_000);
    assert.equal(result.slabs[0]!.byCostType.ocean_freight, 8_001);
    assert.equal(result.slabs[1]!.byCostType.ocean_freight, 12_002);
  });

  it("estimates slab weight from dimensions and stone density when packing-list weight is absent", () => {
    const est = resolveSlabWeight({ lengthIn: 120, widthIn: 70, thicknessCm: 3, densityKgPerM3: 2650 });
    assert.equal(est.isEstimated, true);
    assert.ok(est.weightKg > 400 && est.weightKg < 460);
    const actual = resolveSlabWeight({ actualWeightKg: 412.5, lengthIn: 120, widthIn: 70, thicknessCm: 3 });
    assert.equal(actual.isEstimated, false);
    assert.equal(actual.weightKg, 412.5);
  });

  it("never drops or rounds away a 1-cent price variance", () => {
    const v = evaluatePriceVariance({ expectedCents: 250_000, actualCents: 250_001 });
    assert.equal(v.hasVariance, true);
    assert.equal(v.varianceCents, 1);
    assert.equal(v.isFavorable, false);
  });

  it("evaluates all three-way match statuses accurately", () => {
    assert.equal(
      evaluateThreeWayMatch({
        hasInvoice: true, hasReceipt: false, expectedSlabs: 5, receivedSlabs: 0,
        expectedSqft: 300, receivedSqft: 0, poExpectedCents: 100_000, invoicedCents: 100_000,
      }),
      "missing_receipt",
    );
    assert.equal(
      evaluateThreeWayMatch({
        hasInvoice: true, hasReceipt: true, expectedSlabs: 5, receivedSlabs: 4,
        expectedSqft: 300, receivedSqft: 240, poExpectedCents: 100_000, invoicedCents: 100_000,
      }),
      "quantity_mismatch",
    );
    assert.equal(
      evaluateThreeWayMatch({
        hasInvoice: true, hasReceipt: true, expectedSlabs: 5, receivedSlabs: 5,
        expectedSqft: 300, receivedSqft: 300, poExpectedCents: 100_000, invoicedCents: 100_500,
      }),
      "price_mismatch",
    );
    assert.equal(
      evaluateThreeWayMatch({
        hasInvoice: true, hasReceipt: true, expectedSlabs: 5, receivedSlabs: 5,
        expectedSqft: 300, receivedSqft: 300, poExpectedCents: 100_000, invoicedCents: 100_000,
      }),
      "matched",
    );
  });

  it("buckets payables and receivables across 0-30, 31-60, 61-90, and 90+ aging windows", () => {
    const summary = computeAgingBuckets(
      [
        { dueDate: "2026-12-20", balanceCents: 10_000, paidCents: 0, isPaid: false },
        { dueDate: "2026-12-01", balanceCents: 20_000, paidCents: 0, isPaid: false },
        { dueDate: "2026-11-01", balanceCents: 30_000, paidCents: 0, isPaid: false },
        { dueDate: "2026-10-01", balanceCents: 40_000, paidCents: 0, isPaid: false },
        { dueDate: "2026-08-01", balanceCents: 50_000, paidCents: 0, isPaid: false },
        { dueDate: "2026-11-15", balanceCents: 0, paidCents: 60_000, isPaid: true },
      ],
      SEEDED_NOW,
    );
    assert.equal(summary.dueCents, 10_000);
    assert.equal(summary.overdueCents, 140_000);
    assert.equal(summary.paidCents, 60_000);
    assert.equal(summary.bucket0To30Cents, 30_000);
    assert.equal(summary.bucket31To60Cents, 30_000);
    assert.equal(summary.bucket61To90Cents, 40_000);
    assert.equal(summary.bucket90PlusCents, 50_000);
  });

  it("blocks sales reps from finance views and manager overrides while allowing owners and finance", () => {
    const base = {
      organizationId: 1, organizationSlug: "tcf", organizationName: "TCF", organizationLogoUrl: null,
      organizationWebsiteUrl: null, organizationTimeZone: "America/Chicago", planTier: "pro",
      stripeSubscriptionId: null, trialEndsAt: null, membershipId: 1, systemUserId: 1,
      userCode: "SALES_REP", fullName: "Rep",
    };
    const salesRep = { ...base, role: "member" as const, team: "SALES", seatRole: "SLS" };
    const financeAdmin = { ...base, role: "member" as const, team: "FIN", seatRole: "FIN" };
    const owner = { ...base, role: "owner" as const, team: "EXEC", seatRole: "OWN" };

    assert.equal(canViewFinance(salesRep), false);
    assert.equal(canApproveManagerOverride(salesRep), false);
    assert.equal(canViewFinance(financeAdmin), true);
    assert.equal(canApproveManagerOverride(financeAdmin), false);
    assert.equal(canViewFinance(owner), true);
    assert.equal(canApproveManagerOverride(owner), true);
  });

  it("signs and verifies QuickBooks OAuth state and rejects tampered or expired state", () => {
    const secret = "test-session-secret-for-unit-test";
    const now = SEEDED_NOW.getTime();
    const state = signQuickbooksOAuthState(
      { organizationId: 1, userId: "u1", environment: "sandbox", returnTo: "/payments", now, nonce: "n1" },
      secret,
    );
    const verified = verifyQuickbooksOAuthState(state, now + 1000, secret);
    assert.equal(verified?.organizationId, 1);
    assert.equal(verifyQuickbooksOAuthState(`${state}x`, now + 1000, secret), null);
    assert.equal(verifyQuickbooksOAuthState(state, now + 20 * 60 * 1000, secret), null);
  });
});
