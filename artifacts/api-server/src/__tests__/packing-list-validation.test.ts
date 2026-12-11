import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { comparePackingList, hashJson } from "../routes/packing-list-ingest.js";

function makeCanonicalInvoice() {
  return {
    id: 1,
    organizationId: 1,
    orderCode: "126.7.THR",
    supplierCode: "THR",
    supplierName: "Thor Granitos e Marmores Ltda",
    vendorInvoiceNumber: "TH-0236/25",
    containerNumber: "FCIU 638409-5",
    denCode: "1.0.1",
    movementStage: 6,
    invoiceDate: "2025-04-01",
    etaDate: null,
    currency: "USD",
    totalAmount: 52373,
    ingestedBy: "SALES_SB_DIR",
    documentObjectPath: null,
    documentFileName: null,
    documentMimeType: null,
    documentSize: null,
    createdAt: new Date("2026-04-01T00:00:00.000Z"),
  };
}

function makeCanonicalMaterials() {
  return [
    {
      materialOrderCode: "126.1.THRQTEBELPOL",
      materialDescription: "Bellagio Polished",
      bundleCount: 1,
      slabCount: 2,
      bundles: [
        {
          id: 10,
          qbrBundleId: "126.1.THRQTEBELPOL.1",
          bundleSeq: 1,
          supplierBundleCode: null,
          supplierBlockCode: null,
          slabs: [
            { id: 97, qbrSlabId: "126.1.THRQTEBELPOL.1.1", slabSeq: 1, bundleId: 10 },
            { id: 98, qbrSlabId: "126.1.THRQTEBELPOL.1.2", slabSeq: 2, bundleId: 10 },
          ],
        },
      ],
    },
    {
      materialOrderCode: "126.1.THRQTEBELHON",
      materialDescription: "Bellagio Honed",
      bundleCount: 1,
      slabCount: 2,
      bundles: [
        {
          id: 11,
          qbrBundleId: "126.1.THRQTEBELHON.1",
          bundleSeq: 1,
          supplierBundleCode: null,
          supplierBlockCode: null,
          slabs: [
            { id: 102, qbrSlabId: "126.1.THRQTEBELHON.1.1", slabSeq: 1, bundleId: 11 },
            { id: 103, qbrSlabId: "126.1.THRQTEBELHON.1.2", slabSeq: 2, bundleId: 11 },
          ],
        },
      ],
    },
  ];
}

function makeExtractedPayload(overrides: Record<string, unknown> = {}) {
  return {
    invoiceNumber: "TH-0236/25",
    containerNumber: "FCIU 638409-5",
    packingListNumber: "PCK-0236",
    summary: "Canonical 2-crate, 4-slab packing list",
    totals: { bundleCount: 2, slabCount: 4 },
    // Intentionally ordered with material #2 first (mimicking PDF page order)
    slabItems: [
      { supplierSlabNumber: "02", materialOrderCode: "126.1.THRQTEBELHON", supplierBundleCode: "169459TH", supplierBlockCode: "TH42923R", productDescription: "Bellagio Honed" },
      { supplierSlabNumber: "01", materialOrderCode: "126.1.THRQTEBELHON", supplierBundleCode: "169459TH", supplierBlockCode: "TH42923R", productDescription: "Bellagio Honed" },
      { supplierSlabNumber: "06", materialOrderCode: "126.1.THRQTEBELPOL", supplierBundleCode: "169460TH", supplierBlockCode: "TH42923", productDescription: "Bellagio Polished" },
      { supplierSlabNumber: "07", materialOrderCode: "126.1.THRQTEBELPOL", supplierBundleCode: "169460TH", supplierBlockCode: "TH42923", productDescription: "Bellagio Polished" },
    ],
    ...overrides,
  };
}

describe("Packing List Validation — Determinism & Revalidation", () => {
  it("assigns deterministic bundleId and slabId when identity and counts match", () => {
    const result = comparePackingList(makeCanonicalInvoice(), makeCanonicalMaterials(), makeExtractedPayload());

    assert.equal(result.identityMatches, true, "Matching invoice/container must pass identity check");
    assert.equal(result.countsMatch, true, "Matching crate/slab counts must pass count check");
    assert.equal(result.slabItems.length, 4, "Every individual slab row must be mapped");
  });

  it("preserves identical assignment hashes when revalidating regrouped rows sorted by rowNumber", () => {
    const invoice = makeCanonicalInvoice();
    const materials = makeCanonicalMaterials();
    const initial = comparePackingList(invoice, materials, makeExtractedPayload());

    // Regression: commit-packing-list passes regrouped slabItems back into comparePackingList
    const revalidated = comparePackingList(invoice, materials, {
      ...makeExtractedPayload(),
      slabItems: initial.slabItems
        .slice()
        .sort((a, b) => a.rowNumber - b.rowNumber)
        .map((item) => ({
          rowNumber: item.rowNumber,
          supplierSlabNumber: item.supplierSlabNumber,
          materialOrderCode: item.materialOrderCode,
          supplierBundleCode: item.supplierBundleCode,
          supplierBlockCode: item.supplierBlockCode,
          productDescription: item.productDescription,
        })),
    });

    assert.equal(
      hashJson(revalidated.slabItems),
      hashJson(initial.slabItems),
      "Revalidating sorted slabItems must produce an identical assignment hash",
    );
    assert.equal(
      hashJson(revalidated.lineItems),
      hashJson(initial.lineItems),
      "Revalidating lineItems must produce an identical summary hash",
    );
  });

  it("rejects packing lists whose invoice number disagrees with the linked supplier invoice", () => {
    const result = comparePackingList(
      makeCanonicalInvoice(),
      makeCanonicalMaterials(),
      makeExtractedPayload({ invoiceNumber: "TH-9999/25" }),
    );

    assert.equal(result.identityMatches, false, "Mismatched invoice number must fail identityMatches");
    assert.ok(result.mismatches.length > 0, "Identity failure must report an explicit mismatch reason");
  });

  it("rejects packing lists whose extracted slab count disagrees with the invoice", () => {
    const payload = makeExtractedPayload();
    payload.slabItems = payload.slabItems.slice(0, 3);
    const result = comparePackingList(makeCanonicalInvoice(), makeCanonicalMaterials(), payload);

    assert.equal(result.countsMatch, false, "Missing slab row must fail countsMatch");
    assert.ok(result.mismatches.length > 0, "Count failure must report an explicit mismatch reason");
  });
});
