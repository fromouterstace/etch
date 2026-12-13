export const SHIPMENT_DOC_TYPE_VALUES = [
  "inspection_report",
  "proforma_invoice",
  "bill_of_lading",
  "certificate_of_origin",
  "fumigation_certificate",
  "cbp_form_7501",
  "freight_forwarder_invoice",
  "pre_packing_list",
] as const;

export type ShipmentDocType = (typeof SHIPMENT_DOC_TYPE_VALUES)[number];

export interface ShipmentDocDefinition {
  docType: ShipmentDocType;
  label: string;
  shortLabel: string;
  denStage: string;
  movementStage: number;
  phaseLabel: string;
  description: string;
  supportsCostExtraction: boolean;
}

export const SHIPMENT_DOC_DEFINITIONS: readonly ShipmentDocDefinition[] = [
  {
    docType: "inspection_report",
    label: "Pre-Shipment Inspection Report",
    shortLabel: "Inspection",
    denStage: "0.0.0",
    movementStage: -2,
    phaseLabel: "0.0.0 · Open; Ordered",
    description: "Third-party quarry/bundle inspection (blocks, bundles, slab ranges, grades).",
    supportsCostExtraction: false,
  },
  {
    docType: "proforma_invoice",
    label: "Supplier Proforma Invoice",
    shortLabel: "Proforma Inv",
    denStage: "0.0.1",
    movementStage: -1,
    phaseLabel: "0.0.1 · Approved; Awaiting Export",
    description: "Binding supplier quote locking FOB pricing, payment terms, and container weight limits.",
    supportsCostExtraction: true,
  },
  {
    docType: "bill_of_lading",
    label: "Ocean Bill of Lading (B/L)",
    shortLabel: "Bill of Lading",
    denStage: "0.0.2",
    movementStage: 0,
    phaseLabel: "0.0.2 · En Route to Port",
    description: "Proof of sailing with vessel, container #, seal #, weights, CBM, and payment-clock start date.",
    supportsCostExtraction: false,
  },
  {
    docType: "certificate_of_origin",
    label: "Exporter Declaration / Certificate of Origin",
    shortLabel: "Origin Decl",
    denStage: "0.0.2",
    movementStage: 0,
    phaseLabel: "0.0.2 · En Route to Port",
    description: "Legal declaration of country of origin and crate/material breakdown for customs.",
    supportsCostExtraction: false,
  },
  {
    docType: "fumigation_certificate",
    label: "Heat Treatment / Fumigation Certificate",
    shortLabel: "Fumigation",
    denStage: "0.0.2",
    movementStage: 0,
    phaseLabel: "0.0.2 · En Route to Port",
    description: "ISPM-15 wood-packaging treatment certificate required for USDA/CBP release.",
    supportsCostExtraction: false,
  },
  {
    docType: "cbp_form_7501",
    label: "U.S. CBP Form 7501 Entry Summary",
    shortLabel: "CBP 7501",
    denStage: "0.0.4",
    movementStage: 2,
    phaseLabel: "0.0.4 · Customs Processing",
    description: "Official customs entry summary detailing HTSUS tariffs, total duty, HMF, and MPF.",
    supportsCostExtraction: true,
  },
  {
    docType: "freight_forwarder_invoice",
    label: "Freight Forwarder / Broker Invoice",
    shortLabel: "Forwarder Inv",
    denStage: "1.0.0",
    movementStage: 5,
    phaseLabel: "1.0.0 · Site 1 Arrival & Landed Cost",
    description: "Itemized ocean freight, ISF, customs entry, wharfage, drayage, and CBP duty pass-through.",
    supportsCostExtraction: true,
  },
  {
    docType: "pre_packing_list",
    label: "Supplier Pre-Packing List",
    shortLabel: "Pre-Packing List",
    denStage: "1.0.1",
    movementStage: 6,
    phaseLabel: "1.0.1 · Preliminary Slab Packing List",
    description: "Preliminary supplier packing list (Pré Packing) issued prior to final container loading.",
    supportsCostExtraction: false,
  },
] as const;

export const SHIPMENT_DOC_DEF_MAP = new Map<ShipmentDocType, ShipmentDocDefinition>(
  SHIPMENT_DOC_DEFINITIONS.map((d) => [d.docType, d]),
);

export function isShipmentDocType(value: string): value is ShipmentDocType {
  return SHIPMENT_DOC_DEF_MAP.has(value as ShipmentDocType);
}

export function getDefaultDenStageForDocType(docType: ShipmentDocType): string {
  return SHIPMENT_DOC_DEF_MAP.get(docType)?.denStage ?? "0.0.2";
}

export interface LandedCostDocInput {
  docType: string;
  customsDutyUsd: number | null | undefined;
  freightLogisticsUsd: number | null | undefined;
  dutyPassThroughUsd: number | null | undefined;
  totalAmountUsd: number | null | undefined;
}

export interface LandedCostReconciliation {
  fobTotalUsd: number;
  customsDutyUsd: number;
  freightLogisticsUsd: number;
  totalAdditionalLandedUsd: number;
  totalLandedUsd: number;
  totalSqFt: number;
  addedCostPerSqft: number;
  landedCostPerSqft: number;
  dutyDeduplicated: boolean;
  dutyVarianceUsd: number;
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function num(v: number | null | undefined): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * Reconciles CBP Form 7501 customs duties with Freight Forwarder invoices
 * without double-counting CBP duty pass-through charges.
 */
export function reconcileLandedCost(
  docs: readonly LandedCostDocInput[],
  fobTotalUsd: number,
  totalSqFt: number,
): LandedCostReconciliation {
  let form7501Duty = 0;
  let forwarderLogistics = 0;
  let forwarderPassThrough = 0;

  for (const doc of docs) {
    if (doc.docType === "cbp_form_7501") {
      form7501Duty += num(doc.customsDutyUsd) || num(doc.totalAmountUsd);
    } else if (doc.docType === "freight_forwarder_invoice") {
      const passThrough = num(doc.dutyPassThroughUsd);
      const explicitLogistics = num(doc.freightLogisticsUsd);
      const total = num(doc.totalAmountUsd);
      forwarderPassThrough += passThrough;
      if (explicitLogistics > 0) {
        forwarderLogistics += explicitLogistics;
      } else if (total > 0) {
        forwarderLogistics += Math.max(0, total - passThrough);
      }
    }
  }

  const hasForm7501 = form7501Duty > 0;
  const dutyDeduplicated = hasForm7501 && forwarderPassThrough > 0;
  const customsDutyUsd = round2(hasForm7501 ? form7501Duty : forwarderPassThrough);
  const freightLogisticsUsd = round2(forwarderLogistics);
  const dutyVarianceUsd = dutyDeduplicated ? round2(forwarderPassThrough - form7501Duty) : 0;

  const cleanFob = round2(Math.max(0, fobTotalUsd));
  const totalAdditionalLandedUsd = round2(customsDutyUsd + freightLogisticsUsd);
  const totalLandedUsd = round2(cleanFob + totalAdditionalLandedUsd);
  const safeSqFt = Math.max(0, totalSqFt);
  const addedCostPerSqft = safeSqFt > 0 ? round2(totalAdditionalLandedUsd / safeSqFt) : 0;
  const landedCostPerSqft = safeSqFt > 0 ? round2(totalLandedUsd / safeSqFt) : 0;

  return {
    fobTotalUsd: cleanFob,
    customsDutyUsd,
    freightLogisticsUsd,
    totalAdditionalLandedUsd,
    totalLandedUsd,
    totalSqFt: round2(safeSqFt),
    addedCostPerSqft,
    landedCostPerSqft,
    dutyDeduplicated,
    dutyVarianceUsd,
  };
}
