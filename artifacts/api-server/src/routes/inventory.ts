import { Router, type IRouter } from "express";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import {
  db,
  birthstonesTable,
  containersTable,
  bundlesTable,
  slabsTable,
  movementMemosTable,
  salesQuotesTable,
  supplierInvoicesTable,
  supplierPackingListsTable,
  supplierPackingListItemsTable,
  ordersTable,
  procurementPlansTable,
  suppliersTable,
  getCurrentRlsOrganizationId,
} from "@workspace/db";
import {
  ListContainersQueryParams,
  CreateContainerBody,
  AdvanceContainerStageParams,
  AdvanceContainerStageBody,
  ListBundlesQueryParams,
  CreateBundleBody,
  AdvanceBundleStageParams,
  AdvanceBundleStageBody,
  ListSlabsQueryParams,
  GetSlabParams,
  AdvanceSlabStageParams,
  AdvanceSlabStageBody,
  RollbackSlabStageParams,
  RollbackSlabStageBody,
  ListMovementMemosQueryParams,
} from "@workspace/api-zod";
import {
  buildContainerQbrId,
  buildBundleQbr,
  buildSlabQbr,
  getStageDef,
  resolveDenForStage,
} from "../lib/nqt-standards";
import { mapMemoRow } from "./dashboard";
import { getFacilityZoneCounts } from "../lib/facilities";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import {
  getPhysicalContainerNumber,
  getPhysicalOrderKey,
  loadTenantInventoryRollups,
} from "../lib/inventory-rollups";
import { nextOrderOrdinalForYear } from "../lib/procurement";

const router: IRouter = Router();

router.get("/inventory/rollups", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const supplierCode =
      typeof req.query.supplierCode === "string" ? req.query.supplierCode.trim() : undefined;
    res.json(await loadTenantInventoryRollups(orgId, supplierCode || undefined));
  } catch (err) {
    next(err);
  }
});

async function recordMemo(input: {
  entityType: "container" | "bundle" | "slab";
  entityId: number;
  entityRef: string;
  fromDen: string;
  toDen: string;
  fromStage: number;
  toStage: number;
  eventLabel: string;
  performedBy: string;
  managerApprovedBy?: string | null;
  isRollback?: boolean;
  notes?: string | null;
}) {
  const organizationId = getCurrentRlsOrganizationId();
  if (organizationId == null) {
    throw new Error("Movement memos require an active tenant RLS context.");
  }
  const existing = await db
    .select()
    .from(movementMemosTable)
    .where(
      and(
        eq(movementMemosTable.organizationId, organizationId),
        eq(movementMemosTable.entityType, input.entityType),
        eq(movementMemosTable.entityId, input.entityId),
      ),
    );
  const version = existing.length + 1;
  const [row] = await db
    .insert(movementMemosTable)
    .values({
      organizationId,
      entityType: input.entityType,
      entityId: input.entityId,
      entityRef: input.entityRef,
      version,
      fromDen: input.fromDen,
      toDen: input.toDen,
      fromStage: input.fromStage,
      toStage: input.toStage,
      eventLabel: input.eventLabel,
      performedBy: input.performedBy,
      managerApprovedBy: input.managerApprovedBy ?? null,
      isRollback: input.isRollback ?? false,
      qaConfirmed: true,
      notes: input.notes ?? null,
    })
    .returning();
  return row!;
}

async function formatSlab(
  s: typeof slabsTable.$inferSelect,
  bsMap?: Map<number, typeof birthstonesTable.$inferSelect>,
  quoteMap?: Map<number, typeof salesQuotesTable.$inferSelect>,
  bundleMap?: Map<number, typeof bundlesTable.$inferSelect>,
) {
  let bs = bsMap?.get(s.birthstoneId);
  if (!bs) {
    const [found] = await db
      .select()
      .from(birthstonesTable)
      .where(eq(birthstonesTable.id, s.birthstoneId));
    bs = found;
  }
  let q = s.activeQuoteId ? quoteMap?.get(s.activeQuoteId) : undefined;
  if (s.activeQuoteId && !q) {
    const [foundQ] = await db
      .select()
      .from(salesQuotesTable)
      .where(eq(salesQuotesTable.id, s.activeQuoteId));
    q = foundQ;
  }
  let bundle = bundleMap?.get(s.bundleId);
  if (!bundle) {
    const [foundBundle] = await db
      .select()
      .from(bundlesTable)
      .where(eq(bundlesTable.id, s.bundleId));
    bundle = foundBundle;
  }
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
    slabNo: s.slabNo ?? null,
    slabWidth: s.slabWidth ?? null,
    slabHeight: s.slabHeight ?? null,
    slabCm: s.slabCm ?? null,
    slabSqft: s.slabSqft ?? null,
    slabSqm: s.slabSqm ?? null,
    slabQuantity: s.slabQuantity ?? null,
    bundleCode: bundle?.supplierBundleCode ?? null,
    slabNetKg: s.slabNetKg ?? null,
    slabGrossKg: s.slabGrossKg ?? null,
    blockCode: bundle?.supplierBlockCode ?? null,
    slabCostBasis:
      s.slabCostBasis ??
      (bs ? Math.round((bs.defaultPricePerSqFt || 0) * (s.slabSqft ?? s.sqFt) * 100) / 100 : null),
    slabSetRetailPrice: s.slabSetRetailPrice ?? s.salesQuotePrice ?? null,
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
}

// --- CONTAINERS ---

router.get("/containers", async (req, res, next) => {
  try {
    const parsed = ListContainersQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const orgId = getTenantOrgId(req);
    const [containers, birthstones, bundles, slabs] = await Promise.all([
      parsed.data.includeDeleted
        ? db.select().from(containersTable)
            .where(eq(containersTable.organizationId, orgId))
            .orderBy(desc(containersTable.createdAt))
        : db
            .select()
            .from(containersTable)
            .where(and(
              eq(containersTable.organizationId, orgId),
              eq(containersTable.status, 1),
            ))
            .orderBy(desc(containersTable.createdAt)),
      db.select().from(birthstonesTable).where(eq(birthstonesTable.organizationId, orgId)),
      db.select().from(bundlesTable).where(and(
        eq(bundlesTable.organizationId, orgId),
        eq(bundlesTable.status, 1),
      )),
      db.select().from(slabsTable).where(and(
        eq(slabsTable.organizationId, orgId),
        eq(slabsTable.status, 1),
      )),
    ]);

    const bsMap = new Map(birthstones.map((b) => [b.id, b]));
    const bundleCounts = new Map<number, number>();
    for (const b of bundles) {
      bundleCounts.set(b.containerId, (bundleCounts.get(b.containerId) ?? 0) + 1);
    }
    const slabCounts = new Map<number, number>();
    for (const s of slabs) {
      slabCounts.set(s.containerId, (slabCounts.get(s.containerId) ?? 0) + 1);
    }

    res.json(
      containers.map((c) => {
        const bs = bsMap.get(c.birthstoneId);
        return {
          id: c.id,
          orderId: c.orderId ?? null,
          physicalOrderKey: getPhysicalOrderKey(c),
          physicalContainerNumber: getPhysicalContainerNumber(c.containerNumber),
          containerNumber: c.containerNumber,
          vendorInvoiceNumber: c.vendorInvoiceNumber,
          birthstoneId: c.birthstoneId,
          birthstoneCode: bs?.birthstoneCode ?? "",
          qbrContainerId: c.qbrContainerId,
          whId: c.whId,
          denCode: c.denCode,
          movementStage: c.movementStage,
          stageLabel: getStageDef(c.movementStage).warehouseEvent,
          status: c.status,
          bundleCount: bundleCounts.get(c.id) ?? 0,
          slabCount: slabCounts.get(c.id) ?? 0,
          etaDate: c.etaDate ?? null,
          createdAt: c.createdAt.toISOString(),
        };
      }),
    );
  } catch (err) {
    next(err);
  }
});

router.post("/containers", async (req, res, next) => {
  try {
    const parsed = CreateContainerBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const d = parsed.data;
    const orgId = getTenantOrgId(req);
    const [bs] = await db
      .select()
      .from(birthstonesTable)
      .where(and(
        eq(birthstonesTable.id, d.birthstoneId),
        eq(birthstonesTable.organizationId, orgId),
      ));
    if (!bs) {
      res.status(404).json({ error: "Birthstone not found" });
      return;
    }

    const containerNumber = getPhysicalContainerNumber(d.containerNumber);
    const [existingOrder] = await db
      .select()
      .from(ordersTable)
      .where(and(
        eq(ordersTable.organizationId, orgId),
        eq(ordersTable.containerNumber, containerNumber),
      ))
      .limit(1);
    if (existingOrder && existingOrder.supplierCode !== bs.supplierId) {
      res.status(409).json({ error: "This physical order is already linked to another supplier." });
      return;
    }

    let parentOrder = existingOrder;
    if (!parentOrder) {
      const [supplier, existingOrders, plans] = await Promise.all([
        db
          .select({ id: suppliersTable.id })
          .from(suppliersTable)
          .where(and(
            eq(suppliersTable.organizationId, orgId),
            eq(suppliersTable.supplierCode, bs.supplierId),
          ))
          .limit(1),
        db
          .select({ orderCode: ordersTable.orderCode })
          .from(ordersTable)
          .where(eq(ordersTable.organizationId, orgId)),
        db
          .select({ orderOrdinal: procurementPlansTable.orderOrdinal })
          .from(procurementPlansTable)
          .where(eq(procurementPlansTable.organizationId, orgId)),
      ]);
      const orderOrdinal = nextOrderOrdinalForYear([
        ...existingOrders.map((row) => row.orderCode),
        ...plans.map((row) => row.orderOrdinal),
      ]);
      const [createdOrder] = await db
        .insert(ordersTable)
        .values({
          organizationId: orgId,
          orderCode: `${orderOrdinal}.${d.bundleCount}.${bs.supplierId}`,
          supplierId: supplier[0]?.id ?? null,
          supplierCode: bs.supplierId,
          supplierName: bs.supplierName,
          containerNumber,
          denCode: "0.0.0",
          movementStage: -2,
          etaDate: d.etaDate ?? null,
          status: 1,
        })
        .returning();
      parentOrder = createdOrder;
    }

    const [created] = await db
      .insert(containersTable)
      .values({
        organizationId: orgId,
        orderId: parentOrder!.id,
        containerNumber,
        vendorInvoiceNumber: d.vendorInvoiceNumber,
        birthstoneId: d.birthstoneId,
        qbrContainerId: "PENDING",
        whId: 0,
        denCode: "0.0.0",
        movementStage: -2,
        etaDate: d.etaDate ?? null,
        status: 1,
      })
      .returning();

    const qbrContainerId = buildContainerQbrId(created!.id, bs.birthstoneCode);
    const [container] = await db
      .update(containersTable)
      .set({ qbrContainerId })
      .where(and(
        eq(containersTable.id, created!.id),
        eq(containersTable.organizationId, orgId),
      ))
      .returning();

    // Generate nested bundles and slabs at 0.0.0
    for (let bSeq = 1; bSeq <= d.bundleCount; bSeq++) {
      const bQbr = buildBundleQbr(container!.containerNumber, container!.id, bSeq, bs.birthstoneCode);
      const [bundle] = await db
        .insert(bundlesTable)
        .values({
          organizationId: orgId,
          orderId: parentOrder!.id,
          containerId: container!.id,
          bundleSeq: bSeq,
          qbrBundleId: bQbr.qbrBundleId,
          qbrLeftRef: bQbr.qbrLeftRef,
          whId: 0,
          denCode: "0.0.0",
          movementStage: -2,
          status: 1,
        })
        .returning();

      const slabRows = [];
      for (let sSeq = 1; sSeq <= d.slabsPerBundle; sSeq++) {
        const sQbr = buildSlabQbr(
          container!.containerNumber,
          container!.id,
          bSeq,
          sSeq,
          bs.birthstoneCode,
        );
        slabRows.push({
          organizationId: orgId,
          bundleId: bundle!.id,
          containerId: container!.id,
          birthstoneId: bs.id,
          slabSeq: sSeq,
          qbrSlabId: sQbr.qbrSlabId,
          qbrRightRef: sQbr.qbrRightRef,
          slabWidth: 120,
          slabHeight: 74,
          slabSqft: 61.67,
          whId: 0,
          denCode: "0.0.0",
          movementStage: -2,
          status: 1,
        });
      }
      if (slabRows.length > 0) {
        await db.insert(slabsTable).values(slabRows);
      }
    }

    await recordMemo({
      entityType: "container",
      entityId: container!.id,
      entityRef: container!.containerNumber,
      fromDen: "0.0.0",
      toDen: "0.0.0",
      fromStage: -2,
      toStage: -2,
      eventLabel: "Open; Ordered — Container created with nested bundles & slabs",
      performedBy: d.performedBy ?? "OPS_KD_MGR",
      notes: `Vendor Invoice ${d.vendorInvoiceNumber} (${d.bundleCount} bundles × ${d.slabsPerBundle} slabs)`,
    });

    res.status(201).json({
      id: container!.id,
      containerNumber: container!.containerNumber,
      vendorInvoiceNumber: container!.vendorInvoiceNumber,
      birthstoneId: container!.birthstoneId,
      birthstoneCode: bs.birthstoneCode,
      qbrContainerId: container!.qbrContainerId,
      whId: container!.whId,
      denCode: container!.denCode,
      movementStage: container!.movementStage,
      stageLabel: getStageDef(container!.movementStage).warehouseEvent,
      status: container!.status,
      bundleCount: d.bundleCount,
      slabCount: d.bundleCount * d.slabsPerBundle,
      etaDate: container!.etaDate ?? null,
      createdAt: container!.createdAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

router.post("/containers/:id/advance", async (req, res, next) => {
  try {
    const params = AdvanceContainerStageParams.safeParse({ id: Number(req.params.id) });
    const body = AdvanceContainerStageBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: "Invalid container advance payload" });
      return;
    }
    const orgId = getTenantOrgId(req);

    const [container] = await db
      .select()
      .from(containersTable)
      .where(eq(containersTable.id, params.data.id));
    if (!container) {
      res.status(404).json({ error: "Container not found" });
      return;
    }
    if (container.movementStage >= 15) {
      res.status(400).json({
        error: "Container has reached TCF Showroom. Advance individual slabs or use the Quote Builder.",
      });
      return;
    }
    if (container.movementStage === 5 && !body.data.invoiceReviewConfirmed) {
      res.status(400).json({
        error: "Review the supplier invoice at Den 1.0.0 and confirm before unpacking into Den 1.0.1.",
      });
      return;
    }
    if (container.movementStage === 6 && container.supplierInvoiceId != null) {
      const [packingList] = await db
        .select({ id: supplierPackingListsTable.id })
        .from(supplierPackingListsTable)
        .where(eq(supplierPackingListsTable.supplierInvoiceId, container.supplierInvoiceId));
      const mappedItems = packingList
        ? await db
            .select({ id: supplierPackingListItemsTable.id })
            .from(supplierPackingListItemsTable)
            .where(eq(supplierPackingListItemsTable.supplierPackingListId, packingList.id))
        : [];
      if (!packingList || mappedItems.length === 0) {
        res.status(409).json({
          error: "Ingest the supplier packing list with Claude first to assign bundle_id and slab_id to every item before moving to Den 1.0.2.",
        });
        return;
      }
    }
    if (
      container.movementStage === 7 &&
      container.supplierInvoiceId != null
    ) {
      res.status(400).json({
        error: "At Den 1.0.2, move each bundle with its nested slabs from the Warehouse order drawer.",
      });
      return;
    }
    if (
      container.movementStage === 7 &&
      (body.data.whLocationId == null || body.data.whSlot == null)
    ) {
      res.status(400).json({
        error: "Choose an HOU storage Den before moving a bundle from Den 1.0.2.",
      });
      return;
    }

    if (container.supplierInvoiceId != null) {
      const [order] = await db
        .select()
        .from(supplierInvoicesTable)
        .where(eq(supplierInvoicesTable.id, container.supplierInvoiceId));
      if (!order) {
        res.status(409).json({ error: "The parent supplier order is missing; this material order cannot advance." });
        return;
      }

      const orderMaterials = await db
        .select()
        .from(containersTable)
        .where(and(
          eq(containersTable.supplierInvoiceId, order.id),
          eq(containersTable.status, 1),
        ));
      if (orderMaterials.some((material) => material.movementStage !== order.movementStage)) {
        res.status(409).json({ error: "Supplier-order materials are out of sync. Reconcile the parent order before advancing." });
        return;
      }
      if (order.movementStage >= 15) {
        res.status(400).json({ error: "This supplier order is in the TCF showroom; advance individual slabs or use the Quote Builder." });
        return;
      }

      const previousStage = order.movementStage;
      const nextStage = previousStage + 1;
      const nextDef = getStageDef(nextStage);
      const orderDen = resolveDenForStage(nextStage, {
        whLocationId: body.data.whLocationId,
        whSlot: body.data.whSlot,
        bundleRef: order.orderCode ?? order.vendorInvoiceNumber,
      });

      await db
        .update(supplierInvoicesTable)
        .set({ movementStage: nextStage, denCode: orderDen.denCode })
        .where(eq(supplierInvoicesTable.id, order.id));

      let selectedUpdated: typeof container | undefined;
      let selectedBundleCount = 0;
      let selectedSlabCount = 0;
      for (const material of orderMaterials) {
        const [updatedMaterial] = await db
          .update(containersTable)
          .set({ movementStage: nextStage, whId: orderDen.whId, denCode: orderDen.denCode })
          .where(eq(containersTable.id, material.id))
          .returning();
        if (material.id === container.id) selectedUpdated = updatedMaterial;

        const nestedBundles = await db
          .select()
          .from(bundlesTable)
          .where(and(eq(bundlesTable.containerId, material.id), eq(bundlesTable.status, 1)));
        if (material.id === container.id) selectedBundleCount = nestedBundles.length;
        for (const bundle of nestedBundles) {
          const bundleDen = resolveDenForStage(nextStage, {
            whLocationId: body.data.whLocationId ?? bundle.whLocationId ?? 1,
            whSlot: body.data.whSlot ?? bundle.whSlot ?? (bundle.bundleSeq - 1) % 10,
            bundleRef: bundle.supplierBundleCode ?? `B${bundle.id}`,
          });
          await db
            .update(bundlesTable)
            .set({
              movementStage: nextStage,
              whId: bundleDen.whId,
              whLocationId: bundleDen.whLocationId,
              whSlot: bundleDen.whSlot,
              denCode: bundleDen.denCode,
              ...(body.data.supplierBundleCode ? { supplierBundleCode: body.data.supplierBundleCode } : {}),
              ...(body.data.supplierBlockCode ? { supplierBlockCode: body.data.supplierBlockCode } : {}),
            })
            .where(eq(bundlesTable.id, bundle.id));
        }

        const nestedSlabs = await db
          .select()
          .from(slabsTable)
          .where(and(eq(slabsTable.containerId, material.id), eq(slabsTable.status, 1)));
        if (material.id === container.id) selectedSlabCount = nestedSlabs.length;
        for (const slab of nestedSlabs) {
          if (slab.activeQuoteId != null) continue;
          const slabDen = resolveDenForStage(nextStage, {
            whLocationId: body.data.whLocationId ?? slab.whLocationId ?? 1,
            whSlot: body.data.whSlot ?? (slab.slabSeq - 1) % 10,
            bundleRef: `B${slab.bundleId}`,
          });
          await db
            .update(slabsTable)
            .set({
              movementStage: nextStage,
              whId: slabDen.whId,
              whLocationId: slabDen.whLocationId,
              whSlot: slabDen.whSlot,
              denCode: slabDen.denCode,
              originalDenCode: nextStage === 15 ? slabDen.denCode : slab.originalDenCode,
            })
            .where(eq(slabsTable.id, slab.id));
        }

        const priorMemos = await db
          .select()
          .from(movementMemosTable)
          .where(and(
            eq(movementMemosTable.organizationId, orgId),
            eq(movementMemosTable.entityType, "container"),
            eq(movementMemosTable.entityId, material.id),
          ));
        await db.insert(movementMemosTable).values({
          organizationId: orgId,
          entityType: "container",
          entityId: material.id,
          entityRef: material.containerNumber,
          version: priorMemos.length + 1,
          fromDen: material.denCode,
          toDen: orderDen.denCode,
          fromStage: previousStage,
          toStage: nextStage,
          eventLabel: nextDef.warehouseEvent,
          performedBy: body.data.performedBy,
          isRollback: false,
          qaConfirmed: true,
          notes: previousStage === 5
            ? `Supplier invoice ${order.vendorInvoiceNumber} reviewed and approved by ${body.data.performedBy}; material orders unpacked.`
            : `Advanced with parent supplier order ${order.orderCode ?? order.vendorInvoiceNumber}.`,
        });
      }

      res.json({
        id: selectedUpdated!.id,
        containerNumber: selectedUpdated!.containerNumber,
        vendorInvoiceNumber: selectedUpdated!.vendorInvoiceNumber,
        birthstoneId: selectedUpdated!.birthstoneId,
        birthstoneCode: container.qbrContainerId.split(".").slice(2).join("."),
        qbrContainerId: selectedUpdated!.qbrContainerId,
        whId: selectedUpdated!.whId,
        denCode: selectedUpdated!.denCode,
        movementStage: selectedUpdated!.movementStage,
        stageLabel: nextDef.warehouseEvent,
        status: selectedUpdated!.status,
        bundleCount: selectedBundleCount,
        slabCount: selectedSlabCount,
        etaDate: selectedUpdated!.etaDate ?? null,
        createdAt: selectedUpdated!.createdAt.toISOString(),
      });
      return;
    }

    const nextStage = container.movementStage + 1;
    const nextDef = getStageDef(nextStage);
    const den = resolveDenForStage(nextStage, {
      whLocationId: body.data.whLocationId,
      whSlot: body.data.whSlot,
      bundleRef: container.containerNumber,
    });

    const [updated] = await db
      .update(containersTable)
      .set({
        movementStage: nextStage,
        whId: den.whId,
        denCode: den.denCode,
      })
      .where(eq(containersTable.id, container.id))
      .returning();

    // Cascade 1-step advance to nested bundles & slabs that are at the container's previous stage
    const nestedBundles = await db
      .select()
      .from(bundlesTable)
      .where(and(eq(bundlesTable.containerId, container.id), eq(bundlesTable.status, 1)));

    for (const b of nestedBundles) {
      if (b.movementStage === container.movementStage) {
        const bDen = resolveDenForStage(nextStage, {
          whLocationId: body.data.whLocationId ?? b.whLocationId ?? 1,
          whSlot: body.data.whSlot ?? b.whSlot ?? (b.bundleSeq - 1) % 10,
          bundleRef: b.supplierBundleCode ?? `B${b.id}`,
        });
        await db
          .update(bundlesTable)
          .set({
            movementStage: nextStage,
            whId: bDen.whId,
            whLocationId: bDen.whLocationId,
            whSlot: bDen.whSlot,
            denCode: bDen.denCode,
            ...(body.data.supplierBundleCode ? { supplierBundleCode: body.data.supplierBundleCode } : {}),
            ...(body.data.supplierBlockCode ? { supplierBlockCode: body.data.supplierBlockCode } : {}),
          })
          .where(eq(bundlesTable.id, b.id));
      }
    }

    const nestedSlabs = await db
      .select()
      .from(slabsTable)
      .where(and(eq(slabsTable.containerId, container.id), eq(slabsTable.status, 1)));

    const [bs] = await db
      .select()
      .from(birthstonesTable)
      .where(eq(birthstonesTable.id, container.birthstoneId));

    for (const s of nestedSlabs) {
      if (s.movementStage === container.movementStage && s.activeQuoteId == null) {
        const sDen = resolveDenForStage(nextStage, {
          whLocationId: body.data.whLocationId ?? s.whLocationId ?? 1,
          whSlot: body.data.whSlot ?? (s.slabSeq - 1) % 10,
          bundleRef: `B${s.bundleId}`,
        });
        const autoPrice =
          nextStage === 13 && s.salesQuotePrice == null
            ? body.data.salesQuotePrice ?? Math.round((bs?.defaultPricePerSqFt ?? 95) * s.sqFt)
            : body.data.salesQuotePrice ?? s.salesQuotePrice;
        await db
          .update(slabsTable)
          .set({
            movementStage: nextStage,
            whId: sDen.whId,
            whLocationId: sDen.whLocationId,
            whSlot: sDen.whSlot,
            denCode: sDen.denCode,
            originalDenCode: nextStage === 15 ? sDen.denCode : s.originalDenCode,
            slabSetRetailPrice: autoPrice,
          })
          .where(eq(slabsTable.id, s.id));
      }
    }

    await recordMemo({
      entityType: "container",
      entityId: container.id,
      entityRef: container.containerNumber,
      fromDen: container.denCode,
      toDen: den.denCode,
      fromStage: container.movementStage,
      toStage: nextStage,
      eventLabel: nextDef.warehouseEvent,
      performedBy: body.data.performedBy,
      notes: body.data.notes ?? null,
    });

    res.json({
      id: updated!.id,
      containerNumber: updated!.containerNumber,
      vendorInvoiceNumber: updated!.vendorInvoiceNumber,
      birthstoneId: updated!.birthstoneId,
      birthstoneCode: bs?.birthstoneCode ?? "",
      qbrContainerId: updated!.qbrContainerId,
      whId: updated!.whId,
      denCode: updated!.denCode,
      movementStage: updated!.movementStage,
      stageLabel: nextDef.warehouseEvent,
      status: updated!.status,
      bundleCount: nestedBundles.length,
      slabCount: nestedSlabs.length,
      etaDate: updated!.etaDate ?? null,
      createdAt: updated!.createdAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

// --- BUNDLES ---

router.get("/bundles", async (req, res, next) => {
  try {
    const parsed = ListBundlesQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const [bundles, containers, birthstones, slabs, packingListItems] = await Promise.all([
      db.select().from(bundlesTable).where(eq(bundlesTable.status, 1)),
      db.select().from(containersTable),
      db.select().from(birthstonesTable),
      db.select().from(slabsTable).where(eq(slabsTable.status, 1)),
      db.select().from(supplierPackingListItemsTable),
    ]);

    const cMap = new Map(containers.map((c) => [c.id, c]));
    const bsMap = new Map(birthstones.map((b) => [b.id, b]));
    const slabCountByBundle = new Map<number, number>();
    for (const s of slabs) {
      slabCountByBundle.set(s.bundleId, (slabCountByBundle.get(s.bundleId) ?? 0) + 1);
    }
    const assignmentsByBundle = new Map<number, typeof packingListItems>();
    for (const item of packingListItems) {
      const list = assignmentsByBundle.get(item.bundleId) ?? [];
      list.push(item);
      assignmentsByBundle.set(item.bundleId, list);
    }

    let result = bundles.map((b) => {
      const c = cMap.get(b.containerId);
      const bs = c ? bsMap.get(c.birthstoneId) : undefined;
      const assignments = (assignmentsByBundle.get(b.id) ?? [])
        .slice()
        .sort((left, right) => left.rowNumber - right.rowNumber)
        .map((item) => ({
          rowNumber: item.rowNumber,
          supplierSlabNumber: item.supplierSlabNumber ?? null,
          materialOrderCode: item.materialOrderCode,
          supplierBundleCode: item.supplierBundleCode,
          supplierBlockCode: item.supplierBlockCode ?? null,
          productDescription: item.productDescription,
          bundleId: item.bundleId,
          bundleQbrId: item.bundleQbrId,
          slabId: item.slabId,
          slabQbrId: item.slabQbrId,
        }));
      return {
        id: b.id,
        containerId: b.containerId,
        bundleSeq: b.bundleSeq,
        qbrBundleId: b.qbrBundleId,
        qbrLeftRef: b.qbrLeftRef,
        birthstoneCode: bs?.birthstoneCode ?? "",
        supplierBundleCode: b.supplierBundleCode ?? null,
        supplierBlockCode: b.supplierBlockCode ?? null,
        packingListAssignments: assignments,
        whId: b.whId,
        denCode: b.denCode,
        movementStage: b.movementStage,
        stageLabel: getStageDef(b.movementStage).warehouseEvent,
        status: b.status,
        slabCount: slabCountByBundle.get(b.id) ?? 0,
      };
    });

    if (parsed.data.containerId !== undefined) {
      result = result.filter((b) => b.containerId === parsed.data.containerId);
    }
    if (parsed.data.warehouseId !== undefined) {
      result = result.filter((b) => b.whId === parsed.data.warehouseId);
    }

    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post("/bundles", async (req, res, next) => {
  try {
    const parsed = CreateBundleBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const d = parsed.data;
    const orgId = getTenantOrgId(req);
    const [container] = await db
      .select()
      .from(containersTable)
      .where(and(
        eq(containersTable.id, d.containerId),
        eq(containersTable.organizationId, orgId),
      ));
    if (!container) {
      res.status(404).json({ error: "Container not found" });
      return;
    }
    const [bs] = await db
      .select()
      .from(birthstonesTable)
      .where(and(
        eq(birthstonesTable.id, container.birthstoneId),
        eq(birthstonesTable.organizationId, orgId),
      ));

    const existingBundles = await db
      .select()
      .from(bundlesTable)
      .where(eq(bundlesTable.containerId, container.id));
    const bundleSeq = existingBundles.length + 1;
    const bQbr = buildBundleQbr(container.containerNumber, container.id, bundleSeq, bs!.birthstoneCode);

    const [bundle] = await db
      .insert(bundlesTable)
      .values({
        organizationId: orgId,
        orderId: container.orderId ?? null,
        containerId: container.id,
        bundleSeq,
        qbrBundleId: bQbr.qbrBundleId,
        qbrLeftRef: bQbr.qbrLeftRef,
        supplierBundleCode: d.supplierBundleCode ?? null,
        supplierBlockCode: d.supplierBlockCode ?? null,
        whId: container.whId,
        denCode: container.denCode,
        movementStage: container.movementStage,
        status: 1,
      })
      .returning();

    const slabRows = [];
    for (let sSeq = 1; sSeq <= d.slabCount; sSeq++) {
      const sQbr = buildSlabQbr(
        container.containerNumber,
        container.id,
        bundleSeq,
        sSeq,
        bs!.birthstoneCode,
      );
      slabRows.push({
        organizationId: orgId,
        bundleId: bundle!.id,
        containerId: container.id,
        birthstoneId: bs!.id,
        slabSeq: sSeq,
        qbrSlabId: sQbr.qbrSlabId,
        qbrRightRef: sQbr.qbrRightRef,
        slabWidth: 120,
        slabHeight: 74,
        slabSqft: 61.67,
        whId: container.whId,
        denCode: container.denCode,
        movementStage: container.movementStage,
        status: 1,
      });
    }
    if (slabRows.length > 0) {
      await db.insert(slabsTable).values(slabRows);
    }

    await recordMemo({
      entityType: "bundle",
      entityId: bundle!.id,
      entityRef: bundle!.qbrBundleId,
      fromDen: container.denCode,
      toDen: container.denCode,
      fromStage: container.movementStage,
      toStage: container.movementStage,
      eventLabel: `Bundle created with ${d.slabCount} nested slabs`,
      performedBy: d.performedBy ?? "WH_JM_LEAD",
    });

    res.status(201).json({
      id: bundle!.id,
      containerId: bundle!.containerId,
      bundleSeq: bundle!.bundleSeq,
      qbrBundleId: bundle!.qbrBundleId,
      qbrLeftRef: bundle!.qbrLeftRef,
      birthstoneCode: bs!.birthstoneCode,
      supplierBundleCode: bundle!.supplierBundleCode ?? null,
      supplierBlockCode: bundle!.supplierBlockCode ?? null,
      whId: bundle!.whId,
      denCode: bundle!.denCode,
      movementStage: bundle!.movementStage,
      stageLabel: getStageDef(bundle!.movementStage).warehouseEvent,
      status: bundle!.status,
      slabCount: d.slabCount,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/bundles/:id/advance", async (req, res, next) => {
  try {
    const params = AdvanceBundleStageParams.safeParse({ id: Number(req.params.id) });
    const body = AdvanceBundleStageBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: "Invalid bundle advance payload" });
      return;
    }

    const [bundle] = await db
      .select()
      .from(bundlesTable)
      .where(eq(bundlesTable.id, params.data.id));
    if (!bundle) {
      res.status(404).json({ error: "Bundle not found" });
      return;
    }
    if (bundle.movementStage >= 5 && bundle.movementStage < 7) {
      res.status(400).json({
        error: "This bundle is still nested in a material order. Advance the order to Den 1.0.2 before moving bundles individually.",
      });
      return;
    }
    if (bundle.movementStage >= 15) {
      res.status(400).json({
        error: "Bundle has already been unpacked into TCF Showroom. Advance individual slabs or use Quote Builder.",
      });
      return;
    }

    const nextStage = body.data.targetStage ?? bundle.movementStage + 1;
    if (nextStage < 7 || nextStage > 15) {
      res.status(400).json({ error: "Target stage must be between 7 (1.0.2) and 15 (TCF Showroom)." });
      return;
    }
    if (
      (nextStage === 8 || nextStage === 15) &&
      (body.data.whLocationId == null || body.data.whSlot == null)
    ) {
      res.status(400).json({
        error:
          nextStage === 8
            ? "Choose the destination HOU Den before moving this bundle and its nested slabs."
            : "Choose the destination TCF Den before moving this bundle and its nested slabs.",
      });
      return;
    }

    const [container] = await db
      .select()
      .from(containersTable)
      .where(eq(containersTable.id, bundle.containerId));
    const bundleSlabs = await db
      .select()
      .from(slabsTable)
      .where(and(eq(slabsTable.bundleId, bundle.id), eq(slabsTable.status, 1)));
    if (
      bundle.movementStage === 7 &&
      (!container ||
        container.movementStage !== 7 ||
        bundleSlabs.some((slab) => slab.movementStage !== 7 || slab.activeQuoteId != null))
    ) {
      res.status(409).json({
        error: "This bundle and its nested slabs are not synchronized at Den 1.0.2; reconcile them before moving.",
      });
      return;
    }
    if (bundle.movementStage === 7 && container?.supplierInvoiceId != null) {
      const [order] = await db
        .select()
        .from(supplierInvoicesTable)
        .where(eq(supplierInvoicesTable.id, container.supplierInvoiceId));
      if (!order || order.movementStage !== 7) {
        res.status(409).json({
          error: "The parent supplier order is not synchronized at Den 1.0.2; reconcile it before moving this bundle.",
        });
        return;
      }
    }

    const nextDef = getStageDef(nextStage);
    const zoneCounts = await getFacilityZoneCounts(
      getTenantOrgId(req),
      req.tenant?.organizationName,
    );
    const stageZoneCount = nextDef.phase === 2 ? zoneCounts.wh2ZoneCount : zoneCounts.wh1ZoneCount;
    const den = resolveDenForStage(nextStage, {
      whLocationId: body.data.whLocationId ?? bundle.whLocationId ?? 1,
      whSlot: body.data.whSlot ?? bundle.whSlot ?? 0,
      bundleRef: bundle.qbrBundleId,
      zoneCount: stageZoneCount,
    });

    if (nextStage === 8) {
      const [occupiedBundle] = await db
        .select({ id: bundlesTable.id })
        .from(bundlesTable)
        .where(
          and(
            eq(bundlesTable.status, 1),
            eq(bundlesTable.denCode, den.denCode),
            ne(bundlesTable.id, bundle.id),
          ),
        )
        .limit(1);
      const [occupiedSlab] = await db
        .select({ id: slabsTable.id })
        .from(slabsTable)
        .where(
          and(
            eq(slabsTable.status, 1),
            eq(slabsTable.denCode, den.denCode),
            ne(slabsTable.bundleId, bundle.id),
          ),
        )
        .limit(1);
      if (occupiedBundle || occupiedSlab) {
        res.status(409).json({
          error: `Den ${den.denCode} is already occupied. Choose an empty HOU Storage Den.`,
        });
        return;
      }
    }

    const [updated] = await db
      .update(bundlesTable)
      .set({
        movementStage: nextStage,
        whId: den.whId,
        whLocationId: den.whLocationId,
        whSlot: den.whSlot,
        denCode: den.denCode,
        ...(body.data.supplierBundleCode ? { supplierBundleCode: body.data.supplierBundleCode } : {}),
        ...(body.data.supplierBlockCode ? { supplierBlockCode: body.data.supplierBlockCode } : {}),
      })
      .where(eq(bundlesTable.id, bundle.id))
      .returning();

    const [bs] = container
      ? await db.select().from(birthstonesTable).where(eq(birthstonesTable.id, container.birthstoneId))
      : [undefined];

    for (const s of bundleSlabs) {
      if (s.movementStage === bundle.movementStage && s.activeQuoteId == null) {
        const sDen = resolveDenForStage(nextStage, {
          whLocationId: body.data.whLocationId ?? s.whLocationId ?? 1,
          whSlot: body.data.whSlot ?? (s.slabSeq - 1) % 10,
          bundleRef: updated!.qbrBundleId,
          zoneCount: stageZoneCount,
        });
        const autoPrice =
          nextStage === 13 && s.salesQuotePrice == null
            ? body.data.salesQuotePrice ?? Math.round((bs?.defaultPricePerSqFt ?? 95) * s.sqFt)
            : body.data.salesQuotePrice ?? s.salesQuotePrice;
        await db
          .update(slabsTable)
          .set({
            movementStage: nextStage,
            whId: sDen.whId,
            whLocationId: sDen.whLocationId,
            whSlot: sDen.whSlot,
            denCode: sDen.denCode,
            originalDenCode: nextStage === 15 ? sDen.denCode : s.originalDenCode,
            slabSetRetailPrice: autoPrice,
          })
          .where(eq(slabsTable.id, s.id));
      }
    }

    await recordMemo({
      entityType: "bundle",
      entityId: bundle.id,
      entityRef: bundle.qbrBundleId,
      fromDen: bundle.denCode,
      toDen: den.denCode,
      fromStage: bundle.movementStage,
      toStage: nextStage,
      eventLabel: nextDef.warehouseEvent,
      performedBy: body.data.performedBy,
      notes: body.data.notes ?? null,
    });

    res.json({
      id: updated!.id,
      containerId: updated!.containerId,
      bundleSeq: updated!.bundleSeq,
      qbrBundleId: updated!.qbrBundleId,
      qbrLeftRef: updated!.qbrLeftRef,
      birthstoneCode: bs?.birthstoneCode ?? "",
      supplierBundleCode: updated!.supplierBundleCode ?? null,
      supplierBlockCode: updated!.supplierBlockCode ?? null,
      whId: updated!.whId,
      denCode: updated!.denCode,
      movementStage: updated!.movementStage,
      stageLabel: nextDef.warehouseEvent,
      status: updated!.status,
      slabCount: bundleSlabs.length,
    });
  } catch (err) {
    next(err);
  }
});

// --- SLABS ---

router.get("/slabs", async (req, res, next) => {
  try {
    const parsed = ListSlabsQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const orgId = req.tenant!.organizationId;
    const [slabs, birthstones, quotes] = await Promise.all([
      db
        .select()
        .from(slabsTable)
        .where(and(eq(slabsTable.organizationId, orgId), eq(slabsTable.status, 1))),
      db.select().from(birthstonesTable).where(eq(birthstonesTable.organizationId, orgId)),
      db.select().from(salesQuotesTable).where(eq(salesQuotesTable.organizationId, orgId)),
    ]);

    const bsMap = new Map(birthstones.map((b) => [b.id, b]));
    const quoteMap = new Map(quotes.map((q) => [q.id, q]));
    const bundleIds = [...new Set(slabs.map((slab) => slab.bundleId))];
    const bundles =
      bundleIds.length > 0
        ? await db.select().from(bundlesTable).where(inArray(bundlesTable.id, bundleIds))
        : [];
    const bundleMap = new Map(bundles.map((bundle) => [bundle.id, bundle]));

    let result = await Promise.all(slabs.map((s) => formatSlab(s, bsMap, quoteMap, bundleMap)));

    if (parsed.data.warehouseId !== undefined) {
      result = result.filter((s) => s.whId === parsed.data.warehouseId);
    }
    if (parsed.data.bundleId !== undefined) {
      result = result.filter((s) => s.bundleId === parsed.data.bundleId);
    }
    if (parsed.data.availableForQuote) {
      result = result.filter((s) => s.movementStage === 15 && s.activeQuoteId == null);
    }
    if (parsed.data.search) {
      const q = parsed.data.search.toLowerCase();
      result = result.filter(
        (s) =>
          s.qbrSlabId.toLowerCase().includes(q) ||
          s.qbrRightRef.toLowerCase().includes(q) ||
          s.birthstoneCode.toLowerCase().includes(q) ||
          s.speciesName.toLowerCase().includes(q) ||
          s.denCode.toLowerCase().includes(q),
      );
    }

    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get("/slabs/:id", async (req, res, next) => {
  try {
    const params = GetSlabParams.safeParse({ id: Number(req.params.id) });
    if (!params.success) {
      res.status(400).json({ error: "Invalid slab ID" });
      return;
    }

    const [slab] = await db.select().from(slabsTable).where(eq(slabsTable.id, params.data.id));
    if (!slab) {
      res.status(404).json({ error: "Slab not found" });
      return;
    }

    const memos = await db
      .select()
      .from(movementMemosTable)
      .where(
        and(eq(movementMemosTable.entityType, "slab"), eq(movementMemosTable.entityId, slab.id)),
      )
      .orderBy(desc(movementMemosTable.version), desc(movementMemosTable.id));

    const formatted = await formatSlab(slab);
    const nextStage =
      slab.movementStage < 20 ? getStageDef(slab.movementStage + 1) : null;

    res.json({
      slab: formatted,
      movementMemos: memos.map(mapMemoRow),
      nextStage,
      canRollback: slab.movementStage > -2 && slab.activeQuoteId == null,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/slabs/:id/advance", async (req, res, next) => {
  try {
    const params = AdvanceSlabStageParams.safeParse({ id: Number(req.params.id) });
    const body = AdvanceSlabStageBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: "Invalid slab advance payload" });
      return;
    }

    const [slab] = await db.select().from(slabsTable).where(eq(slabsTable.id, params.data.id));
    if (!slab) {
      res.status(404).json({ error: "Slab not found" });
      return;
    }
    if (slab.movementStage >= 5 && slab.movementStage < 8) {
      res.status(400).json({
        error: "This slab is still nested in a material order. Advance the full order from the Warehouse drawer after the required review or unpack step.",
      });
      return;
    }
    const requestedTarget = body.data.targetStage;
    const isManualTcfSlabMove =
      (requestedTarget === 14 || requestedTarget === 15) &&
      slab.movementStage >= 14 &&
      slab.movementStage <= 18;

    if (isManualTcfSlabMove && requestedTarget === 15 && (body.data.whLocationId == null || body.data.whSlot == null)) {
      res.status(400).json({
        error: "Choose a destination TCF Showroom Den (2.1.0–2.10.9) before moving this slab.",
      });
      return;
    }
    if (!isManualTcfSlabMove && slab.movementStage >= 15 && slab.activeQuoteId == null) {
      res.status(400).json({
        error: "Slab is in Showroom Den 2.(1-10).(0-9). Attach it to a Sales Quote to advance into stages 16–20.",
      });
      return;
    }
    if (slab.movementStage >= 20) {
      res.status(400).json({ error: "Slab is already at final stage 3.0.1 (CLOSED)." });
      return;
    }

    const nextStage = isManualTcfSlabMove ? requestedTarget : slab.movementStage + 1;
    const nextDef = getStageDef(nextStage);
    const [bs] = await db
      .select()
      .from(birthstonesTable)
      .where(eq(birthstonesTable.id, slab.birthstoneId));

    const slabZoneCounts = await getFacilityZoneCounts(
      getTenantOrgId(req),
      req.tenant?.organizationName,
    );
    const den = resolveDenForStage(nextStage, {
      whLocationId: body.data.whLocationId ?? slab.whLocationId ?? 1,
      whSlot: body.data.whSlot ?? slab.whSlot ?? (slab.slabSeq - 1) % 10,
      bundleRef: `B${slab.bundleId}`,
      zoneCount: nextDef.phase === 2 ? slabZoneCounts.wh2ZoneCount : slabZoneCounts.wh1ZoneCount,
    });

    if (nextStage === 15) {
      const [occupiedSlab] = await db
        .select({ id: slabsTable.id })
        .from(slabsTable)
        .where(
          and(
            eq(slabsTable.status, 1),
            eq(slabsTable.denCode, den.denCode),
            ne(slabsTable.id, slab.id),
          ),
        )
        .limit(1);
      if (occupiedSlab) {
        res.status(409).json({
          error: `Den ${den.denCode} is already occupied. Choose an empty TCF Showroom Den.`,
        });
        return;
      }
    }

    const nextPrice =
      body.data.salesQuotePrice !== undefined
        ? body.data.salesQuotePrice
        : nextStage === 13 && slab.salesQuotePrice == null
          ? Math.round((bs?.defaultPricePerSqFt ?? 95) * slab.sqFt)
          : slab.salesQuotePrice;

    const [updated] = await db
      .update(slabsTable)
      .set({
        movementStage: nextStage,
        whId: den.whId,
        whLocationId: den.whLocationId,
        whSlot: den.whSlot,
        denCode: den.denCode,
        originalDenCode: nextStage === 15 ? den.denCode : slab.originalDenCode,
        slabSetRetailPrice: nextPrice,
      })
      .where(eq(slabsTable.id, slab.id))
      .returning();

    await recordMemo({
      entityType: "slab",
      entityId: slab.id,
      entityRef: slab.qbrSlabId,
      fromDen: slab.denCode,
      toDen: den.denCode,
      fromStage: slab.movementStage,
      toStage: nextStage,
      eventLabel: nextDef.warehouseEvent,
      performedBy: body.data.performedBy,
      notes: body.data.notes ?? null,
    });

    res.json(await formatSlab(updated!));
  } catch (err) {
    next(err);
  }
});

router.post("/slabs/:id/rollback", async (req, res, next) => {
  try {
    const params = RollbackSlabStageParams.safeParse({ id: Number(req.params.id) });
    const body = RollbackSlabStageBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: "Invalid rollback payload. Manager approval and reason are required." });
      return;
    }

    const [slab] = await db.select().from(slabsTable).where(eq(slabsTable.id, params.data.id));
    if (!slab) {
      res.status(404).json({ error: "Slab not found" });
      return;
    }
    if (slab.movementStage <= -2) {
      res.status(400).json({ error: "Slab is already at the initial stage (0.0.0)." });
      return;
    }
    if (slab.activeQuoteId != null) {
      res.status(400).json({
        error: "Cannot roll back a slab locked by an active Quote/Invoice. Cancel or close the quote instead.",
      });
      return;
    }

    const prevStage = slab.movementStage - 1;
    const prevDef = getStageDef(prevStage);
    const rbZoneCounts = await getFacilityZoneCounts(
      getTenantOrgId(req),
      req.tenant?.organizationName,
    );
    const den = resolveDenForStage(prevStage, {
      whLocationId: slab.whLocationId ?? 1,
      whSlot: slab.whSlot ?? 0,
      bundleRef: `B${slab.bundleId}`,
      zoneCount: prevDef.phase === 2 ? rbZoneCounts.wh2ZoneCount : rbZoneCounts.wh1ZoneCount,
    });

    const [updated] = await db
      .update(slabsTable)
      .set({
        movementStage: prevStage,
        whId: den.whId,
        whLocationId: den.whLocationId,
        whSlot: den.whSlot,
        denCode: den.denCode,
      })
      .where(eq(slabsTable.id, slab.id))
      .returning();

    await recordMemo({
      entityType: "slab",
      entityId: slab.id,
      entityRef: slab.qbrSlabId,
      fromDen: slab.denCode,
      toDen: den.denCode,
      fromStage: slab.movementStage,
      toStage: prevStage,
      eventLabel: `ROLLBACK → ${prevDef.warehouseEvent}`,
      performedBy: body.data.performedBy,
      managerApprovedBy: body.data.managerApprovedBy,
      isRollback: true,
      notes: body.data.reason,
    });

    res.json(await formatSlab(updated!));
  } catch (err) {
    next(err);
  }
});

// --- MOVEMENT MEMOS ---

router.get("/movements", async (req, res, next) => {
  try {
    const parsed = ListMovementMemosQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const orgId = req.tenant!.organizationId;
    const limit = parsed.data.limit ?? 50;
    const rows = parsed.data.slabId
      ? await db
          .select()
          .from(movementMemosTable)
          .where(
            and(
              eq(movementMemosTable.organizationId, orgId),
              eq(movementMemosTable.entityType, "slab"),
              eq(movementMemosTable.entityId, parsed.data.slabId),
            ),
          )
          .orderBy(desc(movementMemosTable.createdAt), desc(movementMemosTable.id))
          .limit(limit)
      : await db
          .select()
          .from(movementMemosTable)
          .where(eq(movementMemosTable.organizationId, orgId))
          .orderBy(desc(movementMemosTable.createdAt), desc(movementMemosTable.id))
          .limit(limit);

    res.json(rows.map(mapMemoRow));
  } catch (err) {
    next(err);
  }
});

export default router;
