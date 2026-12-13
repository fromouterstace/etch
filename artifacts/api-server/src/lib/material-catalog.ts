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
): Promise<MaterialCatalogEntry[]> {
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
      and(
        eq(materialCodesTable.organizationId, materialOrderCodesTable.organizationId),
        eq(materialCodesTable.materialCode, materialOrderCodesTable.materialCode),
      ),
    )
    .innerJoin(
      stoneClassesTable,
      and(
        eq(stoneClassesTable.organizationId, materialCodesTable.organizationId),
        eq(stoneClassesTable.stoneClassId, materialCodesTable.stoneClassId),
      ),
    )
    .innerJoin(
      stoneSpeciesTable,
      and(
        eq(stoneSpeciesTable.organizationId, materialCodesTable.organizationId),
        eq(stoneSpeciesTable.stoneClassId, materialCodesTable.stoneClassId),
        eq(stoneSpeciesTable.stoneSpeciesId, materialCodesTable.stoneSpeciesId),
      ),
    )
    .innerJoin(
      stoneFinishesTable,
      and(
        eq(stoneFinishesTable.organizationId, materialCodesTable.organizationId),
        eq(stoneFinishesTable.stoneFinishId, materialCodesTable.stoneFinishId),
      ),
    )
    .where(eq(materialOrderCodesTable.organizationId, organizationId))
    .orderBy(materialOrderCodesTable.materialOrderCode);
}

export async function getMaterialCatalogEntry(
  organizationId: number,
  materialOrderCode: string,
  executor: DatabaseExecutor = db,
): Promise<MaterialCatalogEntry | undefined> {
  const rows = await listMaterialCatalog(organizationId, executor);
  const normalized = materialOrderCode.trim().toUpperCase();
  return rows.find((row) => row.materialOrderCode === normalized);
}

export async function listMaterialCatalogByOrderRowIds(
  organizationId: number,
  materialOrderRowIds: number[],
  executor: DatabaseExecutor = db,
): Promise<Map<number, MaterialCatalogEntry>> {
  const ids = [...new Set(materialOrderRowIds)];
  if (ids.length === 0) return new Map();
  const [orders, catalog] = await Promise.all([
    executor
      .select({
        id: materialOrdersTable.id,
        materialOrderCode: materialOrdersTable.materialOrderCode,
      })
      .from(materialOrdersTable)
      .where(and(
        eq(materialOrdersTable.organizationId, organizationId),
        inArray(materialOrdersTable.id, ids),
      )),
    listMaterialCatalog(organizationId, executor),
  ]);
  const catalogByCode = new Map(catalog.map((entry) => [entry.materialOrderCode, entry]));
  return new Map(
    orders.flatMap((order) => {
      const entry = catalogByCode.get(order.materialOrderCode);
      return entry ? [[order.id, entry] as const] : [];
    }),
  );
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
      organizationId: input.organizationId,
      stoneClassId,
      name: input.stoneClassName.trim(),
    })
    .onConflictDoNothing();

  const [existingSpecies] = await tx
    .select({
      stoneClassId: stoneSpeciesTable.stoneClassId,
    })
    .from(stoneSpeciesTable)
    .where(
      and(
        eq(stoneSpeciesTable.organizationId, input.organizationId),
        eq(stoneSpeciesTable.stoneSpeciesId, stoneSpeciesId),
      ),
    )
    .limit(1);
  if (existingSpecies && existingSpecies.stoneClassId !== stoneClassId) {
    throw new Error(
      `stone_species_id ${stoneSpeciesId} is already assigned to stone_class_id ${existingSpecies.stoneClassId}.`,
    );
  }

  await tx
    .insert(stoneSpeciesTable)
    .values({
      organizationId: input.organizationId,
      stoneSpeciesId,
      stoneClassId,
      name: input.stoneSpeciesName.trim(),
    })
    .onConflictDoNothing();

  await tx
    .insert(stoneFinishesTable)
    .values({
      organizationId: input.organizationId,
      stoneFinishId,
      name: input.stoneFinishName.trim(),
    })
    .onConflictDoNothing();

  await tx
    .insert(materialCodesTable)
    .values({
      organizationId: input.organizationId,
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

  const [entry] = await listMaterialCatalog(input.organizationId, tx).then((rows) =>
    rows.filter((row) => row.materialOrderCode === materialOrderCode).slice(0, 1),
  );
  if (!entry) {
    throw new Error(`Failed to resolve material_order_code ${materialOrderCode} after creation.`);
  }
  return entry;
}
