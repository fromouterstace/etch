import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { SupplierInvoiceRow } from "@workspace/db";
import { comparePackingList, hashJson } from "../routes/packing-list-ingest.js";
import {
  canonicalSupplierInvoice,
  canonicalSupplierPackingList,
} from "./fixtures/canonical-supplier-documents.js";

function makeCanonicalInvoice() {
  return {
    id: 1,
    organizationId: 1,
    orderId: 1,
    supplierId: 1,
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
  } as SupplierInvoiceRow;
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

  it("maps supplier packing lists from the last page up with exact per-slab specs", () => {
    const result = comparePackingList(makeCanonicalInvoice(), makeCanonicalMaterials(), makeExtractedPayload());
    const bellagioSlab2 = result.slabItems.find((item) => item.slabQbrId === "126.1.THRQTEBELPOL.1.2");

    assert.ok(bellagioSlab2, "Canonical Bellagio slab 126.1.THRQTEBELPOL.1.2 must be mapped");
    assert.deepEqual(
      {
        slabNo: bellagioSlab2.supplierSlabNumber,
        bundleCode: bellagioSlab2.supplierBundleCode,
        blockCode: bellagioSlab2.supplierBlockCode,
        slabWidth: bellagioSlab2.slabWidth,
        slabHeight: bellagioSlab2.slabHeight,
        slabCm: bellagioSlab2.slabCm,
        slabSqft: bellagioSlab2.slabSqft,
        slabSqm: bellagioSlab2.slabSqm,
        slabQuantity: bellagioSlab2.slabQuantity,
        slabNetKg: bellagioSlab2.slabNetKg,
        slabGrossKg: bellagioSlab2.slabGrossKg,
      },
      {
        slabNo: "09",
        bundleCode: "169460TH",
        blockCode: "TH42923",
        slabWidth: 130.31,
        slabHeight: 76.38,
        slabCm: 3.0,
        slabSqft: 69.1,
        slabSqm: 6.42,
        slabQuantity: 1,
        slabNetKg: 520.89,
        slabGrossKg: 533.87,
      },
      "Last-page-up ordering must map 126.1.THRQTEBELPOL.1.2 to exact slab 09 specs in bundle 169460TH",
    );
  });

  it("matches crates with uneven slab counts accurately under last-page-up ordering", () => {
    const result = comparePackingList(makeCanonicalInvoice(), makeCanonicalMaterials(), makeExtractedPayload());
    const blackDiamondLine = result.lineItems.find((line) => line.materialOrderCode === "126.2.THRGRABLDLTH");
    const crate169287 = result.slabItems.filter((item) => item.supplierBundleCode === "169287TH");
    const crate169286 = result.slabItems.filter((item) => item.supplierBundleCode === "169286TH");

    assert.deepEqual(blackDiamondLine?.supplierBundleCodes, ["169287TH", "169286TH"], "Last-page-up order discovers 169287TH before 169286TH");
    assert.equal(crate169287.length, 5, "169287TH must map to the 5-slab invoice bundle");
    assert.equal(crate169286.length, 6, "169286TH must map to the 6-slab invoice bundle");
  });

  it("parses European comma decimals on per-slab measurements and weights", () => {
    const payload = makeExtractedPayload();
    const slabItems: Array<Record<string, unknown>> = payload.slabItems.map((item) => ({ ...item }));
    const lastIdx = slabItems.length - 2; // slab_no 09
    slabItems[lastIdx] = {
      ...slabItems[lastIdx],
      slabWidth: "130,31",
      slabSqm: "6,4200",
      slabNetKg: "520,89",
    };

    const result = comparePackingList(makeCanonicalInvoice(), makeCanonicalMaterials(), { ...payload, slabItems });
    const bellagioSlab2 = result.slabItems.find((item) => item.slabQbrId === "126.1.THRQTEBELPOL.1.2");

    assert.equal(bellagioSlab2?.slabWidth, 130.31, "Comma decimal width must parse cleanly");
    assert.equal(bellagioSlab2?.slabSqm, 6.42, "Comma decimal sqm must parse cleanly");
    assert.equal(bellagioSlab2?.slabNetKg, 520.89, "Comma decimal net kg must parse cleanly");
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
          slabWidth: item.slabWidth,
          slabHeight: item.slabHeight,
          slabCm: item.slabCm,
          slabSqft: item.slabSqft,
          slabSqm: item.slabSqm,
          slabQuantity: item.slabQuantity,
          slabNetKg: item.slabNetKg,
          slabGrossKg: item.slabGrossKg,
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
