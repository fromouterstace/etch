export type ProcurementPlanStatus = "draft" | "approved";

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

export function buildProcurementPlanCode(id: number) {
  return `PROC-${String(id).padStart(5, "0")}`;
}
