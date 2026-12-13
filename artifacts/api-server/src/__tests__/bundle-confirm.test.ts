import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDocumentRefs,
  signBundleVerification,
  verifyBundleAgainstDocuments,
  verifyBundleVerification,
  type BundleVerificationInput,
} from "../routes/bundle-confirm.js";

function makeCanonicalContext(overrides: Partial<BundleVerificationInput> = {}): BundleVerificationInput {
  return {
    bundle: {
      id: 9,
      qbrBundleId: "126.3.THRQTETAJPOL.3",
      supplierBundleCode: "169447TH",
      supplierBlockCode: "TH43058",
      movementStage: 13,
      denCode: "2.0.1",
    },
    container: {
      id: 6,
      qbrContainerId: "126.3.THRQTETAJPOL",
      containerNumber: "FCIU 638409-5-2",
      vendorInvoiceNumber: "TH-0236/25",
    },
    birthstone: {
      birthstoneCode: "THRQTETAJPOL",
      stoneSpeciesName: "Taj Mahal",
      stoneFinishName: "Polished",
      defaultPricePerSqFt: 110,
    },
    slabs: [
      { id: 76, slabSeq: 1, qbrSlabId: "126.3.THRQTETAJPOL.3.1", sqFt: 71.8, salesQuotePrice: 7898, movementStage: 13, activeQuoteId: null },
      { id: 77, slabSeq: 2, qbrSlabId: "126.3.THRQTETAJPOL.3.2", sqFt: 71.8, salesQuotePrice: 7898, movementStage: 13, activeQuoteId: null },
    ],
    invoice: {
      id: 1,
      orderCode: "126.7.THR",
      supplierCode: "THR",
      supplierName: "Thor Granitos e Marmores Ltda",
      vendorInvoiceNumber: "TH-0236/25",
      containerNumber: "FCIU 638409-5",
      totalAmount: 52373,
      currency: "USD",
    },
    packingList: {
      id: 1,
      supplierInvoiceId: 1,
      packingListNumber: "PCK-0236",
      vendorInvoiceNumber: "TH-0236/25",
      containerNumber: "FCIU 638409-5",
      documentFileName: "TH0236-25 PCK.pdf",
      totalBundleCount: 7,
      totalSlabCount: 42,
      summary: "7 crates, 42 slabs",
    },
    packingListItems: [
      { id: 1, rowNumber: 15, bundleId: 9, slabId: 76, supplierSlabNumber: "15", materialOrderCode: "126.3.THRQTETAJPOL", supplierBundleCode: "169447TH", supplierBlockCode: "TH43058", productDescription: "Taj Mahal Polished" },
      { id: 2, rowNumber: 16, bundleId: 9, slabId: 77, supplierSlabNumber: "16", materialOrderCode: "126.3.THRQTETAJPOL", supplierBundleCode: "169447TH", supplierBlockCode: "TH43058", productDescription: "Taj Mahal Polished" },
    ],
    invoiceTotals: { bundleCount: 7, slabCount: 42 },
    ...overrides,
  };
}

describe("TCF Den 2.0.1 Bundle Verification — Packing List & Invoice Parity", () => {
  it("passes verification and derives canonical invoice and packing-list refs when all records match", () => {
    const result = verifyBundleAgainstDocuments(makeCanonicalContext());

    assert.equal(result.packingListMatches, true);
    assert.equal(result.invoiceMatches, true);
    assert.equal(result.allSlabsAccountedFor, true);
    assert.equal(result.supplierInvoiceRef, "FCIU6384095_126.7.THR");
    assert.equal(result.supplierPackingListRef, "FCIU6384095_126.8.THR");
  });

  it("computes per-slab cost and total bundle cost from the supplier invoice unit cost", () => {
    const result = verifyBundleAgainstDocuments(makeCanonicalContext());

    assert.equal(result.costPerSqFt, 110);
    assert.equal(result.slabDetails[0]!.slabCost, 7898);
    assert.equal(result.totalBundleCost, 15796);
  });

  it("uses landed cost per slab and defaults salesQuotePrice to 2x landed cost", () => {
    const result = verifyBundleAgainstDocuments(
      makeCanonicalContext({
        landedCostBySlabId: {
          76: { landedCost: 2050.25, landedCostPerSqft: 28.555 },
          77: { landedCost: 2050.25, landedCostPerSqft: 28.555 },
        },
      }),
    );

    assert.equal(result.slabDetails[0]!.slabCost, 2050.25);
    assert.equal(result.slabDetails[0]!.costPerSqFt, 28.56);
    assert.equal(result.slabDetails[0]!.salesQuotePrice, 4100.5);
    assert.equal(result.totalBundleCost, 4100.5);
  });

  it("fails packingListMatches when an active slab in the bundle has no packing-list row", () => {
    const base = makeCanonicalContext();
    const result = verifyBundleAgainstDocuments({
      ...base,
      packingListItems: base.packingListItems.slice(0, 1),
    });

    assert.equal(result.packingListMatches, false, "Missing packing-list slab assignment must fail verification");
    assert.equal(result.allSlabsAccountedFor, false);
  });

  it("fails invoiceMatches when the packing list invoice number disagrees with the linked supplier invoice", () => {
    const base = makeCanonicalContext();
    const result = verifyBundleAgainstDocuments({
      ...base,
      packingList: { ...base.packingList!, vendorInvoiceNumber: "TH-9999/25" },
    });

    assert.equal(result.invoiceMatches, false, "Mismatched vendor invoice number must fail invoiceMatches");
    assert.ok(result.discrepancies.length > 0);
  });

  it("builds deterministic invoice and packing-list refs from normalized container and order code", () => {
    const refs = buildDocumentRefs("FCIU 638409-5", "126.7.THR");

    assert.equal(refs.supplierInvoiceRef, "FCIU6384095_126.7.THR");
    assert.equal(refs.supplierPackingListRef, "FCIU6384095_126.8.THR");
  });

  it("verifies signed bundle confirmation tokens and rejects tampered digests", () => {
    const prevSecret = process.env.SESSION_SECRET;
    process.env.SESSION_SECRET = "test-session-secret";
    try {
      const seededNow = 1_775_000_000_000;
      const token = signBundleVerification(9, "digest-abc", seededNow);

      assert.equal(verifyBundleVerification(token, 9, "digest-abc", seededNow + 1000), true);
      assert.equal(verifyBundleVerification(token, 9, "digest-tampered", seededNow + 1000), false);
    } finally {
      if (prevSecret === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = prevSecret;
    }
  });
});
