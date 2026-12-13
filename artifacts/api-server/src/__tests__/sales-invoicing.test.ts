import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildInvoiceCode } from "../lib/nqt-standards.js";
import { nextInvoiceSequenceForRepDate } from "../routes/sales-invoicing.js";
import { buildInvoiceEmailRaw } from "../lib/gmail-sender.js";

const SEEDED_DATE = new Date("2026-12-10T16:00:00.000Z");

describe("Sales Invoicing — NMMDDYYYYABC Sequencing & Gmail Payload", () => {
  it("computes the next daily sales_invoice_id sequence N per rep and date", () => {
    const seq = nextInvoiceSequenceForRepDate(
      ["112102026SBR", "212102026SBR", "112102026JMO", null],
      "SBR",
      SEEDED_DATE,
    );

    assert.equal(seq, 3);
    assert.equal(buildInvoiceCode("SBR", seq, SEEDED_DATE), "312102026SBR");
  });

  it("builds a base64url RFC 2822 Gmail invoice payload referencing Den 2.0.5.<invoice_id> and Cash Price", () => {
    const raw = buildInvoiceEmailRaw({
      toEmail: "client@example.com",
      clientName: "Stacy",
      invoiceCode: "112102026SBR",
      quoteCode: "SBR121020261",
      salesRepName: "Stacy Bradford",
      salesRepInitials: "SBR",
      subtotal: 3228.64,
      discountTotal: 0,
      salesTaxRatePercent: 8.25,
      salesTaxAmount: 266.36,
      cashTotal: 3495,
      paymentProcessingFeePercent: 3.0,
      processingFeeAmount: 104.85,
      totalAmount: 3599.85,
      lineItems: [
        { qbrSlabId: "126.3.THRQTETAJPOL.3.2", description: "Taj Mahal Polished", amount: 3228.64, lineType: "inventory" },
      ],
    });
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    const subjectMatch = decoded.match(/^Subject: =\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=$/m);
    const decodedSubject = subjectMatch ? Buffer.from(subjectMatch[1], "base64").toString("utf8") : "";

    assert.equal(decodedSubject, "Texas Counter Fitters — Sales Invoice 112102026SBR");
    assert.match(decoded, /2\.0\.5\.112102026SBR/);
    assert.match(decoded, /Cash Price \(No Processing Fee\)/);
  });
});
