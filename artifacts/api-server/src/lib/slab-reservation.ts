import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, movementMemosTable, slabsTable } from "@workspace/db";

const PHYSICAL_SHOWROOM_BAY_PATTERN = /^2[A-Z]?\.[1-9]\d*\.\d+$/;

export function isPhysicalShowroomBayDen(denCode: string | null | undefined): boolean {
  return typeof denCode === "string" && PHYSICAL_SHOWROOM_BAY_PATTERN.test(denCode.trim());
}

export function parsePhysicalShowroomBay(denCode: string | null | undefined): {
  denCode: string;
  whLocationId: number;
  whSlot: number;
} {
  if (denCode && PHYSICAL_SHOWROOM_BAY_PATTERN.test(denCode.trim())) {
    const trimmed = denCode.trim();
    const parts = trimmed.split(".");
    const loc = Number(parts[1]);
    const slot = Number(parts[2]);
    if (Number.isInteger(loc) && loc >= 1 && Number.isInteger(slot) && slot >= 0) {
      return { denCode: trimmed, whLocationId: loc, whSlot: slot };
    }
  }
  return { denCode: "2.1.0", whLocationId: 1, whSlot: 0 };
}

export type LockShowroomSlabsResult =
  | { ok: true; slabs: Array<typeof slabsTable.$inferSelect> }
  | { ok: false; status: 404 | 409; error: string };

/**
 * Locks the requested slabs in deterministic ascending ID order (`FOR UPDATE`)
 * inside the active tenant transaction and validates that every slab is active,
 * unreserved (`activeQuoteId == null`), and available in a showroom bay.
 */
export async function lockAvailableShowroomSlabs(
  organizationId: number,
  slabIds: number[],
): Promise<LockShowroomSlabsResult> {
  const uniqueIds = [...new Set(slabIds)].sort((a, b) => a - b);
  if (uniqueIds.length === 0) {
    return { ok: false, status: 404, error: "No slabs were specified." };
  }

  const locked = await db
    .select()
    .from(slabsTable)
    .where(and(eq(slabsTable.organizationId, organizationId), inArray(slabsTable.id, uniqueIds)))
    .orderBy(asc(slabsTable.id))
    .for("update");

  if (locked.length !== uniqueIds.length) {
    return { ok: false, status: 404, error: "One or more selected slabs were not found." };
  }

  const unavailable = locked.find(
    (slab) =>
      slab.status !== 1 ||
      slab.whId !== 2 ||
      slab.movementStage !== 15 ||
      slab.activeQuoteId != null ||
      !isPhysicalShowroomBayDen(slab.denCode),
  );
  if (unavailable) {
    return {
      ok: false,
      status: 409,
      error: `Slab ${unavailable.qbrSlabId} (Den ${unavailable.denCode}) is not available for reservation.`,
    };
  }

  return { ok: true, slabs: locked };
}

/**
 * Atomically claims an already-locked showroom slab for a quote without
 * altering its physical bay (`whId`, `whLocationId`, `whSlot`, `denCode`).
 */
export async function claimReservedSlabRow(input: {
  organizationId: number;
  slab: typeof slabsTable.$inferSelect;
  quoteId: number;
  nextStage: 15 | 16 | 17;
  retailPrice?: number | null;
}): Promise<boolean> {
  const updated = await db
    .update(slabsTable)
    .set({
      originalDenCode: input.slab.denCode,
      movementStage: input.nextStage,
      activeQuoteId: input.quoteId,
      ...(input.retailPrice != null ? { slabSetRetailPrice: input.retailPrice } : {}),
    })
    .where(
      and(
        eq(slabsTable.id, input.slab.id),
        eq(slabsTable.organizationId, input.organizationId),
        eq(slabsTable.status, 1),
        eq(slabsTable.movementStage, 15),
        isNull(slabsTable.activeQuoteId),
      ),
    )
    .returning({ id: slabsTable.id });
  return updated.length === 1;
}

/**
 * Releases a quote reservation. Slabs already on a physical showroom bay stay
 * in place; legacy rows that were previously placed in a virtual Den (2.0.2,
 * 2.0.4.*, 2.0.5.*, 2.0.6) are restored to their saved `originalDenCode`.
 */
export async function releaseReservedSlabRow(input: {
  organizationId: number;
  slab: typeof slabsTable.$inferSelect;
}): Promise<string> {
  if (isPhysicalShowroomBayDen(input.slab.denCode)) {
    await db
      .update(slabsTable)
      .set({
        movementStage: 15,
        activeQuoteId: null,
      })
      .where(
        and(
          eq(slabsTable.id, input.slab.id),
          eq(slabsTable.organizationId, input.organizationId),
        ),
      );
    return input.slab.denCode;
  }

  const restored = parsePhysicalShowroomBay(input.slab.originalDenCode);
  await db
    .update(slabsTable)
    .set({
      denCode: restored.denCode,
      whId: 2,
      whLocationId: restored.whLocationId,
      whSlot: restored.whSlot,
      movementStage: 15,
      activeQuoteId: null,
    })
    .where(
      and(
        eq(slabsTable.id, input.slab.id),
        eq(slabsTable.organizationId, input.organizationId),
      ),
    );
  return restored.denCode;
}

export type SlabMemoEntry = {
  slabId: number;
  slabRef: string;
  fromDen: string;
  toDen: string;
  fromStage: number;
  toStage: number;
  eventLabel: string;
  performedBy: string;
  notes?: string | null;
};

export async function recordSlabMemo(
  input: SlabMemoEntry & { organizationId: number },
): Promise<void> {
  const [versionRow] = await db
    .select({
      maxVersion: sql<number>`coalesce(max(${movementMemosTable.version}), 0)::int`,
    })
    .from(movementMemosTable)
    .where(
      and(
        eq(movementMemosTable.organizationId, input.organizationId),
        eq(movementMemosTable.entityType, "slab"),
        eq(movementMemosTable.entityId, input.slabId),
      ),
    );
  await db.insert(movementMemosTable).values({
    organizationId: input.organizationId,
    entityType: "slab",
    entityId: input.slabId,
    entityRef: input.slabRef,
    version: (versionRow?.maxVersion ?? 0) + 1,
    fromDen: input.fromDen,
    toDen: input.toDen,
    fromStage: input.fromStage,
    toStage: input.toStage,
    eventLabel: input.eventLabel,
    performedBy: input.performedBy,
    isRollback: false,
    qaConfirmed: true,
    notes: input.notes ?? null,
  });
}

export async function recordSlabMemosBatch(
  organizationId: number,
  entries: SlabMemoEntry[],
): Promise<void> {
  if (entries.length === 0) return;
  const slabIds = [...new Set(entries.map((entry) => entry.slabId))];
  const versionRows = await db
    .select({
      entityId: movementMemosTable.entityId,
      maxVersion: sql<number>`coalesce(max(${movementMemosTable.version}), 0)::int`,
    })
    .from(movementMemosTable)
    .where(
      and(
        eq(movementMemosTable.organizationId, organizationId),
        eq(movementMemosTable.entityType, "slab"),
        inArray(movementMemosTable.entityId, slabIds),
      ),
    )
    .groupBy(movementMemosTable.entityId);

  const nextVersionBySlabId = new Map<number, number>();
  for (const row of versionRows) {
    nextVersionBySlabId.set(row.entityId, Number(row.maxVersion ?? 0));
  }

  const values = entries.map((entry) => {
    const nextVersion = (nextVersionBySlabId.get(entry.slabId) ?? 0) + 1;
    nextVersionBySlabId.set(entry.slabId, nextVersion);
    return {
      organizationId,
      entityType: "slab",
      entityId: entry.slabId,
      entityRef: entry.slabRef,
      version: nextVersion,
      fromDen: entry.fromDen,
      toDen: entry.toDen,
      fromStage: entry.fromStage,
      toStage: entry.toStage,
      eventLabel: entry.eventLabel,
      performedBy: entry.performedBy,
      isRollback: false,
      qaConfirmed: true,
      notes: entry.notes ?? null,
    };
  });

  await db.insert(movementMemosTable).values(values);
}

export async function claimReservedSlabRowsBatch(input: {
  organizationId: number;
  quoteId: number;
  nextStage: 15 | 16 | 17;
  items: Array<{
    slab: typeof slabsTable.$inferSelect;
    retailPrice?: number | null;
  }>;
}): Promise<Set<number>> {
  if (input.items.length === 0) return new Set();
  const ids = input.items.map((item) => item.slab.id);
  const pricedItems = input.items.filter((item) => item.retailPrice != null);

  const retailPriceExpr =
    pricedItems.length > 0
      ? sql<number>`CASE ${slabsTable.id} ${sql.join(
          pricedItems.map(
            (item) => sql`WHEN ${item.slab.id} THEN ${item.retailPrice!}::double precision`,
          ),
          sql` `,
        )} ELSE ${slabsTable.slabSetRetailPrice} END`
      : undefined;

  const updated = await db
    .update(slabsTable)
    .set({
      originalDenCode: sql`${slabsTable.denCode}`,
      movementStage: input.nextStage,
      activeQuoteId: input.quoteId,
      ...(retailPriceExpr ? { slabSetRetailPrice: retailPriceExpr } : {}),
    })
    .where(
      and(
        eq(slabsTable.organizationId, input.organizationId),
        inArray(slabsTable.id, ids),
        eq(slabsTable.status, 1),
        eq(slabsTable.movementStage, 15),
        isNull(slabsTable.activeQuoteId),
      ),
    )
    .returning({ id: slabsTable.id });

  return new Set(updated.map((row) => row.id));
}

export async function releaseReservedSlabRowsBatch(
  organizationId: number,
  slabs: Array<typeof slabsTable.$inferSelect>,
): Promise<Map<number, string>> {
  const releasedDenBySlabId = new Map<number, string>();
  if (slabs.length === 0) return releasedDenBySlabId;

  const inPlaceIds: number[] = [];
  const legacyByRestoredDen = new Map<
    string,
    { whLocationId: number; whSlot: number; ids: number[] }
  >();

  for (const slab of slabs) {
    if (isPhysicalShowroomBayDen(slab.denCode)) {
      inPlaceIds.push(slab.id);
      releasedDenBySlabId.set(slab.id, slab.denCode);
    } else {
      const restored = parsePhysicalShowroomBay(slab.originalDenCode);
      releasedDenBySlabId.set(slab.id, restored.denCode);
      const group = legacyByRestoredDen.get(restored.denCode) ?? {
        whLocationId: restored.whLocationId,
        whSlot: restored.whSlot,
        ids: [],
      };
      group.ids.push(slab.id);
      legacyByRestoredDen.set(restored.denCode, group);
    }
  }

  if (inPlaceIds.length > 0) {
    await db
      .update(slabsTable)
      .set({
        movementStage: 15,
        activeQuoteId: null,
      })
      .where(
        and(
          eq(slabsTable.organizationId, organizationId),
          inArray(slabsTable.id, inPlaceIds),
        ),
      );
  }

  for (const [denCode, group] of legacyByRestoredDen) {
    await db
      .update(slabsTable)
      .set({
        denCode,
        whId: 2,
        whLocationId: group.whLocationId,
        whSlot: group.whSlot,
        movementStage: 15,
        activeQuoteId: null,
      })
      .where(
        and(
          eq(slabsTable.organizationId, organizationId),
          inArray(slabsTable.id, group.ids),
        ),
      );
  }

  return releasedDenBySlabId;
}
