import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  LIFECYCLE_STAGES,
  buildMaterialCode,
  buildMaterialOrderCode,
  buildMaterialOrderId,
  buildQbrIdentity,
  buildBundleQbr,
  buildInvoiceCode,
  buildQuoteCode,
  buildSlabQbr,
  buildTransactionId,
  getStageDef,
  resolveDenForStage,
} from "../lib/nqt-standards.js";

const SEEDED_DATE = new Date("2026-04-01T15:30:45.000Z");

describe("etch Standards — Birthstones & QBR IDs", () => {
  it("builds material_code and material_order_code from their distinct canonical segments", () => {
    const materialCode = buildMaterialCode("qte", "taj", "pol");
    const materialOrderCode = buildMaterialOrderCode("thr", materialCode);

    assert.equal(materialCode, "QTETAJPOL");
    assert.equal(materialCode.length, 9);
    assert.equal(materialOrderCode, "THRQTETAJPOL");
    assert.equal(materialOrderCode.length, 12);
  });

  it("builds bundle and slab child IDs without database row IDs or Den values", () => {
    const materialOrderId = buildMaterialOrderId(126, 3, "THRQTETAJPOL");
    const bundle = buildBundleQbr("FCIU6384095", materialOrderId, 2);
    const slab = buildSlabQbr("FCIU6384095", materialOrderId, 2, 1);

    assert.equal(bundle.qbrBundleId, "126.3.THRQTETAJPOL.2");
    assert.equal(bundle.qbrLeftRef, "FCIU6384095_126.3.THRQTETAJPOL.2");
    assert.equal(slab.qbrSlabId, "126.3.THRQTETAJPOL.2.1");
    assert.equal(slab.qbrRightRef, "FCIU6384095_126.3.THRQTETAJPOL.2.1");
    assert.equal(buildQbrIdentity("FCIU6384095", slab.qbrSlabId), slab.qbrRightRef);
  });
});

describe("etch Standards — 21-Stage Lifecycle & Den Resolution", () => {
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

  it("resolves Site 1 Zone 0 outbound bundle Dens 1.0.4, 1.0.5, and 1.0.6 with bundle_ID", () => {
    const bundleRef = "126.1.THRQTEBELPOL.1";

    assert.equal(resolveDenForStage(9, { bundleRef }).denCode, `1.0.4.${bundleRef}`);
    assert.equal(resolveDenForStage(10, { bundleRef }).denCode, `1.0.5.${bundleRef}`);
    assert.equal(resolveDenForStage(11, { bundleRef }).denCode, `1.0.6.${bundleRef}`);
    assert.equal(resolveDenForStage(9, { bundleRef, zoneCount: 14 }).denCode, `1.0.4.${bundleRef}`);
  });

  it("resolves TCF intake Den 2.0.0 at stage 12 with whId=2", () => {
    const den = resolveDenForStage(12);

    assert.equal(den.denCode, "2.0.0");
    assert.equal(den.whId, 2, "Stage 12 TCF-IN must belong to TCF facility (whId=2)");
    assert.equal(getStageDef(12).phase, 2);
  });

  it("resolves Site 2 Zone 0 Quote, Invoice, and In-Payment Dens at stages 16, 17, and 18", () => {
    const quoteDen = resolveDenForStage(16, { quoteCode: "SBR040120261" });
    const invoiceDen = resolveDenForStage(17, { invoiceCode: "104012026SBR" });
    const paymentDen = resolveDenForStage(18);

    assert.equal(quoteDen.denCode, "2.0.4.SBR040120261");
    assert.equal(invoiceDen.denCode, "2.0.5.104012026SBR");
    assert.equal(paymentDen.denCode, "2.0.6");
    assert.equal(resolveDenForStage(16, { quoteCode: "Q1", zoneCount: 14 }).denCode, "2.0.4.Q1");
    assert.equal(resolveDenForStage(17, { invoiceCode: "I1", zoneCount: 14 }).denCode, "2.0.5.I1");
    assert.equal(resolveDenForStage(18, { zoneCount: 14 }).denCode, "2.0.6");
  });
});

describe("etch Standards — Deterministic Sales Document IDs", () => {
  it("formats quote (ABCMMDDYYYYN), invoice (NMMDDYYYYABC), and transaction IDs from a seeded clock", () => {
    const quoteCode = buildQuoteCode("sbr", 1, SEEDED_DATE);
    const invoiceCode = buildInvoiceCode("sbr", 1, SEEDED_DATE);
    const txId = buildTransactionId(invoiceCode, SEEDED_DATE);

    assert.equal(quoteCode, "SBR040120261");
    assert.equal(invoiceCode, "104012026SBR");
    assert.match(txId, /^104012026SBR_040126_\d{6}$/, "Transaction ID must embed invoice code, date, and HHMMSS");
  });
});
