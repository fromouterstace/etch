import assert from "node:assert/strict";
import test from "node:test";
import { canonicalSupplierInvoice } from "./fixtures/canonical-supplier-documents";
import { scanHtmlText, stripHtmlToText } from "../lib/html-text";
import { isEmptyDynamicInventoryShell } from "../lib/onboarding-inventory-audit";

test("HTML text scanning preserves canonical invoice text and JSON-LD", () => {
  const description = canonicalSupplierInvoice.materials[0]!.description;
  const result = scanHtmlText(
    `<title>${canonicalSupplierInvoice.vendorInvoiceNumber}</title><p>${description}</p><script type="application/ld+json">{"@type":"Product"}</script>`,
    { captureJsonLd: true },
  );

  assert.equal(result.pageTitle, canonicalSupplierInvoice.vendorInvoiceNumber);
  assert.match(result.text, new RegExp(description));
  assert.match(result.jsonLdBlocks[0] ?? "", /"Product"/);
});

test("HTML entity decoding runs once and excludes executable content", () => {
  const html = "<p>&amp;lt;script&amp;gt;</p><script>not visible</script>";

  assert.equal(stripHtmlToText(html), "&lt;script&gt;");
});

test("visible text keeps separators between inline markup and comments", () => {
  const words = canonicalSupplierInvoice.materials[0]!.description.split(" ");
  const html = `<span>${words[0]}</span><!-- separator --><span>${words[1]}</span>`;

  assert.equal(stripHtmlToText(html), `${words[0]} ${words[1]}`);
});

test("dynamic inventory shell detection handles case and spacing without regex", () => {
  const html = "<DIV id='divPagina'></DIV><script>obterListaBundles ()</script>";

  assert.equal(isEmptyDynamicInventoryShell(html), true);
});

test("dynamic inventory shell detection ignores markup inside executable text", () => {
  const html = "<script><div id='divPagina'></div>obterListaBundles()</script>";

  assert.equal(isEmptyDynamicInventoryShell(html), false);
});
