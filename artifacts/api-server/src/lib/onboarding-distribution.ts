import { and, asc, eq, inArray, sql } from "drizzle-orm";
import {
  bundlesTable,
  containersTable,
  db,
  movementMemosTable,
  onboardingAssistantStatesTable,
  organizationFacilitiesTable,
  slabsTable,
  type OnboardingAssistantDistributionSummary,
  type OnboardingAssistantStateRow,
} from "@workspace/db";
import { getStageDef } from "./nqt-standards";

type OnboardingTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type SlabRow = typeof slabsTable.$inferSelect;
type DistributionAssignment = {
  slab: SlabRow;
  whId: 1 | 2;
  whLocationId: number;
  whSlot: number;
  denCode: string;
  movementStage: 8 | 15;
};

async function loadHoldInSlabs(
  tx: OnboardingTransaction,
  organizationId: number,
  orderIds: number[],
) {
  const containers = await tx
    .select({ id: containersTable.id })
    .from(containersTable)
    .where(and(
      eq(containersTable.organizationId, organizationId),
      eq(containersTable.status, 1),
      inArray(containersTable.orderId, orderIds),
    ));
  if (containers.length === 0) throw new Error("No imported onboarding inventory could be found.");
  const slabs = await tx
    .select()
    .from(slabsTable)
    .where(and(
      eq(slabsTable.organizationId, organizationId),
      eq(slabsTable.status, 1),
      inArray(slabsTable.containerId, containers.map(({ id }) => id)),
      inArray(slabsTable.movementStage, [7, 14]),
    ))
    .for("update");
  if (slabs.length === 0) throw new Error("No imported slabs are waiting in Hold-in.");
  const facilities = await tx
    .select()
    .from(organizationFacilitiesTable)
    .where(eq(organizationFacilitiesTable.organizationId, organizationId))
    .orderBy(asc(organizationFacilitiesTable.whId), asc(organizationFacilitiesTable.sortOrder));
  return { slabs, facilities };
}

function groupBundleSlabs(siteSlabs: SlabRow[]): SlabRow[][] {
  const groups = new Map<number, SlabRow[]>();
  for (const slab of siteSlabs) {
    const group = groups.get(slab.bundleId) ?? [];
    group.push(slab);
    groups.set(slab.bundleId, group);
  }
  return [...groups.values()];
}

async function assignSiteSlots(
  tx: OnboardingTransaction,
  organizationId: number,
  whId: 1 | 2,
  siteSlabs: SlabRow[],
  facility: typeof organizationFacilitiesTable.$inferSelect,
): Promise<{ assignments: DistributionAssignment[]; denCount: number }> {
  const expectedStage: 7 | 14 = whId === 1 ? 7 : 14;
  const locationStage: 8 | 15 = whId === 1 ? 8 : 15;
  if (siteSlabs.some((slab) => slab.movementStage !== expectedStage)) {
    throw new Error(`Site ${whId} inventory is not in the expected Hold-in stage.`);
  }
  const bundles = groupBundleSlabs(siteSlabs);
  const occupiedRows = await tx
    .select({ whLocationId: slabsTable.whLocationId, whSlot: slabsTable.whSlot })
    .from(slabsTable)
    .where(and(
      eq(slabsTable.organizationId, organizationId),
      eq(slabsTable.status, 1),
      eq(slabsTable.whId, whId),
      eq(slabsTable.movementStage, locationStage),
    ))
    .for("update");
  const occupied = new Set(
    occupiedRows
      .filter((row) => row.whLocationId !== null && row.whSlot !== null)
      .map((row) => `${row.whLocationId}.${row.whSlot}`),
  );
  const slots: Array<{ zone: number; slot: number }> = [];
  for (let zone = 1; zone <= facility.zoneCount; zone += 1) {
    for (let slot = 0; slot < facility.baysPerZone; slot += 1) {
      if (!occupied.has(`${zone}.${slot}`)) slots.push({ zone, slot });
    }
  }
  if (bundles.length > slots.length) {
    throw new Error(
      `Site ${whId} has ${slots.length} available Den slots for ${bundles.length} inventory lots. Increase the configured warehouse capacity before distributing.`,
    );
  }
  const assignments = bundles.flatMap((bundleSlabs, index) => {
    const slot = slots[index]!;
    return bundleSlabs.map((slab) => ({
      slab,
      whId,
      whLocationId: slot.zone,
      whSlot: slot.slot,
      denCode: `${whId}.${slot.zone}.${slot.slot}`,
      movementStage: locationStage,
    }));
  });
  return { assignments, denCount: bundles.length };
}

async function buildAssignments(
  tx: OnboardingTransaction,
  organizationId: number,
  slabs: SlabRow[],
  facilities: Array<typeof organizationFacilitiesTable.$inferSelect>,
) {
  const assignments: DistributionAssignment[] = [];
  const bySite: OnboardingAssistantDistributionSummary["bySite"] = [];
  for (const whId of [1, 2] as const) {
    const siteSlabs = slabs
      .filter((slab) => slab.whId === whId)
      .sort((a, b) => a.birthstoneId - b.birthstoneId || a.bundleId - b.bundleId || a.slabSeq - b.slabSeq);
    if (siteSlabs.length === 0) continue;
    const matchingFacilities = facilities.filter((facility) => facility.whId === whId);
    if (matchingFacilities.length !== 1) {
      throw new Error(`Site ${whId} needs exactly one configured facility before onboarding distribution.`);
    }
    const site = await assignSiteSlots(tx, organizationId, whId, siteSlabs, matchingFacilities[0]!);
    assignments.push(...site.assignments);
    bySite.push({ whId, slabs: siteSlabs.length, denCount: site.denCount });
  }
  return { assignments, bySite };
}

async function assertNoPriorMemos(
  tx: OnboardingTransaction,
  organizationId: number,
  entityType: "slab" | "bundle",
  ids: number[],
): Promise<void> {
  const existing = await tx
    .select({ entityId: movementMemosTable.entityId })
    .from(movementMemosTable)
    .where(and(
      eq(movementMemosTable.organizationId, organizationId),
      eq(movementMemosTable.entityType, entityType),
      inArray(movementMemosTable.entityId, ids),
    ));
  if (existing.length > 0) {
    throw new Error(`One or more imported ${entityType}s already have a Movement Memo; distribution stopped.`);
  }
}

async function persistSlabMoves(
  tx: OnboardingTransaction,
  organizationId: number,
  userCode: string,
  assignments: DistributionAssignment[],
): Promise<void> {
  const values = assignments.map((item) => sql`(
    ${item.slab.id}::integer, ${item.whId}::integer, ${item.whLocationId}::integer, ${item.whSlot}::integer, ${item.denCode}::text, ${item.movementStage}::integer
  )`);
  await tx.execute(sql`
    UPDATE inventory.slabs AS slab
    SET wh_id = assigned.wh_id,
        wh_location_id = assigned.wh_location_id,
        wh_slot = assigned.wh_slot,
        den_code = assigned.den_code,
        movement_stage = assigned.movement_stage
    FROM (VALUES ${sql.join(values, sql`, `)}) AS assigned(id, wh_id, wh_location_id, wh_slot, den_code, movement_stage)
    WHERE slab.organization_id = ${organizationId} AND slab.id = assigned.id
  `);
  await tx.insert(movementMemosTable).values(assignments.map((item) => ({
    organizationId,
    entityType: "slab",
    entityId: item.slab.id,
    entityRef: item.slab.qbrSlabId,
    version: 1,
    fromDen: item.slab.denCode,
    toDen: item.denCode,
    fromStage: item.slab.movementStage,
    toStage: item.movementStage,
    eventLabel: getStageDef(item.movementStage).warehouseEvent,
    performedBy: userCode,
    qaConfirmed: true,
    notes: "First physical onboarding placement after explicit inventory review approval.",
  })));
}

async function persistBundleMoves(
  tx: OnboardingTransaction,
  organizationId: number,
  userCode: string,
  assignments: DistributionAssignment[],
): Promise<number> {
  const firstByBundle = new Map<number, DistributionAssignment>();
  for (const assignment of assignments) {
    if (!firstByBundle.has(assignment.slab.bundleId)) firstByBundle.set(assignment.slab.bundleId, assignment);
  }
  const bundles = await tx
    .select()
    .from(bundlesTable)
    .where(and(
      eq(bundlesTable.organizationId, organizationId),
      eq(bundlesTable.status, 1),
      inArray(bundlesTable.id, [...firstByBundle.keys()]),
    ));
  const groups = bundles.flatMap((bundle) => {
    const first = firstByBundle.get(bundle.id);
    return first ? [{ bundle, first }] : [];
  });
  if (groups.length === 0) return 0;
  await assertNoPriorMemos(tx, organizationId, "bundle", groups.map(({ bundle }) => bundle.id));
  const values = groups.map(({ bundle, first }) => sql`(
    ${bundle.id}::integer, ${first.whId}::integer, ${first.whLocationId}::integer, ${first.whSlot}::integer, ${first.denCode}::text, ${first.movementStage}::integer
  )`);
  await tx.execute(sql`
    UPDATE inventory.bundles AS bundle
    SET wh_id = assigned.wh_id,
        wh_location_id = assigned.wh_location_id,
        wh_slot = assigned.wh_slot,
        den_code = assigned.den_code,
        movement_stage = assigned.movement_stage
    FROM (VALUES ${sql.join(values, sql`, `)}) AS assigned(id, wh_id, wh_location_id, wh_slot, den_code, movement_stage)
    WHERE bundle.organization_id = ${organizationId} AND bundle.id = assigned.id
  `);
  await tx.insert(movementMemosTable).values(groups.map(({ bundle, first }) => ({
    organizationId,
    entityType: "bundle",
    entityId: bundle.id,
    entityRef: bundle.qbrBundleId,
    version: 1,
    fromDen: bundle.denCode,
    toDen: first.denCode,
    fromStage: bundle.movementStage,
    toStage: first.movementStage,
    eventLabel: getStageDef(first.movementStage).warehouseEvent,
    performedBy: userCode,
    qaConfirmed: true,
    notes: "Onboarding bundle placement after explicit inventory review approval.",
  })));
  return groups.length;
}

async function saveDistributionSummary(
  tx: OnboardingTransaction,
  state: OnboardingAssistantStateRow,
  userId: string,
  organizationId: number,
  summary: OnboardingAssistantDistributionSummary,
): Promise<void> {
  const [updated] = await tx
    .update(onboardingAssistantStatesTable)
    .set({
      data: { ...state.data, autoDistributedAt: new Date().toISOString(), autoDistributionSummary: summary },
      updatedAt: new Date(),
    })
    .where(and(
      eq(onboardingAssistantStatesTable.userId, userId),
      eq(onboardingAssistantStatesTable.organizationId, organizationId),
    ))
    .returning({ id: onboardingAssistantStatesTable.id });
  if (!updated) throw new Error("Could not record the onboarding distribution result.");
}

export async function distributeOnboardingInventory(args: {
  organizationId: number;
  orderIds: number[];
  state: OnboardingAssistantStateRow;
  userId: string;
  userCode: string;
}): Promise<OnboardingAssistantDistributionSummary> {
  return db.transaction(async (tx) => {
    const [lockedState] = await tx
      .select()
      .from(onboardingAssistantStatesTable)
      .where(and(
        eq(onboardingAssistantStatesTable.userId, args.userId),
        eq(onboardingAssistantStatesTable.organizationId, args.organizationId),
      ))
      .for("update")
      .limit(1);
    if (!lockedState) throw new Error("Could not lock the onboarding state for distribution.");
    if (lockedState.data.autoDistributedAt && lockedState.data.autoDistributionSummary) {
      return lockedState.data.autoDistributionSummary;
    }
    const { slabs, facilities } = await loadHoldInSlabs(tx, args.organizationId, args.orderIds);
    const plan = await buildAssignments(tx, args.organizationId, slabs, facilities);
    await assertNoPriorMemos(tx, args.organizationId, "slab", plan.assignments.map(({ slab }) => slab.id));
    await persistSlabMoves(tx, args.organizationId, args.userCode, plan.assignments);
    const distributedBundles = await persistBundleMoves(tx, args.organizationId, args.userCode, plan.assignments);
    const summary = {
      distributedSlabs: plan.assignments.length,
      distributedBundles,
      bySite: plan.bySite,
    };
    await saveDistributionSummary(tx, lockedState, args.userId, args.organizationId, summary);
    return summary;
  });
}
