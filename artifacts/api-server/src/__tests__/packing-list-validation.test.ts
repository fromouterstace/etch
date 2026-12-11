import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { comparePackingList, hashJson } from "../routes/packing-list-ingest.js";
import {
  canonicalSupplierInvoice,
  canonicalSupplierPackingList,
} from "./fixtures/canonical-supplier-documents.js";

function makeCanonicalInvoice() {
  return {
    id: 1,
    organizationId: 1,
    orderCode: "126.7.THR",
    supplierCode: canonicalSupplierInvoice.supplierCode,
    supplierName: canonicalSupplierInvoice.supplierName,
    vendorInvoiceNumber: canonicalSupplierInvoice.vendorInvoiceNumber,
    containerNumber: canonicalSupplierInvoice.containerNumber,
    denCode: "1.0.1",
    movementStage: 6,
    invoiceDate: canonicalSupplierInvoice.invoiceDate,
    etaDate: canonicalSupplierInvoice.etaDate,
    currency: canonicalSupplierInvoice.currency,
    totalAmount: canonicalSupplierInvoice.totalAmount,
    ingestedBy: "SALES_SB_DIR",
    documentObjectPath: null,
    documentFileName: null,
    documentMimeType: null,
    documentSize: null,
    createdAt: new Date("2026-04-01T00:00:00.000Z"),
  };
}

function makeCanonicalMaterials() {
  let nextBundleId = 10;
  let nextSlabId = 97;
  return canonicalSupplierInvoice.materials.map((material) => {
    const bundles = material.bundles.map((sourceBundle, bundleIndex) => {
      const bundleId = nextBundleId++;
      const slabs = sourceBundle.slabNumbers.map((_, slabIndex) => {
        const slabSeq = slabIndex + 1;
        return {
          id: nextSlabId++,
          qbrSlabId: `${material.materialOrderCode}.${bundleIndex + 1}.${slabSeq}`,
          slabSeq,
          bundleId,
        };
      });
      return {
        id: bundleId,
        qbrBundleId: `${material.materialOrderCode}.${bundleIndex + 1}`,
        bundleSeq: bundleIndex + 1,
        supplierBundleCode: null,
        supplierBlockCode: material.blockCode,
        slabs,
      };
    });
    return {
      materialOrderCode: material.materialOrderCode,
      materialDescription: material.description,
      bundleCount: bundles.length,
      slabCount: bundles.reduce((sum, bundle) => sum + bundle.slabs.length, 0),
      bundles,
    };
  });
}

function makeExtractedPayload(overrides: Record<string, unknown> = {}) {
  return {
    ...canonicalSupplierPackingList,
    slabItems: canonicalSupplierPackingList.slabItems.map((item, index) => ({
      ...item,
      rowNumber: index + 1,
    })),
    ...overrides,
  };
}

describe("Packing List Validation — Determinism & Revalidation", () => {
  it("assigns deterministic bundleId and slabId when identity and counts match", () => {
    const result = comparePackingList(makeCanonicalInvoice(), makeCanonicalMaterials(), makeExtractedPayload());

    assert.equal(result.identityMatches, true, "Matching invoice/container must pass identity check");
    assert.equal(result.countsMatch, true, "Matching crate/slab counts must pass count check");
    assert.equal(result.slabItems.length, canonicalSupplierInvoice.slabCount, "Every attached packing-list row must be mapped");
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
