import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LIFECYCLE_STAGES,
  buildBundleQbr,
  buildSlabQbr,
  resolveDenForStage,
} from "../lib/nqt-standards.js";

describe("etch Standards — Full Stage Boundary & Parity Canon", () => {
  it("preserves whId === leading Den prefix across every lifecycle stage (-2..20)", () => {
    for (const def of LIFECYCLE_STAGES) {
      const resolved = resolveDenForStage(def.stage, {
        whLocationId: 1,
        whSlot: 0,
        bundleRef: "126.3.THRQTETAJPOL.1",
        quoteCode: "SBR121120261",
        invoiceCode: "112112026SBR",
      });

      assert.equal(
        Number(resolved.denCode.split(".")[0]),
        resolved.whId,
        `Stage ${def.stage} (${def.warehouseEvent}) broke whId/denCode parity: whId=${resolved.whId}, den=${resolved.denCode}`,
      );
    }
  });

  it("produces deterministic first and last bundle/slab QBR IDs at boundaries", () => {
    const first = buildSlabQbr("FCIU6384095", "126.1.THRQTETAJPOL", 1, 1);
    const last = buildSlabQbr("FCIU6384095", "126.12.THRQTETAJPOL", 12, 24);
    const bundle = buildBundleQbr("FCIU6384095", "126.12.THRQTETAJPOL", 12);

    assert.equal(first.qbrSlabId, "126.1.THRQTETAJPOL.1.1");
    assert.equal(last.qbrSlabId, "126.12.THRQTETAJPOL.12.24");
    assert.equal(last.qbrSlabId.startsWith(`${bundle.qbrBundleId}.`), true);
  });
});
