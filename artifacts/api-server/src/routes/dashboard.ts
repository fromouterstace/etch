import { Router, type IRouter } from "express";
import { desc, eq } from "drizzle-orm";
import {
  db,
  birthstonesTable,
  slabsTable,
  movementMemosTable,
  salesQuotesTable,
  deletionRequestsTable,
} from "@workspace/db";
import { GetDenMapQueryParams } from "@workspace/api-zod";
import {
  LIFECYCLE_STAGES,
  WAREHOUSE_NAMES,
  getStageDef,
} from "../lib/nqt-standards";

const router: IRouter = Router();

export function mapMemoRow(m: typeof movementMemosTable.$inferSelect) {
  return {
    id: m.id,
    entityType: m.entityType as "container" | "bundle" | "slab",
    entityId: m.entityId,
    entityRef: m.entityRef,
    version: m.version,
    fromDen: m.fromDen,
    toDen: m.toDen,
    fromStage: m.fromStage,
    toStage: m.toStage,
    eventLabel: m.eventLabel,
    performedBy: m.performedBy,
    managerApprovedBy: m.managerApprovedBy ?? null,
    isRollback: m.isRollback,
    qaConfirmed: m.qaConfirmed,
    notes: m.notes ?? null,
    createdAt: m.createdAt.toISOString(),
  };
}

router.get("/standards/stages", (_req, res) => {
  res.json(LIFECYCLE_STAGES);
});

router.get("/dashboard/summary", async (_req, res, next) => {
  try {
    const [slabs, quotes, memos, deletions] = await Promise.all([
      db.select().from(slabsTable).where(eq(slabsTable.status, 1)),
      db.select().from(salesQuotesTable).where(eq(salesQuotesTable.status, 1)),
      db
        .select()
        .from(movementMemosTable)
        .orderBy(desc(movementMemosTable.createdAt), desc(movementMemosTable.id))
        .limit(12),
      db
        .select()
        .from(deletionRequestsTable)
        .where(eq(deletionRequestsTable.status, "pending_keys")),
    ]);

    const totalSlabs = slabs.length;
    const availableShowroomSlabs = slabs.filter(
      (s) => s.movementStage === 15 && s.activeQuoteId == null,
    ).length;
    const lockedInQuotesSlabs = slabs.filter(
      (s) =>
        (s.movementStage === 14 && s.activeQuoteId != null) ||
        s.movementStage === 16 ||
        s.movementStage === 17 ||
        s.movementStage === 18,
    ).length;
    const inTransitSlabs = slabs.filter((s) => s.whId === 0).length;
    const houstonSlabs = slabs.filter((s) => s.whId === 1).length;
    const soldSlabs = slabs.filter((s) => s.whId === 3).length;

    const activeQuotes = quotes.filter((q) => q.stage === -1 || q.stage === 1 || q.stage === 2 || q.stage === 3);
    const paidQuotes = quotes.filter((q) => q.stage === 4 || q.stage === 5);

    const pipelineQuoteValue = activeQuotes.reduce((acc, q) => acc + q.totalAmount, 0);
    const paidRevenue = paidQuotes.reduce((acc, q) => acc + q.totalAmount, 0);

    const phaseCounts = [0, 1, 2, 3].map((whId) => ({
      whId,
      label: WAREHOUSE_NAMES[whId] ?? `Phase ${whId}`,
      count: slabs.filter((s) => s.whId === whId).length,
    }));

    const stageCounts = LIFECYCLE_STAGES.map((def) => ({
      stage: def.stage,
      label: `${def.denPattern} — ${def.warehouseEvent}`,
      count: slabs.filter((s) => s.movementStage === def.stage).length,
    })).filter((s) => s.count > 0 || s.stage >= 0);

    res.json({
      totalSlabs,
      availableShowroomSlabs,
      lockedInQuotesSlabs,
      inTransitSlabs,
      houstonSlabs,
      soldSlabs,
      activeQuotesCount: activeQuotes.length,
      pipelineQuoteValue: Math.round(pipelineQuoteValue * 100) / 100,
      paidRevenue: Math.round(paidRevenue * 100) / 100,
      pendingDeletionsCount: deletions.length,
      phaseCounts,
      stageCounts,
      recentMovements: memos.map(mapMemoRow),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/dens/map", async (req, res, next) => {
  try {
    const parsed = GetDenMapQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const [slabs, birthstones, quotes] = await Promise.all([
      db.select().from(slabsTable).where(eq(slabsTable.status, 1)),
      db.select().from(birthstonesTable),
      db.select().from(salesQuotesTable),
    ]);

    const bsMap = new Map(birthstones.map((b) => [b.id, b]));
    const quoteMap = new Map(quotes.map((q) => [q.id, q]));

    const warehouses = [0, 1, 2, 3].map((whId) => ({
      whId,
      name: WAREHOUSE_NAMES[whId] ?? `Warehouse ${whId}`,
      slabCount: slabs.filter((s) => s.whId === whId).length,
    }));

    const filteredSlabs =
      parsed.data.warehouseId !== undefined
        ? slabs.filter((s) => s.whId === parsed.data.warehouseId)
        : slabs;

    const slotGroups = new Map<string, typeof filteredSlabs>();
    for (const slab of filteredSlabs) {
      const group = slotGroups.get(slab.denCode) ?? [];
      group.push(slab);
      slotGroups.set(slab.denCode, group);
    }

    const slots = Array.from(slotGroups.entries())
      .map(([denCode, group]) => {
        const first = group[0]!;
        const stageDef = getStageDef(first.movementStage);
        const isPhysical =
          (first.whId === 1 && first.movementStage === 8) ||
          (first.whId === 2 && first.movementStage === 15);
        return {
          denCode,
          whId: first.whId,
          whLocationId: first.whLocationId ?? null,
          whSlot: first.whSlot ?? null,
          label: stageDef.warehouseEvent,
          isVirtual: !isPhysical,
          slabCount: group.length,
          slabs: group.map((s) => {
            const bs = bsMap.get(s.birthstoneId);
            const q = s.activeQuoteId ? quoteMap.get(s.activeQuoteId) : null;
            return {
              id: s.id,
              bundleId: s.bundleId,
              containerId: s.containerId,
              slabSeq: s.slabSeq,
              qbrSlabId: s.qbrSlabId,
              qbrRightRef: s.qbrRightRef,
              birthstoneCode: bs?.birthstoneCode ?? "",
              speciesName: bs?.stoneSpeciesName ?? "",
              stoneClassName: bs?.stoneClassName ?? "",
              finishName: bs?.stoneFinishName ?? "",
              supplierName: bs?.supplierName ?? "",
              lengthIn: s.lengthIn,
              widthIn: s.widthIn,
              sqFt: s.sqFt,
              salesQuotePrice: s.salesQuotePrice ?? null,
              whId: s.whId,
              whLocationId: s.whLocationId ?? null,
              whSlot: s.whSlot ?? null,
              denCode: s.denCode,
              originalDenCode: s.originalDenCode ?? null,
              movementStage: s.movementStage,
              stageLabel: getStageDef(s.movementStage).warehouseEvent,
              activeQuoteId: s.activeQuoteId ?? null,
              activeQuoteCode: q?.quoteCode ?? null,
              status: s.status,
            };
          }),
        };
      })
      .sort((a, b) => a.whId - b.whId || a.denCode.localeCompare(b.denCode));

    res.json({ warehouses, slots });
  } catch (err) {
    next(err);
  }
});

export default router;
