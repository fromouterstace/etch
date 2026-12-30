import assert from "node:assert/strict";
import test from "node:test";
import { canonicalSupplierInvoice } from "./fixtures/canonical-supplier-documents";
import { isInvoiceCommitWorkWithinLimits } from "../lib/invoice-commit-limits";

test("canonical supplier invoice work stays within commit limits", () => {
  assert.equal(
    isInvoiceCommitWorkWithinLimits({
      lineItemCount: canonicalSupplierInvoice.materials.length,
      bundleCount: canonicalSupplierInvoice.bundleCount,
      slabCount: canonicalSupplierInvoice.slabCount,
    }),
    true,
  );
});

test("invoice commit rejects work totals beyond the bounded batch limits", () => {
  assert.equal(
    isInvoiceCommitWorkWithinLimits({ lineItemCount: 251, bundleCount: 1, slabCount: 1 }),
    false,
  );
  assert.equal(
    isInvoiceCommitWorkWithinLimits({ lineItemCount: 1, bundleCount: 2_001, slabCount: 1 }),
    false,
  );
});
