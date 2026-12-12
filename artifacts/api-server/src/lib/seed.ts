import { count } from "drizzle-orm";
import {
  db,
  birthstonesTable,
  containersTable,
  bundlesTable,
  slabsTable,
  movementMemosTable,
  salesQuotesTable,
  quoteLineItemsTable,
  systemUsersTable,
  deletionRequestsTable,
  withTrustedRlsTransaction,
} from "@workspace/db";
import {
  buildMaterialCode,
  buildMaterialOrderCode,
  buildMaterialOrderId,
  buildBundleQbr,
  buildSlabQbr,
  buildQuoteCode,
  buildInvoiceCode,
  buildTransactionId,
} from "./nqt-standards";
import { logger } from "./logger";

export async function seedDatabaseIfEmpty() {
  await withTrustedRlsTransaction(() => seedDatabaseIfEmptyInTransaction());
}

async function seedDatabaseIfEmptyInTransaction() {
  const [{ value: userCount }] = await db.select({ value: count() }).from(systemUsersTable);
  if (userCount > 0) {
    return;
  }

  logger.info("Seeding etch database with TCF Foundational Standards data...");

  // 1. System Users following (TEAM)_(INITIALS)_(ROLE)
  await db.insert(systemUsersTable).values([
    {
      userCode: "SALES_SB_DIR",
      fullName: "Stacy Bradford",
      team: "SALES",
      initials: "SB",
      role: "DIR",
      canApproveDeletionKey: "none",
    },
    {
      userCode: "WH_JM_LEAD",
      fullName: "Javier Morales",
      team: "WH",
      initials: "JM",
      role: "LEAD",
      canApproveDeletionKey: "none",
    },
    {
      userCode: "OPS_KD_MGR",
      fullName: "Kendra Davis",
      team: "OPS",
      initials: "KD",
      role: "MGR",
      canApproveDeletionKey: "none",
    },
    {
      userCode: "FIN_AR_ADM",
      fullName: "Avery Reyes",
      team: "FIN",
      initials: "AR",
      role: "ADM",
      canApproveDeletionKey: "finance_admin",
    },
    {
      userCode: "EXEC_TC_OWN",
      fullName: "Travis Caldwell",
      team: "EXEC",
      initials: "TC",
      role: "OWN",
      canApproveDeletionKey: "owner",
    },
  ]);

  // 2. Birthstones
  const birthstones = await db
    .insert(birthstonesTable)
    .values([
      {
        supplierId: "TGM",
        supplierName: "Terra Granite & Marble Brazil",
        stoneClassId: "QTE",
        stoneClassName: "Quartzite",
        stoneSpeciesId: "TAJ",
        stoneSpeciesName: "Taj Mahal",
        stoneFinishId: "LTH",
        stoneFinishName: "Leathered",
        birthstoneCode: buildMaterialOrderCode("TGM", buildMaterialCode("QTE", "TAJ", "LTH")),
        defaultPricePerSqFt: 118,
      },
      {
        supplierId: "TGM",
        supplierName: "Terra Granite & Marble Brazil",
        stoneClassId: "GRA",
        stoneClassName: "Granite",
        stoneSpeciesId: "BEL",
        stoneSpeciesName: "Bellagio",
        stoneFinishId: "POL",
        stoneFinishName: "Polished",
        birthstoneCode: buildMaterialOrderCode("TGM", buildMaterialCode("GRA", "BEL", "POL")),
        defaultPricePerSqFt: 84,
      },
      {
        supplierId: "VEX",
        supplierName: "Vitoria Exotics Stone",
        stoneClassId: "QTE",
        stoneClassName: "Quartzite",
        stoneSpeciesId: "MAS",
        stoneSpeciesName: "Maestro",
        stoneFinishId: "RIV",
        stoneFinishName: "River Washed",
        birthstoneCode: buildMaterialOrderCode("VEX", buildMaterialCode("QTE", "MAS", "RIV")),
        defaultPricePerSqFt: 132,
      },
      {
        supplierId: "ITL",
        supplierName: "Carrara Pietra Italia",
        stoneClassId: "MRB",
        stoneClassName: "Marble",
        stoneSpeciesId: "CVI",
        stoneSpeciesName: "Calacatta Viola",
        stoneFinishId: "HON",
        stoneFinishName: "Honed",
        birthstoneCode: buildMaterialOrderCode("ITL", buildMaterialCode("MRB", "CVI", "HON")),
        defaultPricePerSqFt: 165,
      },
    ])
    .returning();

  const taj = birthstones[0]!;
  const bel = birthstones[1]!;
  const mas = birthstones[2]!;
  const cvi = birthstones[3]!;
  const tajMaterialOrderId = buildMaterialOrderId(126, 1, taj.birthstoneCode);
  const belMaterialOrderId = buildMaterialOrderId(126, 1, bel.birthstoneCode);
  const masMaterialOrderId = buildMaterialOrderId(126, 1, mas.birthstoneCode);
  const cviMaterialOrderId = buildMaterialOrderId(126, 1, cvi.birthstoneCode);

  // 3. Containers across the lifecycle:
  // Container 1: TCF Showroom (Taj Mahal Quartzite Leathered) - slabs available in 2.(1-10).(0-9), plus quoted & sold
  // Container 2: Houston Warehouse (Bellagio Granite Polished) - in HOU Dens 1.2.x & 1.0.2
  // Container 3: International Transit (Maestro Quartzite River Washed) - Customs Processing 0.0.4
  // Container 4: TCF Showroom (Calacatta Viola Marble Honed) - available in 2.3.x
  const [c1, c2, c3, c4] = await db
    .insert(containersTable)
    .values([
      {
        containerNumber: "TCF26-041",
        vendorInvoiceNumber: "TGM-BR-8841",
        birthstoneId: taj.id,
        qbrContainerId: tajMaterialOrderId,
        whId: 2,
        denCode: "2.1.0",
        movementStage: 15,
        etaDate: "2026-11-18",
        status: 1,
      },
      {
        containerNumber: "TCF26-042",
        vendorInvoiceNumber: "TGM-BR-8895",
        birthstoneId: bel.id,
        qbrContainerId: belMaterialOrderId,
        whId: 1,
        denCode: "1.2.1",
        movementStage: 8,
        etaDate: "2026-12-02",
        status: 1,
      },
      {
        containerNumber: "TCF26-043",
        vendorInvoiceNumber: "VEX-2026-312",
        birthstoneId: mas.id,
        qbrContainerId: masMaterialOrderId,
        whId: 0,
        denCode: "0.0.4",
        movementStage: 2,
        etaDate: "2026-12-19",
        status: 1,
      },
      {
        containerNumber: "TCF26-044",
        vendorInvoiceNumber: "ITL-CAR-559",
        birthstoneId: cvi.id,
        qbrContainerId: cviMaterialOrderId,
        whId: 2,
        denCode: "2.3.0",
        movementStage: 15,
        etaDate: "2026-11-26",
        status: 1,
      },
    ])
    .returning();

  // 4. Bundles
  const b1Qbr = buildBundleQbr(c1!.containerNumber, tajMaterialOrderId, 1);
  const b2Qbr = buildBundleQbr(c2!.containerNumber, belMaterialOrderId, 1);
  const b3Qbr = buildBundleQbr(c3!.containerNumber, masMaterialOrderId, 1);
  const b4Qbr = buildBundleQbr(c4!.containerNumber, cviMaterialOrderId, 1);

  const [b1, b2, b3, b4] = await db
    .insert(bundlesTable)
    .values([
      {
        containerId: c1!.id,
        bundleSeq: 1,
        qbrBundleId: b1Qbr.qbrBundleId,
        qbrLeftRef: b1Qbr.qbrLeftRef,
        supplierBundleCode: "BR-4101",
        supplierBlockCode: "BLK-902",
        whId: 2,
        whLocationId: 1,
        whSlot: 0,
        denCode: "2.1.0",
        movementStage: 15,
        status: 1,
      },
      {
        containerId: c2!.id,
        bundleSeq: 1,
        qbrBundleId: b2Qbr.qbrBundleId,
        qbrLeftRef: b2Qbr.qbrLeftRef,
        supplierBundleCode: "BR-4209",
        supplierBlockCode: "BLK-918",
        whId: 1,
        whLocationId: 2,
        whSlot: 1,
        denCode: "1.2.1",
        movementStage: 8,
        status: 1,
      },
      {
        containerId: c3!.id,
        bundleSeq: 1,
        qbrBundleId: b3Qbr.qbrBundleId,
        qbrLeftRef: b3Qbr.qbrLeftRef,
        supplierBundleCode: null,
        supplierBlockCode: null,
        whId: 0,
        whLocationId: null,
        whSlot: null,
        denCode: "0.0.4",
        movementStage: 2,
        status: 1,
      },
      {
        containerId: c4!.id,
        bundleSeq: 1,
        qbrBundleId: b4Qbr.qbrBundleId,
        qbrLeftRef: b4Qbr.qbrLeftRef,
        supplierBundleCode: "IT-8802",
        supplierBlockCode: "CAR-114",
        whId: 2,
        whLocationId: 3,
        whSlot: 0,
        denCode: "2.3.0",
        movementStage: 15,
        status: 1,
      },
    ])
    .returning();

  // 5. Slabs
  const now = new Date();
  const sentQuoteCode = buildQuoteCode("SB", 1, now);
  const paidQuoteCode = buildQuoteCode("SB", 2, now);
  const paidInvoiceCode = buildInvoiceCode("SB", 1, now);
  const paidTxId = buildTransactionId(paidInvoiceCode, now);

  // Create two seeded quotes first so slabs can reference them
  const [sentQuote, paidQuote] = await db
    .insert(salesQuotesTable)
    .values([
      {
        quoteCode: sentQuoteCode,
        invoiceCode: null,
        transactionId: null,
        clientName: "Highland Park Custom Homes",
        clientEmail: "purchasing@hpcustomhomes.com",
        clientPhone: "(214) 555-0182",
        employeeInitials: "SB",
        salesRepUserId: "SALES_SB_DIR",
        stage: 1,
        subtotal: 7277,
        discountTotal: 277,
        totalAmount: 7000,
        status: 1,
      },
      {
        quoteCode: paidQuoteCode,
        invoiceCode: paidInvoiceCode,
        transactionId: paidTxId,
        clientName: "River Oaks Kitchen Studio",
        clientEmail: "orders@riveroakskitchens.com",
        clientPhone: "(713) 555-0144",
        employeeInitials: "SB",
        salesRepUserId: "SALES_SB_DIR",
        stage: 4,
        subtotal: 10175,
        discountTotal: 0,
        totalAmount: 10175,
        status: 1,
        paidAt: now,
      },
    ])
    .returning();

  const slabValues = [
    // Taj Mahal slabs in TCF Showroom (available in 2.1.0, 2.1.1, 2.1.2)
    ...[1, 2, 3].map((seq) => {
      const q = buildSlabQbr(c1!.containerNumber, tajMaterialOrderId, 1, seq);
      return {
        bundleId: b1!.id,
        containerId: c1!.id,
        birthstoneId: taj.id,
        slabSeq: seq,
        qbrSlabId: q.qbrSlabId,
        qbrRightRef: q.qbrRightRef,
        slabWidth: 124,
        slabHeight: 74,
        slabSqft: 63.72,
        slabSetRetailPrice: 7520,
        whId: 2,
        whLocationId: 1,
        whSlot: seq - 1,
        denCode: `2.1.${seq - 1}`,
        originalDenCode: `2.1.${seq - 1}`,
        movementStage: 15,
        activeQuoteId: null,
        status: 1,
      };
    }),
    // Taj Mahal slab 4: held by active Sent Quote in 2.0.4.<quoteCode>
    (() => {
      const q = buildSlabQbr(c1!.containerNumber, tajMaterialOrderId, 1, 4);
      return {
        bundleId: b1!.id,
        containerId: c1!.id,
        birthstoneId: taj.id,
        slabSeq: 4,
        qbrSlabId: q.qbrSlabId,
        qbrRightRef: q.qbrRightRef,
        slabWidth: 120,
        slabHeight: 74,
        slabSqft: 61.67,
        slabSetRetailPrice: 7277,
        whId: 2,
        whLocationId: 0,
        whSlot: 4,
        denCode: `2.0.4.${sentQuoteCode}`,
        originalDenCode: "2.1.3",
        movementStage: 16,
        activeQuoteId: sentQuote!.id,
        status: 1,
      };
    })(),
    // Bellagio Granite slabs in Houston Warehouse (1.2.1, 1.2.2)
    ...[1, 2].map((seq) => {
      const q = buildSlabQbr(c2!.containerNumber, belMaterialOrderId, 1, seq);
      return {
        bundleId: b2!.id,
        containerId: c2!.id,
        birthstoneId: bel.id,
        slabSeq: seq,
        qbrSlabId: q.qbrSlabId,
        qbrRightRef: q.qbrRightRef,
        slabWidth: 118,
        slabHeight: 72,
        slabSqft: 59,
        slabSetRetailPrice: null,
        whId: 1,
        whLocationId: 2,
        whSlot: seq,
        denCode: `1.2.${seq}`,
        originalDenCode: null,
        movementStage: 8,
        activeQuoteId: null,
        status: 1,
      };
    }),
    // Maestro Quartzite slabs in International Transit (0.0.4 Customs)
    ...[1, 2].map((seq) => {
      const q = buildSlabQbr(c3!.containerNumber, masMaterialOrderId, 1, seq);
      return {
        bundleId: b3!.id,
        containerId: c3!.id,
        birthstoneId: mas.id,
        slabSeq: seq,
        qbrSlabId: q.qbrSlabId,
        qbrRightRef: q.qbrRightRef,
        slabWidth: 122,
        slabHeight: 75,
        slabSqft: 63.54,
        slabSetRetailPrice: null,
        whId: 0,
        whLocationId: null,
        whSlot: null,
        denCode: "0.0.4",
        originalDenCode: null,
        movementStage: 2,
        activeQuoteId: null,
        status: 1,
      };
    }),
    // Calacatta Viola slabs in TCF Showroom (available in 2.3.0, 2.3.1)
    ...[1, 2].map((seq) => {
      const q = buildSlabQbr(c4!.containerNumber, cviMaterialOrderId, 1, seq);
      return {
        bundleId: b4!.id,
        containerId: c4!.id,
        birthstoneId: cvi.id,
        slabSeq: seq,
        qbrSlabId: q.qbrSlabId,
        qbrRightRef: q.qbrRightRef,
        slabWidth: 116,
        slabHeight: 74,
        slabSqft: 59.61,
        slabSetRetailPrice: 9835,
        whId: 2,
        whLocationId: 3,
        whSlot: seq - 1,
        denCode: `2.3.${seq - 1}`,
        originalDenCode: `2.3.${seq - 1}`,
        movementStage: 15,
        activeQuoteId: null,
        status: 1,
      };
    }),
    // Calacatta Viola slab 3: Paid in full (3.0.0)
    (() => {
      const q = buildSlabQbr(c4!.containerNumber, cviMaterialOrderId, 1, 3);
      return {
        bundleId: b4!.id,
        containerId: c4!.id,
        birthstoneId: cvi.id,
        slabSeq: 3,
        qbrSlabId: q.qbrSlabId,
        qbrRightRef: q.qbrRightRef,
        slabWidth: 120,
        slabHeight: 74,
        slabSqft: 61.67,
        slabSetRetailPrice: 10175,
        whId: 3,
        whLocationId: null,
        whSlot: null,
        denCode: "3.0.0",
        originalDenCode: "2.3.2",
        movementStage: 19,
        activeQuoteId: paidQuote!.id,
        status: 1,
      };
    })(),
  ];

  const insertedSlabs = await db.insert(slabsTable).values(slabValues).returning();
  const quotedSlab = insertedSlabs[3]!;
  const soldSlab = insertedSlabs[10]!;

  // 6. Quote Line Items (Odd = Inventory, Even = Sales Metadata)
  await db.insert(quoteLineItemsTable).values([
    {
      quoteId: sentQuote!.id,
      lineNumber: 1,
      lineType: "inventory",
      slabId: quotedSlab.id,
      description: `Taj Mahal Quartzite Leathered (${quotedSlab.qbrSlabId}) — 61.67 sq ft`,
      amount: 7277,
    },
    {
      quoteId: sentQuote!.id,
      lineNumber: 2,
      lineType: "sales_metadata",
      slabId: null,
      description: "Trade Builder Courtesy Discount",
      amount: -277,
    },
    {
      quoteId: paidQuote!.id,
      lineNumber: 1,
      lineType: "inventory",
      slabId: soldSlab.id,
      description: `Calacatta Viola Marble Honed (${soldSlab.qbrSlabId}) — 61.67 sq ft`,
      amount: 10175,
    },
  ]);

  // 7. Seed Movement Memos (QA Chain of Custody)
  await db.insert(movementMemosTable).values([
    {
      entityType: "slab",
      entityId: insertedSlabs[0]!.id,
      entityRef: insertedSlabs[0]!.qbrSlabId,
      version: 1,
      fromDen: "2.0.2",
      toDen: "2.1.0",
      fromStage: 14,
      toStage: 15,
      eventLabel: "TCF-LOCATION: Slotted into Showroom Den 2.1.0",
      performedBy: "WH_JM_LEAD",
      isRollback: false,
      qaConfirmed: true,
      notes: "QA inspected leathered finish; no fissures.",
    },
    {
      entityType: "slab",
      entityId: quotedSlab.id,
      entityRef: quotedSlab.qbrSlabId,
      version: 1,
      fromDen: "2.1.3",
      toDen: "2.0.2",
      fromStage: 15,
      toStage: 14,
      eventLabel: "Open Sales Draft: Locked for Highland Park Custom Homes",
      performedBy: "SALES_SB_DIR",
      isRollback: false,
      qaConfirmed: true,
      notes: "Reserved in Quote Builder.",
    },
    {
      entityType: "slab",
      entityId: quotedSlab.id,
      entityRef: quotedSlab.qbrSlabId,
      version: 2,
      fromDen: "2.0.2",
      toDen: `2.0.4.${sentQuoteCode}`,
      fromStage: 14,
      toStage: 16,
      eventLabel: `Sales Quote ${sentQuoteCode} emailed to client`,
      performedBy: "SALES_SB_DIR",
      isRollback: false,
      qaConfirmed: true,
      notes: "Moved to dynamic quote hold-out Den.",
    },
    {
      entityType: "slab",
      entityId: soldSlab.id,
      entityRef: soldSlab.qbrSlabId,
      version: 1,
      fromDen: `2.0.5.${paidInvoiceCode}`,
      toDen: "3.0.0",
      fromStage: 17,
      toStage: 19,
      eventLabel: `SOLD: Paid in full via Square (${paidTxId})`,
      performedBy: "FIN_AR_ADM",
      isRollback: false,
      qaConfirmed: true,
      notes: "Client Packing List issued. 2-day return window active.",
    },
    {
      entityType: "container",
      entityId: c3!.id,
      entityRef: c3!.containerNumber,
      version: 1,
      fromDen: "0.0.3",
      toDen: "0.0.4",
      fromStage: 1,
      toStage: 2,
      eventLabel: "Customs Processing at the Port of Unloading",
      performedBy: "OPS_KD_MGR",
      isRollback: false,
      qaConfirmed: true,
      notes: "Port of Houston customs manifest submitted.",
    },
  ]);

  // 8. Seed one example pending 2-key deletion request (demonstrating governance safeguard)
  // Soft-delete an unused sample? Better: leave all active slabs clean and don't break active inventory,
  // or mark slab 2 of Bellagio? No, keep all seeded inventory active (status = 1) so the user can test
  // requesting a -1 soft delete themselves cleanly.
  const _unused = deletionRequestsTable;
  void _unused;

  logger.info("etch database seeded successfully.");
}
