export interface LifecycleStageDefinition {
  stage: number; // -2 (0.0.0), -1 (0.0.1), 0..20 (21-step 1-3-7 Double Play)
  phase: number; // 0 = Transit, 1 = Houston, 2 = TCF, 3 = Post-Sale
  phaseName: string;
  denPattern: string;
  warehouseEvent: string;
  salesQuoteStage: number | null;
  salesQuoteEvent: string | null;
}

export const LIFECYCLE_STAGES: LifecycleStageDefinition[] = [
  {
    stage: -2,
    phase: 0,
    phaseName: "Phase 0: Procurement & Transit",
    denPattern: "0.0.0",
    warehouseEvent: "Open; Ordered",
    salesQuoteStage: null,
    salesQuoteEvent: null,
  },
  {
    stage: -1,
    phase: 0,
    phaseName: "Phase 0: Procurement & Transit",
    denPattern: "0.0.1",
    warehouseEvent: "Approved Material Orders; Awaiting Export",
    salesQuoteStage: null,
    salesQuoteEvent: null,
  },
  {
    stage: 0,
    phase: 0,
    phaseName: "Phase 1: International & Domestic Transit",
    denPattern: "0.0.2",
    warehouseEvent: "En Route to Port of Unloading",
    salesQuoteStage: null,
    salesQuoteEvent: null,
  },
  {
    stage: 1,
    phase: 0,
    phaseName: "Phase 1: International & Domestic Transit",
    denPattern: "0.0.3",
    warehouseEvent: "At Port of Unloading",
    salesQuoteStage: null,
    salesQuoteEvent: null,
  },
  {
    stage: 2,
    phase: 0,
    phaseName: "Phase 1: International & Domestic Transit",
    denPattern: "0.0.4",
    warehouseEvent: "Customs Processing at the Port of Unloading",
    salesQuoteStage: null,
    salesQuoteEvent: null,
  },
  {
    stage: 3,
    phase: 0,
    phaseName: "Phase 1: International & Domestic Transit",
    denPattern: "0.0.5",
    warehouseEvent: "Released by Customs; Awaiting Domestic Delivery to HOU",
    salesQuoteStage: null,
    salesQuoteEvent: null,
  },
  {
    stage: 4,
    phase: 0,
    phaseName: "Phase 1: International & Domestic Transit",
    denPattern: "0.0.6",
    warehouseEvent: "En Route to HOU",
    salesQuoteStage: null,
    salesQuoteEvent: null,
  },
  {
    stage: 5,
    phase: 1,
    phaseName: "Phase 1: Houston Warehouse",
    denPattern: "1.0.0",
    warehouseEvent: "HOU-IN: Arrived; supplier invoice pending verification",
    salesQuoteStage: null,
    salesQuoteEvent: null,
  },
  {
    stage: 6,
    phase: 1,
    phaseName: "Phase 1: Houston Warehouse",
    denPattern: "1.0.1",
    warehouseEvent: "HOU-DELTA: Invoice verified; material orders received",
    salesQuoteStage: null,
    salesQuoteEvent: null,
  },
  {
    stage: 7,
    phase: 1,
    phaseName: "Phase 2: Houston Warehouse",
    denPattern: "1.0.2",
    warehouseEvent: "HOU-HOLD-IN: Material orders awaiting bundle/slab unpacking",
    salesQuoteStage: null,
    salesQuoteEvent: null,
  },
  {
    stage: 8,
    phase: 1,
    phaseName: "Phase 2: Houston Warehouse",
    denPattern: "1.0.3",
    warehouseEvent: "HOU-LOCATION: Stored in available Site 1 Dens (1.(1-N).(0-M))",
    salesQuoteStage: null,
    salesQuoteEvent: null,
  },
  {
    stage: 9,
    phase: 1,
    phaseName: "Phase 2: Houston Warehouse",
    denPattern: "1.0.4.<bundle_ID>",
    warehouseEvent: "HOU-HOLD-OUT: Staged for outbound dispatch",
    salesQuoteStage: null,
    salesQuoteEvent: null,
  },
  {
    stage: 10,
    phase: 1,
    phaseName: "Phase 2: Houston Warehouse",
    denPattern: "1.0.5.<bundle_ID>",
    warehouseEvent: "HOU-OUT: Loaded for outbound transfer",
    salesQuoteStage: null,
    salesQuoteEvent: null,
  },
  {
    stage: 11,
    phase: 1,
    phaseName: "Phase 2: Houston Warehouse",
    denPattern: "1.0.6.<bundle_ID>",
    warehouseEvent: "En Route to TCF",
    salesQuoteStage: null,
    salesQuoteEvent: null,
  },
  {
    stage: 12,
    phase: 2,
    phaseName: "Phase 2: TCF Facility",
    denPattern: "2.0.0",
    warehouseEvent: "TCF-IN: Bundle approved for TCF intake",
    salesQuoteStage: null,
    salesQuoteEvent: null,
  },
  {
    stage: 13,
    phase: 2,
    phaseName: "Phase 2: TCF Facility",
    denPattern: "2.0.1",
    warehouseEvent: "TCF-DELTA: Unpacked & assigned sales_quote_price",
    salesQuoteStage: null,
    salesQuoteEvent: null,
  },
  {
    stage: 14,
    phase: 2,
    phaseName: "Phase 3: TCF Showroom & Sales",
    denPattern: "2.0.2",
    warehouseEvent: "TCF-HOLD-IN: Priced & awaiting showroom Den or draft lock",
    salesQuoteStage: -1,
    salesQuoteEvent: "Open Sales Draft",
  },
  {
    stage: 15,
    phase: 2,
    phaseName: "Phase 3: TCF Showroom & Sales",
    denPattern: "2.0.3",
    warehouseEvent: "TCF-LOCATION: Available in Showroom Dens (2.(1-N).(0-M))",
    salesQuoteStage: 0,
    salesQuoteEvent: "Closed Sales Draft",
  },
  {
    stage: 16,
    phase: 2,
    phaseName: "Phase 3: TCF Showroom & Sales",
    denPattern: "2.0.4.<sales_quote_ID>",
    warehouseEvent: "TCF-HOLD-OUT: Held by active Sales Quote",
    salesQuoteStage: 1,
    salesQuoteEvent: "Sales Quote",
  },
  {
    stage: 17,
    phase: 2,
    phaseName: "Phase 3: TCF Showroom & Sales",
    denPattern: "2.0.5.<sales_invoice_ID>",
    warehouseEvent: "TCF-OUT: Finalized on Sales Invoice (Square)",
    salesQuoteStage: 2,
    salesQuoteEvent: "Sales Invoice",
  },
  {
    stage: 18,
    phase: 2,
    phaseName: "Phase 3: TCF Showroom & Sales",
    denPattern: "2.0.6",
    warehouseEvent: "Sales Invoices In Payment",
    salesQuoteStage: 3,
    salesQuoteEvent: "Sales Invoices In Payment",
  },
  {
    stage: 19,
    phase: 3,
    phaseName: "Phase 3: Post-Sale & Close",
    denPattern: "3.0.0",
    warehouseEvent: "SOLD: Paid in full (2-day return/refund window)",
    salesQuoteStage: 4,
    salesQuoteEvent: "Sales Invoice Paid In Full",
  },
  {
    stage: 20,
    phase: 3,
    phaseName: "Phase 3: Post-Sale & Close",
    denPattern: "3.0.1",
    warehouseEvent: "CLOSED: Final sale (Accounts Receivable / Finance)",
    salesQuoteStage: 5,
    salesQuoteEvent: "Sales Invoice Closed",
  },
];

export const STAGE_MAP = new Map<number, LifecycleStageDefinition>(
  LIFECYCLE_STAGES.map((s) => [s.stage, s]),
);

export const QUOTE_STAGE_LABELS: Record<number, string> = {
  [-1]: "Open Sales Draft",
  0: "Closed Sales Draft",
  1: "Sales Quote",
  2: "Sales Invoice",
  3: "Sales Invoice In Payment",
  4: "Sales Invoice Paid In Full",
  5: "Sales Invoice Closed",
};

export const WAREHOUSE_NAMES: Record<number, string> = {
  0: "En Route / International Transit",
  1: "Houston Warehouse (HOU)",
  2: "TCF Showroom & Facility",
  3: "Post-Sale / Client Delivered",
};

export function getStageDef(stage: number): LifecycleStageDefinition {
  return STAGE_MAP.get(stage) ?? LIFECYCLE_STAGES[0]!;
}

function normalizeCodeSegment(label: string, value: string): string {
  const normalized = value.trim().toUpperCase();
  if (!/^[A-Z0-9]{3}$/.test(normalized)) {
    throw new Error(`${label} must be exactly 3 uppercase alphanumeric characters.`);
  }
  return normalized;
}

export function buildMaterialCode(
  stoneClassId: string,
  stoneSpeciesId: string,
  stoneFinishId: string,
): string {
  return `${normalizeCodeSegment("stone_class_id", stoneClassId)}${normalizeCodeSegment("stone_species_id", stoneSpeciesId)}${normalizeCodeSegment("stone_finish_id", stoneFinishId)}`;
}

export function buildMaterialOrderCode(stoneSupplierId: string, materialCode: string): string {
  const supplier = normalizeCodeSegment("stone_supplier_id", stoneSupplierId);
  const material = materialCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{9}$/.test(material)) {
    throw new Error("material_code must be exactly 9 uppercase alphanumeric characters.");
  }
  return `${supplier}${material}`;
}

export function buildQbrIdentity(containerId: string, slabId: string): string {
  const normalizedContainerId = containerId.trim().toUpperCase();
  if (!/^[A-Z]{4}[0-9]{7}$/.test(normalizedContainerId)) {
    throw new Error("container_id must be 4 letters followed by 7 digits.");
  }
  return `${normalizedContainerId}_${slabId}`;
}

export function buildMaterialOrderId(
  orderOrdinal: number,
  bundleCount: number,
  materialOrderCode: string,
): string {
  if (!Number.isInteger(orderOrdinal) || orderOrdinal < 1) {
    throw new Error("N-one must be a positive integer.");
  }
  if (!Number.isInteger(bundleCount) || bundleCount < 1) {
    throw new Error("N-two must be a positive integer.");
  }
  const normalizedCode = materialOrderCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{12}$/.test(normalizedCode)) {
    throw new Error("material_order_code must be exactly 12 uppercase alphanumeric characters.");
  }
  return `${orderOrdinal}.${bundleCount}.${normalizedCode}`;
}

export function buildBundleId(materialOrderId: string, bundleSeq: number): string {
  if (!Number.isInteger(bundleSeq) || bundleSeq < 1) {
    throw new Error("N-three must be a positive integer.");
  }
  return `${materialOrderId}.${bundleSeq}`;
}

export function buildSlabId(bundleId: string, slabSeq: number): string {
  if (!Number.isInteger(slabSeq) || slabSeq < 1) {
    throw new Error("N-four must be a positive integer.");
  }
  return `${bundleId}.${slabSeq}`;
}

export function buildBundleQbr(
  containerNumber: string,
  materialOrderId: string,
  bundleSeq: number,
): { qbrBundleId: string; qbrLeftRef: string } {
  const qbrBundleId = buildBundleId(materialOrderId, bundleSeq);
  return {
    qbrBundleId,
    qbrLeftRef: `${containerNumber}_${qbrBundleId}`,
  };
}

export function buildSlabQbr(
  containerNumber: string,
  materialOrderId: string,
  bundleSeq: number,
  slabSeq: number,
): { qbrSlabId: string; qbrRightRef: string } {
  const bundleId = buildBundleId(materialOrderId, bundleSeq);
  const qbrSlabId = buildSlabId(bundleId, slabSeq);
  return {
    qbrSlabId,
    qbrRightRef: `${containerNumber}_${qbrSlabId}`,
  };
}

export function getVirtualDenLocations(zoneCount = 10): {
  holdOut: number;
  out: number;
  enRoute: number;
  quote: number;
  invoice: number;
  inPayment: number;
} {
  const base = Math.max(1, Math.floor(Number.isFinite(zoneCount) ? zoneCount : 10));
  return {
    holdOut: base + 1,
    out: base + 2,
    enRoute: base + 3,
    quote: base + 1,
    invoice: base + 2,
    inPayment: base + 3,
  };
}

type ResolveDenForStageOptions = {
  whLocationId?: number | null;
  whSlot?: number | null;
  bundleRef?: string | null;
  quoteCode?: string | null;
  invoiceCode?: string | null;
  zoneCount?: number | null;
};

type ResolvedStageDen = {
  whId: number;
  whLocationId: number | null;
  whSlot: number | null;
  denCode: string;
};

function resolveFacilityDen(whId: number, opts: ResolveDenForStageOptions): ResolvedStageDen {
  const loc = opts.whLocationId ?? 1;
  const slot = opts.whSlot ?? 0;
  return { whId, whLocationId: loc, whSlot: slot, denCode: `${whId}.${loc}.${slot}` };
}

function resolveBundleDen(
  whId: number,
  slot: number,
  bundleRef: string | null | undefined,
): ResolvedStageDen {
  return {
    whId,
    whLocationId: 0,
    whSlot: slot,
    denCode: `${whId}.0.${slot}.${bundleRef ?? "BND"}`,
  };
}

const stageDenResolvers: Partial<
  Record<number, (opts: ResolveDenForStageOptions) => ResolvedStageDen>
> = {
  8: (opts) => resolveFacilityDen(1, opts),
  9: (opts) => resolveBundleDen(1, 4, opts.bundleRef),
  10: (opts) => resolveBundleDen(1, 5, opts.bundleRef),
  11: (opts) => resolveBundleDen(1, 6, opts.bundleRef),
  15: (opts) => resolveFacilityDen(2, opts),
  16: (opts) => ({
    whId: 2,
    whLocationId: 0,
    whSlot: 4,
    denCode: `2.0.4.${opts.quoteCode ?? "QUOTE"}`,
  }),
  17: (opts) => ({
    whId: 2,
    whLocationId: 0,
    whSlot: 5,
    denCode: `2.0.5.${opts.invoiceCode ?? "INV"}`,
  }),
  18: () => ({ whId: 2, whLocationId: 0, whSlot: 6, denCode: "2.0.6" }),
};

export function resolveDenForStage(
  stage: number,
  opts?: ResolveDenForStageOptions,
): ResolvedStageDen {
  const def = getStageDef(stage);
  const resolveSpecialDen = stageDenResolvers[stage];
  if (resolveSpecialDen) return resolveSpecialDen(opts ?? {});
  return { whId: def.phase, whLocationId: null, whSlot: null, denCode: def.denPattern };
}

export function formatMmDdYy(date = new Date()): string {
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const yy = String(date.getFullYear()).slice(-2);
  return `${mm}${dd}${yy}`;
}

export function formatMmDdYyyy(date = new Date()): string {
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const yyyy = String(date.getFullYear());
  return `${mm}${dd}${yyyy}`;
}

export const SALES_QUOTE_TIME_ZONE = "America/Chicago";

export function formatMmDdYyyyInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return `${value("month")}${value("day")}${value("year")}`;
}

export function deriveThreeLetterInitials(initialsOrCode: string, fullName?: string | null): string {
  const cleanInitials = initialsOrCode.replace(/[^A-Za-z]/g, "").toUpperCase();
  if (cleanInitials.length >= 3) {
    return cleanInitials.slice(0, 3);
  }
  if (fullName) {
    const words = fullName
      .trim()
      .split(/\s+/)
      .map((w) => w.replace(/[^A-Za-z]/g, "").toUpperCase())
      .filter(Boolean);
    if (words.length >= 3) {
      return `${words[0]![0]}${words[1]![0]}${words[2]![0]}`;
    }
    if (words.length === 2) {
      const first = words[0]![0] ?? "X";
      const last = words[1]!.slice(0, 2).padEnd(2, "X");
      return `${first}${last}`;
    }
    if (words.length === 1 && words[0]!.length > 0) {
      return words[0]!.slice(0, 3).padEnd(3, "X");
    }
  }
  return cleanInitials.padEnd(3, "X").slice(0, 3);
}

export function buildQuoteCode(
  initials: string,
  dailySeq: number,
  date = new Date(),
  timeZone = SALES_QUOTE_TIME_ZONE,
): string {
  const abc = deriveThreeLetterInitials(initials);
  return `${abc}${formatMmDdYyyyInTimeZone(date, timeZone)}${dailySeq}`;
}

export function buildInvoiceCode(initials: string, dailySeq: number, date = new Date()): string {
  const abc = deriveThreeLetterInitials(initials);
  return `${dailySeq}${formatMmDdYyyy(date)}${abc}`;
}

export function buildTransactionId(invoiceCode: string, date = new Date()): string {
  const datestamp = formatMmDdYy(date);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${invoiceCode}_${datestamp}_${hh}${mm}${ss}`;
}

export function extractInitialsFromUserCode(userCode: string, fullName?: string | null): string {
  const parts = userCode.split("_");
  const raw = parts.length >= 2 && parts[1] ? parts[1] : userCode;
  return deriveThreeLetterInitials(raw, fullName);
}
