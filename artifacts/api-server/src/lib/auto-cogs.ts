import { and, desc, eq, inArray } from "drizzle-orm";
import {
  accountingSyncEventsTable,
  cogsEntriesTable,
  costLayersTable,
  db,
  movementMemosTable,
  slabCostLedgerTable,
  slabsTable,
} from "@workspace/db";

export interface PostSaleCogsInput {
  organizationId: number;
  salesInvoiceId: number | null;
  invoiceCode: string;
  performedBy: string;
  slabs: Array<{
    id: number;
    qbrSlabId: string;
    slabSqft: number;
    slabCostBasis?: number | null;
    revenueCents?: number;
  }>;
}

function buildSlabLookupMaps(
  layers: Array<{ slabId: number; amountCents: number | string }>,
  ledgerRows: Array<{ slabId: number; costBasis: number | null }>,
  latestMemos: Array<{ entityId: number; version: number }>,
) {
  const layerSumBySlab = new Map<number, number>();
  for (const l of layers) {
    layerSumBySlab.set(l.slabId, (layerSumBySlab.get(l.slabId) ?? 0) + Number(l.amountCents));
  }
  const ledgerBySlab = new Map<number, number>();
  for (const r of ledgerRows) {
    if (r.costBasis != null && r.costBasis > 0) {
      ledgerBySlab.set(r.slabId, Math.round(r.costBasis * 100));
    }
  }
  const maxVersionBySlab = new Map<number, number>();
  for (const m of latestMemos) {
    if (!maxVersionBySlab.has(m.entityId)) {
      maxVersionBySlab.set(m.entityId, m.version);
    }
  }
  return { layerSumBySlab, ledgerBySlab, maxVersionBySlab };
}

async function recordSoldSlabCogs(
  input: PostSaleCogsInput,
  slab: PostSaleCogsInput["slabs"][number],
  costCents: number,
  nextVersion: number,
): Promise<void> {
  const revenueCents = Math.round(slab.revenueCents ?? 0);
  const grossMarginCents = revenueCents - costCents;
  const sqft = Math.max(0.0001, Number(slab.slabSqft) || 0.0001);

  const [entry] = await db
    .insert(cogsEntriesTable)
    .values({
      organizationId: input.organizationId,
      slabId: slab.id,
      salesInvoiceId: input.salesInvoiceId,
      entryType: "sale",
      consumedSqft: sqft.toFixed(4),
      costCents,
      revenueCents,
      grossMarginCents,
      currency: "USD",
      notes: `Post-Sale 3.0.0 COGS recognition for Sales Invoice ${input.invoiceCode}`,
      recordedBy: input.performedBy,
    })
    .returning();

  await db.insert(movementMemosTable).values({
    organizationId: input.organizationId,
    entityType: "slab",
    entityId: slab.id,
    entityRef: slab.qbrSlabId,
    version: nextVersion,
    fromDen: "3.0.0",
    toDen: "3.0.0",
    fromStage: 19,
    toStage: 19,
    eventLabel: `COGS Posted — $${(costCents / 100).toFixed(2)} (${input.invoiceCode})`,
    performedBy: input.performedBy,
    notes: `Landed cost $${(costCents / 100).toFixed(2)} recognized on Post-Sale (3.0.0) for Sales Invoice ${input.invoiceCode}`,
  });

  if (entry) {
    await db.insert(accountingSyncEventsTable).values({
      organizationId: input.organizationId,
      entityType: "cogs_journal",
      entityId: entry.id,
      entityRef: `${input.invoiceCode}:${slab.qbrSlabId}`,
      amountCents: costCents,
      status: "pending",
    });
  }
}

export async function postCogsForSoldSlabs(input: PostSaleCogsInput): Promise<{ postedCount: number; totalCostCents: number }> {
  if (input.slabs.length === 0) return { postedCount: 0, totalCostCents: 0 };
  const slabIds = input.slabs.map((s) => s.id);

  const [existingCogs, layers, ledgerRows, latestMemos] = await Promise.all([
    input.salesInvoiceId != null
      ? db
          .select({ slabId: cogsEntriesTable.slabId })
          .from(cogsEntriesTable)
          .where(
            and(
              eq(cogsEntriesTable.organizationId, input.organizationId),
              eq(cogsEntriesTable.salesInvoiceId, input.salesInvoiceId),
              inArray(cogsEntriesTable.slabId, slabIds),
            ),
          )
      : Promise.resolve([]),
    db
      .select({ slabId: costLayersTable.slabId, amountCents: costLayersTable.amountCents })
      .from(costLayersTable)
      .where(and(eq(costLayersTable.organizationId, input.organizationId), inArray(costLayersTable.slabId, slabIds))),
    db
      .select({ slabId: slabCostLedgerTable.slabId, costBasis: slabCostLedgerTable.costBasis })
      .from(slabCostLedgerTable)
      .where(and(eq(slabCostLedgerTable.organizationId, input.organizationId), inArray(slabCostLedgerTable.slabId, slabIds))),
    db
      .select({ entityId: movementMemosTable.entityId, version: movementMemosTable.version })
      .from(movementMemosTable)
      .where(
        and(
          eq(movementMemosTable.organizationId, input.organizationId),
          eq(movementMemosTable.entityType, "slab"),
          inArray(movementMemosTable.entityId, slabIds),
        ),
      )
      .orderBy(desc(movementMemosTable.version)),
  ]);

  const alreadyPosted = new Set(existingCogs.map((c) => c.slabId));
  const { layerSumBySlab, ledgerBySlab, maxVersionBySlab } = buildSlabLookupMaps(layers, ledgerRows, latestMemos);

  let postedCount = 0;
  let totalCostCents = 0;

  for (const slab of input.slabs) {
    if (alreadyPosted.has(slab.id)) continue;
    const costCents =
      layerSumBySlab.get(slab.id) ??
      ledgerBySlab.get(slab.id) ??
      Math.round(Number(slab.slabCostBasis ?? 0) * 100);
    const nextVersion = (maxVersionBySlab.get(slab.id) ?? 0) + 1;
    maxVersionBySlab.set(slab.id, nextVersion);

    await recordSoldSlabCogs(input, slab, costCents, nextVersion);
    postedCount += 1;
    totalCostCents += costCents;
  }

  return { postedCount, totalCostCents };
}

export async function loadSlabCostMapCents(
  organizationId: number,
  slabIds: number[],
): Promise<Map<number, number>> {
  if (slabIds.length === 0) return new Map();
  const [layers, ledgerRows, slabRows] = await Promise.all([
    db
      .select({ slabId: costLayersTable.slabId, amountCents: costLayersTable.amountCents })
      .from(costLayersTable)
      .where(and(eq(costLayersTable.organizationId, organizationId), inArray(costLayersTable.slabId, slabIds))),
    db
      .select({ slabId: slabCostLedgerTable.slabId, costBasis: slabCostLedgerTable.costBasis })
      .from(slabCostLedgerTable)
      .where(and(eq(slabCostLedgerTable.organizationId, organizationId), inArray(slabCostLedgerTable.slabId, slabIds))),
    db
      .select({ id: slabsTable.id, slabCostBasis: slabsTable.slabCostBasis })
      .from(slabsTable)
      .where(and(eq(slabsTable.organizationId, organizationId), inArray(slabsTable.id, slabIds))),
  ]);

  const layerSums = new Map<number, number>();
  for (const l of layers) {
    layerSums.set(l.slabId, (layerSums.get(l.slabId) ?? 0) + Number(l.amountCents));
  }
  const ledgerMap = new Map<number, number>();
  for (const r of ledgerRows) {
    if (r.costBasis != null && r.costBasis > 0) ledgerMap.set(r.slabId, Math.round(r.costBasis * 100));
  }

  const result = new Map<number, number>();
  for (const s of slabRows) {
    const cents =
      layerSums.get(s.id) ??
      ledgerMap.get(s.id) ??
      Math.round(Number(s.slabCostBasis ?? 0) * 100);
    result.set(s.id, cents);
  }
  return result;
}
