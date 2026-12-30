import assert from "node:assert/strict";
import test from "node:test";
import { canonicalSupplierInvoice } from "./fixtures/canonical-supplier-documents";
import { slugifySupplier } from "../lib/supplier-slug";

test("supplier slugification preserves the canonical supplier name segments", () => {
  assert.equal(
    slugifySupplier(canonicalSupplierInvoice.supplierName),
    "thor-granitos-e-marmores-ltda",
  );
});
