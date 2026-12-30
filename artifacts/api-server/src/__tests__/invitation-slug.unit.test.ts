import assert from "node:assert/strict";
import test from "node:test";
import { canonicalSupplierInvoice } from "./fixtures/canonical-supplier-documents";
import { slugifyOrganizationName } from "../lib/invitations";

test("organization slugification normalizes a canonical invoice identifier", () => {
  assert.equal(slugifyOrganizationName(canonicalSupplierInvoice.vendorInvoiceNumber), "th-0236-25");
});
