import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildInvoiceCode,
  buildQuoteCode,
  deriveThreeLetterInitials,
} from "../lib/nqt-standards.js";
import {
  computeQuotePricing,
  nextQuoteSequenceForRepDate,
} from "../routes/sales-quote-builder.js";
import { buildQuoteEmailRaw } from "../lib/gmail-sender.js";
import { parsePhysicalShowroomBay } from "../lib/slab-reservation.js";

const SEEDED_DATE = new Date("2026-12-10T16:00:00.000Z");

describe("Sales Quote Builder — Canonical IDs, Hold Rollback & Gmail Payload", () => {
  it("derives 3-letter sales rep initials and formats ABCMMDDYYYYN and NMMDDYYYYABC", () => {
    const abc = deriveThreeLetterInitials("SB", "Stacy Bradford");

    assert.equal(abc, "SBR");
    assert.equal(buildQuoteCode(abc, 2, SEEDED_DATE), "SBR121020262");
    assert.equal(buildInvoiceCode(abc, 2, SEEDED_DATE), "212102026SBR");
  });

  it("increments daily sequence N per rep and date without collisions", () => {
    const next = nextQuoteSequenceForRepDate(
      ["SBR121020261", "SBR121020262", "JMO121020261"],
      "SBR",
      SEEDED_DATE,
    );

    assert.equal(next, 3);
  });

  it("uses Texas local date when UTC has already crossed into the next day", () => {
    const utcAfterMidnight = new Date("2026-12-14T00:30:00.000Z");

    assert.equal(buildQuoteCode("TCO", 1, utcAfterMidnight), "TCO121320261");
    assert.equal(
      nextQuoteSequenceForRepDate(["TCO121320261"], "TCO", utcAfterMidnight),
      2,
    );
  });

  it("uses the configured tenant time zone instead of the server time zone", () => {
    const instant = new Date("2026-12-14T07:30:00.000Z");

    assert.equal(buildQuoteCode("TCO", 1, instant, "America/Chicago"), "TCO121420261");
    assert.equal(buildQuoteCode("TCO", 1, instant, "America/Los_Angeles"), "TCO121320261");
    assert.equal(
      nextQuoteSequenceForRepDate(
        ["TCO121320261"],
        "TCO",
        instant,
        "America/Los_Angeles",
      ),
      2,
    );
  });

  it("parses saved originalDenCode for clean rollback from 2.0.2 to 2.(1-10).(0-9)", () => {
    const restored = parsePhysicalShowroomBay("2.1.5")!;

    assert.equal(restored.whLocationId, 1);
    assert.equal(restored.whSlot, 5);
  });

  it("computes percentage discount, sales tax, and payment processing fee accurately", () => {
    const pricing = computeQuotePricing({
      subtotal: 1000,
      discountMode: "percent",
      discountValue: 10,
      salesTaxRatePercent: 8.25,
      paymentProcessingFeePercent: 3.0,
    });

    assert.equal(pricing.discountAmount, 100);
    assert.equal(pricing.salesTaxAmount, 74.25);
    assert.equal(pricing.cashTotal, 974.25);
    assert.equal(pricing.processingFeeAmount, 29.23);
    assert.equal(pricing.totalAmount, 1003.48);
  });

  it("builds a base64url RFC 2822 Gmail payload with company address, rep contact, and Pay Online link", () => {
    const raw = buildQuoteEmailRaw({
      companyAddress: "909 N Bowser Rd, Richardson, TX 75081",
      toEmail: "client@example.com",
      clientName: "Highland Park Homes",
      quoteCode: "SBR121020261",
      salesRepName: "Stacy Bradford",
      salesRepInitials: "SBR",
      salesRepEmail: "stacy@texascounterfitters.com",
      subtotal: 3228.64,
      discountTotal: 200,
      salesTaxRatePercent: 8.25,
      salesTaxAmount: 249.86,
      cashTotal: 3278.5,
      paymentProcessingFeePercent: 3.0,
      processingFeeAmount: 98.36,
      totalAmount: 3376.86,
      paymentUrl: "https://square.link/u/test-quote-link",
      paymentProviderName: "Square",
      lineItems: [
        { qbrSlabId: "126.3.THRQTETAJPOL.3.2", description: "Taj Mahal Polished", amount: 3228.64, lineType: "inventory" },
      ],
    });
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    const subjectMatch = decoded.match(/^Subject: =\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=$/m);
    const decodedSubject = subjectMatch ? Buffer.from(subjectMatch[1], "base64").toString("utf8") : "";

    assert.match(decoded, /To: client@example\.com/);
    assert.match(decoded, /Reply-To: stacy@texascounterfitters\.com/);
    assert.equal(decodedSubject, "👋 Highland - Texas Counter Fitters Sales Quote SBR121020261");
    assert.match(decoded, /909 N Bowser Rd, Richardson, TX 75081/);
    assert.match(decoded, /Stacy Bradford/);
    assert.match(decoded, /stacy@texascounterfitters\.com/);
    assert.match(decoded, /2\.0\.4\.SBR121020261/);
    assert.match(decoded, /Cash Price \(No Processing Fee\)/);
    assert.match(decoded, /https:\/\/square\.link\/u\/test-quote-link/);
  });
});
