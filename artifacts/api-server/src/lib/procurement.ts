import { buildMaterialOrderId } from "./nqt-standards.js";

export type ProcurementPlanStatus = "draft" | "approved";
export { buildMaterialOrderId };

export function getProcurementStage(status: ProcurementPlanStatus) {
  return status === "draft"
    ? { denCode: "0.0.0" as const, movementStage: -2 as const }
    : { denCode: "0.0.1" as const, movementStage: -1 as const };
}

export function calculateProcurementLineTotal(input: {
  bundleCount: number;
  slabsPerBundle: number;
  sqFtPerSlab: number;
  pricePerSqFt: number;
}) {
  const total =
    input.bundleCount *
    input.slabsPerBundle *
    input.sqFtPerSlab *
    input.pricePerSqFt;
  return Math.round(total * 100) / 100;
}

/**
 * Canonical etch order ordinal: `<orderSeqInYear><YY>`
 * Example: 1st order of 2026 => 126, 2nd order of 2026 => 226.
 */
export function buildOrderOrdinal(seqInYear: number, date = new Date()): number {
  const seq = Math.max(1, Math.floor(seqInYear));
  const yy = String(date.getUTCFullYear()).slice(-2);
  return Number(`${seq}${yy}`);
}

export function nextOrderOrdinalForYear(
  existingRefs: Array<string | number | null | undefined>,
  date = new Date(),
): number {
  const yy = String(date.getUTCFullYear()).slice(-2);
  let maxSeq = 0;
  for (const ref of existingRefs) {
    if (ref == null) continue;
    const raw = String(ref).trim();
    const lead = raw.match(/^(\d+)(?:\.|$)/)?.[1];
    if (!lead || !lead.endsWith(yy) || lead.length <= yy.length) continue;
    const seq = Number(lead.slice(0, lead.length - yy.length));
    if (Number.isInteger(seq) && seq > maxSeq) {
      maxSeq = seq;
    }
  }
  return buildOrderOrdinal(maxSeq + 1, date);
}

export function buildProcurementPlanCode(input: {
  orderOrdinal: number;
  supplierCode: string;
  lines: Array<{ bundleCount: number }>;
}): string {
  const totalBundles = input.lines.reduce((sum, l) => sum + l.bundleCount, 0);
  return `${input.orderOrdinal}.${totalBundles}.${input.supplierCode.trim().toUpperCase()}`;
}
