import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  LIFECYCLE_STAGES,
  buildBirthstoneCode,
  buildBundleQbr,
  buildInvoiceCode,
  buildQuoteCode,
  buildSlabQbr,
  buildTransactionId,
  getStageDef,
  resolveDenForStage,
} from "../lib/nqt-standards.js";

const SEEDED_DATE = new Date("2026-04-01T15:30:45.000Z");

describe("NQT Standards — Birthstones & QBR IDs", () => {
  it("formats a deterministic uppercase 12-char Birthstone code from canonical segments", () => {
    const code = buildBirthstoneCode("thr", "qte", "taj", "pol");

    assert.equal(code, "THRQTETAJPOL", "Birthstone code must concatenate uppercase supplier/class/species/finish");
    assert.equal(code.length, 12, "Canonical Birthstone code must be 12 characters");
  });

  it("produces palindromic left-referenced bundle IDs from canonical container parts", () => {
    const result = buildBundleQbr("FCIU6384095", 3, 2, "THRQTETAJPOL");

    assert.equal(result.qbrBundleId, "1.3.THRQTETAJPOL.2");
    assert.equal(result.qbrLeftRef, "FCIU6384095_1.2.THRQTETAJPOL");
  });

  it("produces palindromic right-referenced slab IDs nested under their bundle", () => {
    const result = buildSlabQbr("FCIU6384095", 3, 2, 1, "THRQTETAJPOL");

    assert.equal(result.qbrSlabId, "1.3.THRQTETAJPOL.2.1");
    assert.equal(result.qbrRightRef, "THRQTETAJPOL.2.1_FCIU6384095");
  });
});

describe("NQT Standards — 21-Stage Lifecycle & Den Resolution", () => {
  it("covers every stage from -2 through 20 contiguously without gaps", () => {
    const stages = LIFECYCLE_STAGES.map((s) => s.stage);

    assert.equal(stages.length, 23, "Lifecycle must define all 23 stages (-2..20)");
    assert.equal(stages[0], -2);
    assert.equal(stages[stages.length - 1], 20);
  });

  it("resolves HOU physical storage Den 1.(1-10).(0-9) at stage 8", () => {
    const den = resolveDenForStage(8, { whLocationId: 10, whSlot: 5 });

    assert.equal(den.denCode, "1.10.5");
    assert.equal(den.whId, 1, "Stage 8 must belong to HOU warehouse (whId=1)");
  });

  it("resolves HOU virtual bundle transfer Dens 1.11, 1.12, and 1.13 with bundle_ID", () => {
    const bundleRef = "126.1.THRQTEBELPOL.1";

    assert.equal(resolveDenForStage(9, { bundleRef }).denCode, `1.11.${bundleRef}`);
    assert.equal(resolveDenForStage(10, { bundleRef }).denCode, `1.12.${bundleRef}`);
    assert.equal(resolveDenForStage(11, { bundleRef }).denCode, `1.13.${bundleRef}`);
  });

  it("resolves TCF intake Den 2.0.0 at stage 12 with whId=2", () => {
    const den = resolveDenForStage(12);

    assert.equal(den.denCode, "2.0.0");
    assert.equal(den.whId, 2, "Stage 12 TCF-IN must belong to TCF facility (whId=2)");
    assert.equal(getStageDef(12).phase, 2);
  });

  it("resolves dynamic TCF Quote and Invoice Dens at stages 16 and 17", () => {
    const quoteDen = resolveDenForStage(16, { quoteCode: "SBR040120261" });
    const invoiceDen = resolveDenForStage(17, { invoiceCode: "104012026SBR" });

    assert.equal(quoteDen.denCode, "2.11.SBR040120261");
    assert.equal(invoiceDen.denCode, "2.12.104012026SBR");
  });

  it("offsets Site 1 virtual bundle Dens to zoneCount + 1, + 2, and + 3 for custom zone counts", () => {
    const bundleRef = "126.1.THRQTEBELPOL.1";
    assert.equal(resolveDenForStage(9, { bundleRef, zoneCount: 6 }).denCode, `1.7.${bundleRef}`);
    assert.equal(resolveDenForStage(10, { bundleRef, zoneCount: 6 }).denCode, `1.8.${bundleRef}`);
    assert.equal(resolveDenForStage(11, { bundleRef, zoneCount: 6 }).denCode, `1.9.${bundleRef}`);
    assert.equal(resolveDenForStage(9, { bundleRef, zoneCount: 14 }).whLocationId, 15);
  });

  it("offsets Site 2 virtual quote, invoice, and payment Dens to zoneCount + 1, + 2, and + 3", () => {
    assert.equal(resolveDenForStage(16, { quoteCode: "Q1", zoneCount: 6 }).denCode, "2.7.Q1");
    assert.equal(resolveDenForStage(17, { invoiceCode: "I1", zoneCount: 6 }).denCode, "2.8.I1");
    assert.equal(resolveDenForStage(18, { zoneCount: 6 }).denCode, "2.9");
    assert.equal(resolveDenForStage(16, { quoteCode: "Q1", zoneCount: 14 }).denCode, "2.15.Q1");
    assert.equal(resolveDenForStage(17, { invoiceCode: "I1", zoneCount: 14 }).denCode, "2.16.I1");
    assert.equal(resolveDenForStage(18, { zoneCount: 14 }).denCode, "2.17");
  });
});

describe("NQT Standards — Deterministic Sales Document IDs", () => {
  it("formats quote (ABCMMDDYYYYN), invoice (NMMDDYYYYABC), and transaction IDs from a seeded clock", () => {
    const quoteCode = buildQuoteCode("sbr", 1, SEEDED_DATE);
    const invoiceCode = buildInvoiceCode("sbr", 1, SEEDED_DATE);
    const txId = buildTransactionId(invoiceCode, SEEDED_DATE);

    assert.equal(quoteCode, "SBR040120261");
    assert.equal(invoiceCode, "104012026SBR");
    assert.match(txId, /^104012026SBR_040126_\d{6}$/, "Transaction ID must embed invoice code, date, and HHMMSS");
  });
});
