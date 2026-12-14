import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  birthstonesTable,
  materialCodesTable,
  materialOrderCodesTable,
  materialOrdersTable,
  slabsTable,
  stoneClassesTable,
  stoneFinishesTable,
  stoneSpeciesTable,
  stonesTable,
  stoneSuppliersTable,
} from "@workspace/db";
import { buildMaterialCode, buildMaterialOrderCode } from "./nqt-standards";

type DatabaseTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type DatabaseExecutor = typeof db | DatabaseTransaction;

export type MaterialCatalogEntry = {
  id: number;
  organizationId: number;
  stoneSupplierId: string;
  supplierName: string;
  stoneClassId: string;
  stoneClassName: string;
  stoneSpeciesId: string;
  stoneSpeciesName: string;
  stoneFinishId: string;
  stoneFinishName: string;
  materialCode: string;
  materialOrderCode: string;
  materialName: string;
  materialDescription: string;
  defaultPricePerSqFt: number | null;
};

export type EnsureMaterialCatalogInput = {
  organizationId: number;
  stoneSupplierId: string;
  supplierName: string;
  supplierDescription?: string;
  stoneClassId: string;
  stoneClassName: string;
  stoneSpeciesId: string;
  stoneSpeciesName: string;
  stoneFinishId: string;
  stoneFinishName: string;
  materialName?: string;
  materialDescription?: string;
  defaultPricePerSqFt?: number | null;
};

const materialCatalogSelection = {
  id: materialOrderCodesTable.id,
  organizationId: materialOrderCodesTable.organizationId,
  stoneSupplierId: materialOrderCodesTable.stoneSupplierId,
  supplierName: stoneSuppliersTable.name,
  stoneClassId: materialCodesTable.stoneClassId,
  stoneClassName: stoneClassesTable.name,
  stoneSpeciesId: materialCodesTable.stoneSpeciesId,
  stoneSpeciesName: stoneSpeciesTable.name,
  stoneFinishId: materialCodesTable.stoneFinishId,
  stoneFinishName: stoneFinishesTable.name,
  materialCode: materialOrderCodesTable.materialCode,
  materialOrderCode: materialOrderCodesTable.materialOrderCode,
  materialName: materialCodesTable.name,
  materialDescription: materialCodesTable.description,
  defaultPricePerSqFt: materialOrderCodesTable.defaultPricePerSqFt,
};

export async function listMaterialCatalog(
  organizationId: number,
  executor: DatabaseExecutor = db,
  materialOrderCodes?: string[],
): Promise<MaterialCatalogEntry[]> {
  const normalizedCodes = materialOrderCodes
    ? [...new Set(materialOrderCodes.map((code) => code.trim().toUpperCase()).filter(Boolean))]
    : null;
  if (normalizedCodes && normalizedCodes.length === 0) {
    return [];
  }

  return executor
    .select(materialCatalogSelection)
    .from(materialOrderCodesTable)
    .innerJoin(
      stoneSuppliersTable,
      and(
        eq(stoneSuppliersTable.organizationId, materialOrderCodesTable.organizationId),
        eq(stoneSuppliersTable.stoneSupplierId, materialOrderCodesTable.stoneSupplierId),
      ),
    )
    .innerJoin(
      materialCodesTable,
      eq(materialCodesTable.materialCode, materialOrderCodesTable.materialCode),
    )
    .innerJoin(
      stoneClassesTable,
      eq(stoneClassesTable.stoneClassId, materialCodesTable.stoneClassId),
    )
    .innerJoin(
      stoneSpeciesTable,
      eq(stoneSpeciesTable.stoneSpeciesId, materialCodesTable.stoneSpeciesId),
    )
    .innerJoin(
      stoneFinishesTable,
      eq(stoneFinishesTable.stoneFinishId, materialCodesTable.stoneFinishId),
    )
    .where(
      normalizedCodes
        ? and(
            eq(materialOrderCodesTable.organizationId, organizationId),
            inArray(materialOrderCodesTable.materialOrderCode, normalizedCodes),
          )
        : eq(materialOrderCodesTable.organizationId, organizationId),
    )
    .orderBy(materialOrderCodesTable.materialOrderCode);
}

export async function getMaterialCatalogEntry(
  organizationId: number,
  materialOrderCode: string,
  executor: DatabaseExecutor = db,
): Promise<MaterialCatalogEntry | undefined> {
  const normalized = materialOrderCode.trim().toUpperCase();
  if (!normalized) return undefined;
  const [entry] = await listMaterialCatalog(organizationId, executor, [normalized]);
  return entry;
}

export async function listMaterialCatalogByOrderRowIds(
  organizationId: number,
  materialOrderRowIds: number[],
  executor: DatabaseExecutor = db,
): Promise<Map<number, MaterialCatalogEntry>> {
  const ids = [...new Set(materialOrderRowIds)];
  if (ids.length === 0) return new Map();
  const rows = await executor
    .select({
      orderRowId: materialOrdersTable.id,
      ...materialCatalogSelection,
    })
    .from(materialOrdersTable)
    .innerJoin(
      materialOrderCodesTable,
      and(
        eq(materialOrderCodesTable.organizationId, materialOrdersTable.organizationId),
        eq(materialOrderCodesTable.materialOrderCode, materialOrdersTable.materialOrderCode),
      ),
    )
    .innerJoin(
      stoneSuppliersTable,
      and(
        eq(stoneSuppliersTable.organizationId, materialOrderCodesTable.organizationId),
        eq(stoneSuppliersTable.stoneSupplierId, materialOrderCodesTable.stoneSupplierId),
      ),
    )
    .innerJoin(
      materialCodesTable,
      eq(materialCodesTable.materialCode, materialOrderCodesTable.materialCode),
    )
    .innerJoin(
      stoneClassesTable,
      eq(stoneClassesTable.stoneClassId, materialCodesTable.stoneClassId),
    )
    .innerJoin(
      stoneSpeciesTable,
      eq(stoneSpeciesTable.stoneSpeciesId, materialCodesTable.stoneSpeciesId),
    )
    .innerJoin(
      stoneFinishesTable,
      eq(stoneFinishesTable.stoneFinishId, materialCodesTable.stoneFinishId),
    )
    .where(
      and(
        eq(materialOrdersTable.organizationId, organizationId),
        inArray(materialOrdersTable.id, ids),
      ),
    );
  return new Map(rows.map(({ orderRowId, ...entry }) => [orderRowId, entry]));
}

export async function loadSlabMaterialDetails(
  organizationId: number,
  slabs: Array<Pick<typeof slabsTable.$inferSelect, "id" | "materialOrderRowId" | "birthstoneId">>,
): Promise<Map<number, MaterialCatalogEntry | typeof birthstonesTable.$inferSelect>> {
  const canonicalRowIds = slabs.flatMap((slab) =>
    slab.materialOrderRowId == null ? [] : [slab.materialOrderRowId]);
  const legacyStoneIds = [...new Set(
    slabs.filter((slab) => slab.materialOrderRowId == null).map((slab) => slab.birthstoneId),
  )];
  const [canonicalEntries, legacyStones] = await Promise.all([
    listMaterialCatalogByOrderRowIds(organizationId, canonicalRowIds),
    legacyStoneIds.length === 0
      ? Promise.resolve([])
      : db
          .select()
          .from(birthstonesTable)
          .where(and(
            eq(birthstonesTable.organizationId, organizationId),
            inArray(birthstonesTable.id, legacyStoneIds),
          )),
  ]);
  const legacyById = new Map(legacyStones.map((stone) => [stone.id, stone]));
  const detailsBySlabId = new Map<
    number,
    MaterialCatalogEntry | typeof birthstonesTable.$inferSelect
  >();
  for (const slab of slabs) {
    if (slab.materialOrderRowId != null) {
      const material = canonicalEntries.get(slab.materialOrderRowId);
      if (!material) {
        throw new Error(`Missing normalized catalog entry for material order row ${slab.materialOrderRowId}.`);
      }
      detailsBySlabId.set(slab.id, material);
      continue;
    }
    const legacyStone = legacyById.get(slab.birthstoneId);
    if (legacyStone) detailsBySlabId.set(slab.id, legacyStone);
  }
  return detailsBySlabId;
}

export async function ensureMaterialCatalogEntry(
  tx: DatabaseTransaction,
  input: EnsureMaterialCatalogInput,
): Promise<MaterialCatalogEntry> {
  const stoneSupplierId = input.stoneSupplierId.trim().toUpperCase();
  const stoneClassId = input.stoneClassId.trim().toUpperCase();
  const stoneSpeciesId = input.stoneSpeciesId.trim().toUpperCase();
  const stoneFinishId = input.stoneFinishId.trim().toUpperCase();
  const materialCode = buildMaterialCode(stoneClassId, stoneSpeciesId, stoneFinishId);
  const materialOrderCode = buildMaterialOrderCode(stoneSupplierId, materialCode);

  await tx
    .insert(stoneSuppliersTable)
    .values({
      organizationId: input.organizationId,
      stoneSupplierId,
      name: input.supplierName.trim(),
      description: input.supplierDescription?.trim() ?? "",
    })
    .onConflictDoNothing();

  await tx
    .insert(stoneClassesTable)
    .values({
      stoneClassId,
      name: input.stoneClassName.trim(),
    })
    .onConflictDoNothing();

  await tx
    .insert(stoneSpeciesTable)
    .values({
      stoneSpeciesId,
      stoneClassId,
      name: input.stoneSpeciesName.trim(),
    })
    .onConflictDoNothing();

  await tx
    .insert(stonesTable)
    .values({
      stoneId: `${stoneClassId}${stoneSpeciesId}`,
      stoneClassId,
      stoneSpeciesId,
      name: input.stoneSpeciesName.trim(),
    })
    .onConflictDoNothing();

  await tx
    .insert(stoneFinishesTable)
    .values({
      stoneFinishId,
      name: input.stoneFinishName.trim(),
    })
    .onConflictDoNothing();

  await tx
    .insert(materialCodesTable)
    .values({
      materialCode,
      stoneClassId,
      stoneSpeciesId,
      stoneFinishId,
      name: input.materialName?.trim() || `${input.stoneSpeciesName.trim()} ${input.stoneFinishName.trim()}`,
      description: input.materialDescription?.trim() ?? "",
    })
    .onConflictDoNothing();

  await tx
    .insert(materialOrderCodesTable)
    .values({
      organizationId: input.organizationId,
      materialOrderCode,
      stoneSupplierId,
      materialCode,
      defaultPricePerSqFt: input.defaultPricePerSqFt ?? null,
    })
    .onConflictDoNothing();

  const [entry] = await listMaterialCatalog(input.organizationId, tx, [materialOrderCode]);
  if (!entry) {
    throw new Error(`Failed to resolve material_order_code ${materialOrderCode} after creation.`);
  }
  return entry;
}
