import assert from "node:assert/strict";
import test from "node:test";
import { canonicalSupplierInvoice } from "./fixtures/canonical-supplier-documents";
import {
  isInvoiceCommitWorkWithinLimits,
  validateInvoiceCommitWorkWithinLimits,
} from "../lib/invoice-commit-limits";

test("canonical supplier invoice work stays within commit limits", () => {
  assert.equal(
    isInvoiceCommitWorkWithinLimits({
      lineItemCount: canonicalSupplierInvoice.materials.length,
      bundleCount: canonicalSupplierInvoice.bundleCount,
      slabCount: canonicalSupplierInvoice.slabCount,
    }),
    true,
  );
  assert.equal(
    validateInvoiceCommitWorkWithinLimits(canonicalSupplierInvoice.materials.map((material) => ({
      bundleCount: material.bundles.length,
      totalSlabCount: material.bundles.reduce((count, bundle) => count + bundle.slabs.length, 0),
    }))),
    null,
  );
});

test("invoice commit rejects work totals beyond the bounded batch limits", () => {
  assert.equal(
    isInvoiceCommitWorkWithinLimits({ lineItemCount: 251, bundleCount: 1, slabCount: 1 }),
    false,
  );
  assert.equal(
    validateInvoiceCommitWorkWithinLimits([{ bundleCount: 2_001, totalSlabCount: 1 }]),
    "A material line exceeds the maximum crate count.",
  );
  assert.equal(
    isInvoiceCommitWorkWithinLimits({ lineItemCount: 1, bundleCount: 2_001, slabCount: 1 }),
    false,
  );
});
