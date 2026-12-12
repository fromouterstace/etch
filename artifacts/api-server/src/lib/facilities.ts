import { and, asc, eq } from "drizzle-orm";
import { db, organizationFacilitiesTable, type OrganizationFacilityRow } from "@workspace/db";

export type FacilityUpdateInput = {
  id?: number;
  whId: number;
  siteKey?: string;
  code: string;
  name: string;
  zoneCount: number;
  baysPerZone?: number;
  isShowroom?: boolean;
};

export function computeSiteKeysForGroup(whId: 1 | 2, count: number): string[] {
  const safeCount = Math.max(0, Math.min(26, Math.floor(count)));
  if (safeCount === 0) return [];
  if (safeCount === 1) return [String(whId)];
  return Array.from({ length: safeCount }, (_, idx) => `${whId}${String.fromCharCode(65 + idx)}`);
}

function parseFacilityWhId(value: number): 1 | 2 | null {
  return value === 1 || value === 2 ? value : null;
}

function normalizeFacilityCode(value: string): string | null {
  const code = String(value ?? "").trim().toUpperCase();
  return /^[A-Z0-9]{2,6}$/.test(code) ? code : null;
}

function normalizeFacilityName(value: string): string | null {
  const name = String(value ?? "").trim();
  return name.length > 0 && name.length <= 80 ? name : null;
}

function parseIntegerRange(
  value: number | undefined,
  min: number,
  max: number,
  fallback?: number,
): number | null {
  const parsed = Number(value ?? fallback);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

export function validateFacilityInput(input: FacilityUpdateInput): {
  ok: true;
  value: {
    id?: number;
    whId: 1 | 2;
    siteKey: string;
    code: string;
    name: string;
    zoneCount: number;
    baysPerZone: number;
    isShowroom: boolean;
  };
} | { ok: false; error: string } {
  const whId = parseFacilityWhId(input.whId);
  if (whId === null) {
    return { ok: false, error: "Facility whId must be 1 (Warehouse) or 2 (Retail Storefront)." };
  }
  const code = normalizeFacilityCode(input.code);
  if (code === null) {
    return { ok: false, error: "Facility code must be 2 to 6 uppercase letters or digits." };
  }
  const name = normalizeFacilityName(input.name);
  if (name === null) {
    return { ok: false, error: "Facility name must be 1 to 80 characters." };
  }
  const zoneCount = parseIntegerRange(input.zoneCount, 1, 20);
  if (zoneCount === null) {
    return { ok: false, error: "Zone count must be an integer between 1 and 20." };
  }
  const baysPerZone = parseIntegerRange(input.baysPerZone, 1, 10, 10);
  if (baysPerZone === null) {
    return { ok: false, error: "Bays per zone must be an integer between 1 and 10." };
  }
  return {
    ok: true,
    value: {
      ...(input.id != null ? { id: input.id } : {}),
      whId,
      siteKey: input.siteKey?.trim().toUpperCase() || String(input.whId),
      code,
      name,
      zoneCount,
      baysPerZone,
      isShowroom: input.whId === 2,
    },
  };
}

export async function rekeyOrganizationFacilities(organizationId: number): Promise<OrganizationFacilityRow[]> {
  const rows = await db
    .select()
    .from(organizationFacilitiesTable)
    .where(eq(organizationFacilitiesTable.organizationId, organizationId))
    .orderBy(
      asc(organizationFacilitiesTable.whId),
      asc(organizationFacilitiesTable.sortOrder),
      asc(organizationFacilitiesTable.id),
    );

  const updates: Array<{ id: number; siteKey: string; sortOrder: number }> = [];
  for (const whId of [1, 2] as const) {
    const group = rows.filter((r) => r.whId === whId);
    const keys = computeSiteKeysForGroup(whId, group.length);
    group.forEach((row, idx) => {
      const targetKey = keys[idx]!;
      if (row.siteKey !== targetKey || row.sortOrder !== idx) {
        updates.push({ id: row.id, siteKey: targetKey, sortOrder: idx });
      }
    });
  }

  if (updates.length > 0) {
    await db.transaction(async (tx) => {
      // Phase 1: assign temporary unique keys so swapping e.g. "1" -> "1A" never collides
      for (const u of updates) {
        await tx
          .update(organizationFacilitiesTable)
          .set({ siteKey: `TMP_${u.id}` })
          .where(
            and(
              eq(organizationFacilitiesTable.organizationId, organizationId),
              eq(organizationFacilitiesTable.id, u.id),
            ),
          );
      }
      // Phase 2: write final canonical site_keys ("1"/"1A"/"1B"... and "2"/"2A"/"2B"...)
      for (const u of updates) {
        await tx
          .update(organizationFacilitiesTable)
          .set({ siteKey: u.siteKey, sortOrder: u.sortOrder, updatedAt: new Date() })
          .where(
            and(
              eq(organizationFacilitiesTable.organizationId, organizationId),
              eq(organizationFacilitiesTable.id, u.id),
            ),
          );
      }
    });
  }

  return db
    .select()
    .from(organizationFacilitiesTable)
    .where(eq(organizationFacilitiesTable.organizationId, organizationId))
    .orderBy(
      asc(organizationFacilitiesTable.whId),
      asc(organizationFacilitiesTable.sortOrder),
      asc(organizationFacilitiesTable.id),
    );
}

function buildDefaultOrganizationFacilities(
  organizationId: number,
  orgName: string | undefined,
) {
  const isTcf = organizationId === 1;
  return [
    {
      organizationId,
      whId: 1,
      siteKey: "1",
      sortOrder: 0,
      code: isTcf ? "HOU" : "WH1",
      name: isTcf ? "Houston Port Warehouse" : `${orgName?.trim() || "Primary"} Warehouse`,
      zoneCount: 10,
      baysPerZone: 10,
      isShowroom: false,
    },
    {
      organizationId,
      whId: 2,
      siteKey: "2",
      sortOrder: 0,
      code: isTcf ? "TCF" : "SHW",
      name: isTcf ? "TCF Dallas Showroom" : `${orgName?.trim() || "Main"} Retail Storefront`,
      zoneCount: 10,
      baysPerZone: 10,
      isShowroom: true,
    },
  ];
}

async function insertMissingOrganizationFacilities(
  rows: ReturnType<typeof buildDefaultOrganizationFacilities>,
  hasWh1: boolean,
  hasWh2: boolean,
): Promise<void> {
  for (const row of rows) {
    const missing = row.whId === 1 ? !hasWh1 : !hasWh2;
    if (missing) {
      await db.insert(organizationFacilitiesTable).values(row).onConflictDoNothing();
    }
  }
}

export async function getOrCreateOrganizationFacilities(
  organizationId: number,
  orgName?: string,
): Promise<OrganizationFacilityRow[]> {
  const existing = await db
    .select()
    .from(organizationFacilitiesTable)
    .where(eq(organizationFacilitiesTable.organizationId, organizationId))
    .orderBy(
      asc(organizationFacilitiesTable.whId),
      asc(organizationFacilitiesTable.sortOrder),
      asc(organizationFacilitiesTable.id),
    );

  const hasWh1 = existing.some((f) => f.whId === 1);
  const hasWh2 = existing.some((f) => f.whId === 2);
  if (hasWh1 && hasWh2) return existing;

  const defaults = buildDefaultOrganizationFacilities(organizationId, orgName);
  await insertMissingOrganizationFacilities(defaults, hasWh1, hasWh2);
  return rekeyOrganizationFacilities(organizationId);
}

export async function addOrganizationFacility(
  organizationId: number,
  input: {
    whId: 1 | 2;
    code?: string;
    name?: string;
    zoneCount?: number;
    baysPerZone?: number;
  },
  orgName?: string,
): Promise<{ ok: true; facilities: OrganizationFacilityRow[] } | { ok: false; status: number; error: string }> {
  const existing = await getOrCreateOrganizationFacilities(organizationId, orgName);
  const group = existing.filter((f) => f.whId === input.whId);
  if (group.length >= 26) {
    return {
      ok: false,
      status: 400,
      error: `Maximum of 26 ${input.whId === 1 ? "warehouses" : "retail storefronts"} reached.`,
    };
  }

  const nextLetter = String.fromCharCode(65 + group.length); // B, C, D...
  const nextSiteKey = `${input.whId}${nextLetter}`;
  const defaultCode = input.whId === 1 ? `WH${nextLetter}` : `ST${nextLetter}`;
  const defaultName =
    input.whId === 1
      ? `Warehouse ${nextSiteKey}`
      : `Retail Storefront ${nextSiteKey}`;

  const validated = validateFacilityInput({
    whId: input.whId,
    siteKey: nextSiteKey,
    code: input.code?.trim() || defaultCode,
    name: input.name?.trim() || defaultName,
    zoneCount: input.zoneCount ?? 10,
    baysPerZone: input.baysPerZone ?? 10,
    isShowroom: input.whId === 2,
  });
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }

  await db.insert(organizationFacilitiesTable).values({
    organizationId,
    whId: validated.value.whId,
    siteKey: nextSiteKey,
    sortOrder: group.length,
    code: validated.value.code,
    name: validated.value.name,
    zoneCount: validated.value.zoneCount,
    baysPerZone: validated.value.baysPerZone,
    isShowroom: validated.value.whId === 2,
  });

  const facilities = await rekeyOrganizationFacilities(organizationId);
  return { ok: true, facilities };
}

export async function deleteOrganizationFacility(
  organizationId: number,
  facilityId: number,
): Promise<{ ok: true; facilities: OrganizationFacilityRow[] } | { ok: false; status: number; error: string }> {
  const existing = await db
    .select()
    .from(organizationFacilitiesTable)
    .where(eq(organizationFacilitiesTable.organizationId, organizationId));

  const target = existing.find((f) => f.id === facilityId);
  if (!target) {
    return { ok: false, status: 404, error: "Facility not found." };
  }
  const sameType = existing.filter((f) => f.whId === target.whId);
  if (sameType.length <= 1) {
    return {
      ok: false,
      status: 409,
      error: `At least one ${target.whId === 1 ? "warehouse" : "retail storefront"} is required.`,
    };
  }

  await db
    .delete(organizationFacilitiesTable)
    .where(
      and(
        eq(organizationFacilitiesTable.organizationId, organizationId),
        eq(organizationFacilitiesTable.id, facilityId),
      ),
    );

  const facilities = await rekeyOrganizationFacilities(organizationId);
  return { ok: true, facilities };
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
