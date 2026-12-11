import { asc, eq } from "drizzle-orm";
import { db, organizationFacilitiesTable, type OrganizationFacilityRow } from "@workspace/db";

export type FacilityUpdateInput = {
  whId: number;
  code: string;
  name: string;
  zoneCount: number;
  baysPerZone?: number;
  isShowroom?: boolean;
};

export function validateFacilityInput(input: FacilityUpdateInput): {
  ok: true;
  value: Required<FacilityUpdateInput>;
} | { ok: false; error: string } {
  if (input.whId !== 1 && input.whId !== 2) {
    return { ok: false, error: "Facility whId must be 1 (Warehouse) or 2 (Showroom)." };
  }
  const code = String(input.code ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9]{2,6}$/.test(code)) {
    return { ok: false, error: "Facility code must be 2 to 6 uppercase letters or digits." };
  }
  const name = String(input.name ?? "").trim();
  if (!name || name.length > 80) {
    return { ok: false, error: "Facility name must be 1 to 80 characters." };
  }
  const zoneCount = Number(input.zoneCount);
  if (!Number.isInteger(zoneCount) || zoneCount < 1 || zoneCount > 20) {
    return { ok: false, error: "Zone count must be an integer between 1 and 20." };
  }
  const baysPerZone = Number(input.baysPerZone ?? 10);
  if (!Number.isInteger(baysPerZone) || baysPerZone < 1 || baysPerZone > 10) {
    return { ok: false, error: "Bays per zone must be an integer between 1 and 10." };
  }
  return {
    ok: true,
    value: {
      whId: input.whId,
      code,
      name,
      zoneCount,
      baysPerZone,
      isShowroom: input.isShowroom ?? input.whId === 2,
    },
  };
}

export async function getOrCreateOrganizationFacilities(
  organizationId: number,
  orgName?: string,
): Promise<OrganizationFacilityRow[]> {
  const existing = await db
    .select()
    .from(organizationFacilitiesTable)
    .where(eq(organizationFacilitiesTable.organizationId, organizationId))
    .orderBy(asc(organizationFacilitiesTable.whId));

  if (existing.length >= 2) return existing;

  const isTcf = organizationId === 1;
  const defaults = [
    {
      organizationId,
      whId: 1,
      code: isTcf ? "HOU" : "WH1",
      name: isTcf ? "Houston Port Warehouse" : `${orgName?.trim() || "Primary"} Warehouse`,
      zoneCount: 10,
      baysPerZone: 10,
      isShowroom: false,
    },
    {
      organizationId,
      whId: 2,
      code: isTcf ? "TCF" : "SHW",
      name: isTcf ? "TCF Dallas Showroom" : `${orgName?.trim() || "Main"} Showroom`,
      zoneCount: 10,
      baysPerZone: 10,
      isShowroom: true,
    },
  ];

  const existingWhIds = new Set(existing.map((f) => f.whId));
  for (const row of defaults) {
    if (!existingWhIds.has(row.whId)) {
      await db.insert(organizationFacilitiesTable).values(row).onConflictDoNothing();
    }
  }

  return db
    .select()
    .from(organizationFacilitiesTable)
    .where(eq(organizationFacilitiesTable.organizationId, organizationId))
    .orderBy(asc(organizationFacilitiesTable.whId));
}

export async function getFacilityZoneCounts(
  organizationId: number,
  orgName?: string,
): Promise<{ wh1ZoneCount: number; wh2ZoneCount: number }> {
  const facilities = await getOrCreateOrganizationFacilities(organizationId, orgName);
  const wh1 = facilities.find((f) => f.whId === 1);
  const wh2 = facilities.find((f) => f.whId === 2);
  return {
    wh1ZoneCount: wh1?.zoneCount ?? 10,
    wh2ZoneCount: wh2?.zoneCount ?? 10,
  };
}
