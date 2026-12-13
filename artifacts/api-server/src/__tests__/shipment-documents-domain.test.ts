import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  getDefaultDenStageForDocType,
  reconcileLandedCost,
  SHIPMENT_DOC_DEFINITIONS,
} from "../lib/shipment-documents-domain";

describe("shipment-documents-domain", () => {
  it("maps all 8 canonical import document types to their exact Den stages", () => {
    assert.equal(SHIPMENT_DOC_DEFINITIONS.length, 8);
    assert.equal(getDefaultDenStageForDocType("inspection_report"), "0.0.0");
    assert.equal(getDefaultDenStageForDocType("proforma_invoice"), "0.0.1");
    assert.equal(getDefaultDenStageForDocType("bill_of_lading"), "0.0.2");
    assert.equal(getDefaultDenStageForDocType("certificate_of_origin"), "0.0.2");
    assert.equal(getDefaultDenStageForDocType("fumigation_certificate"), "0.0.2");
    assert.equal(getDefaultDenStageForDocType("cbp_form_7501"), "0.0.4");
    assert.equal(getDefaultDenStageForDocType("freight_forwarder_invoice"), "1.0.0");
    assert.equal(getDefaultDenStageForDocType("pre_packing_list"), "1.0.1");
  });

  it("deduplicates CBP Form 7501 duty against forwarder invoice pass-through on TH-0236/25", () => {
    const result = reconcileLandedCost(
      [
        {
          docType: "cbp_form_7501",
          customsDutyUsd: 8646.12,
          freightLogisticsUsd: null,
          dutyPassThroughUsd: null,
          totalAmountUsd: 8646.12,
        },
        {
          docType: "freight_forwarder_invoice",
          customsDutyUsd: null,
          freightLogisticsUsd: 5155.0,
          dutyPassThroughUsd: 8646.12,
          totalAmountUsd: 13801.12,
        },
      ],
      52386.0,
      2997.0,
    );

    assert.equal(result.dutyDeduplicated, true);
    assert.equal(result.dutyVarianceUsd, 0);
    assert.equal(result.customsDutyUsd, 8646.12);
    assert.equal(result.freightLogisticsUsd, 5155.0);
    assert.equal(result.totalAdditionalLandedUsd, 13801.12);
    assert.equal(result.totalLandedUsd, 66187.12);
    assert.equal(result.addedCostPerSqft, 4.6);
  });

  it("counts forwarder duty pass-through when CBP Form 7501 is not uploaded yet", () => {
    const result = reconcileLandedCost(
      [
        {
          docType: "freight_forwarder_invoice",
          customsDutyUsd: null,
          freightLogisticsUsd: null,
          dutyPassThroughUsd: 8646.12,
          totalAmountUsd: 13801.12,
        },
      ],
      52386.0,
      2997.0,
    );

    assert.equal(result.dutyDeduplicated, false);
    assert.equal(result.customsDutyUsd, 8646.12);
    assert.equal(result.freightLogisticsUsd, 5155.0);
    assert.equal(result.totalAdditionalLandedUsd, 13801.12);
  });
});
