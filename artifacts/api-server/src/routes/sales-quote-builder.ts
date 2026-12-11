import { Router, type IRouter } from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  db,
  birthstonesTable,
  clientsTable,
  movementMemosTable,
  paymentTransactionsTable,
  quoteLineItemsTable,
  salesQuotesTable,
  slabsTable,
  systemUsersTable,
} from "@workspace/db";
import {
  QUOTE_STAGE_LABELS,
  buildQuoteCode,
  deriveThreeLetterInitials,
  extractInitialsFromUserCode,
  formatMmDdYyyy,
  resolveDenForStage,
} from "../lib/nqt-standards";
import { sendSalesQuoteEmail, type QuoteEmailResult } from "../lib/gmail-sender";
import { getOrCreateAppSettings, loadDecryptedPaymentProvider } from "./settings";
import { PAYMENT_PROVIDER_REGISTRY } from "../lib/payment-providers";
import { getFacilityZoneCounts } from "../lib/facilities";

const router: IRouter = Router();

const SHOWROOM_DEN_PATTERN = /^2\.([1-9]|10)\.[0-9]$/;

export function computeQuotePricing(input: {
  subtotal: number;
  discountMode?: "amount" | "percent";
  discountValue?: number;
  salesTaxRatePercent: number;
  paymentProcessingFeePercent: number;
}) {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const subtotal = round2(Math.max(0, input.subtotal));
  const mode = input.discountMode === "percent" ? "percent" : "amount";
  const rawVal = Number.isFinite(input.discountValue) ? Math.max(0, Number(input.discountValue)) : 0;

  const discountPercent = mode === "percent" ? Math.min(100, rawVal) : null;
  const discountAmount =
    mode === "percent"
      ? round2(subtotal * (discountPercent! / 100))
      : round2(Math.min(subtotal, rawVal));

  const taxableSubtotal = round2(Math.max(0, subtotal - discountAmount));
  const salesTaxRatePercent = Math.max(0, input.salesTaxRatePercent);
  const paymentProcessingFeePercent = Math.max(0, input.paymentProcessingFeePercent);

  const salesTaxAmount = round2(taxableSubtotal * (salesTaxRatePercent / 100));
  const cashTotal = round2(taxableSubtotal + salesTaxAmount);
  const processingFeeAmount = round2(cashTotal * (paymentProcessingFeePercent / 100));
  const totalAmount = round2(cashTotal + processingFeeAmount);

  return {
    subtotal,
    discountMode: mode,
    discountPercent,
    discountAmount,
    taxableSubtotal,
    salesTaxRatePercent,
    salesTaxAmount,
    cashTotal,
    paymentProcessingFeePercent,
    processingFeeAmount,
    totalAmount,
  };
}

export function parseShowroomDen(denCode: string | null | undefined): {
  denCode: string;
  whLocationId: number;
  whSlot: number;
} {
  if (denCode && SHOWROOM_DEN_PATTERN.test(denCode)) {
    const [, loc, slot] = denCode.split(".").map(Number);
    return { denCode, whLocationId: loc!, whSlot: slot! };
  }
  return { denCode: "2.1.0", whLocationId: 1, whSlot: 0 };
}

export function nextQuoteSequenceForRepDate(
  existingQuoteCodes: string[],
  initials: string,
  date = new Date(),
): number {
  const prefix = `${deriveThreeLetterInitials(initials)}${formatMmDdYyyy(date)}`;
  let maxSeq = 0;
  for (const code of existingQuoteCodes) {
    if (code.startsWith(prefix)) {
      const tail = Number(code.slice(prefix.length));
      if (Number.isInteger(tail) && tail > maxSeq) {
        maxSeq = tail;
      }
    }
  }
  return maxSeq + 1;
}

async function resolveRepProfile(salesRepUserId: string, organizationId: number) {
  const [user] = await db
    .select()
    .from(systemUsersTable)
    .where(
      and(
        eq(systemUsersTable.organizationId, organizationId),
        eq(systemUsersTable.userCode, salesRepUserId),
      ),
    );
  const fullName = user?.fullName ?? salesRepUserId;
  const initials = user
    ? deriveThreeLetterInitials(user.initials, user.fullName)
    : extractInitialsFromUserCode(salesRepUserId);
  return { fullName, initials };
}

async function recordSlabMemo(input: {
  organizationId: number;
  slabId: number;
  slabRef: string;
  fromDen: string;
  toDen: string;
  fromStage: number;
  toStage: number;
  eventLabel: string;
  performedBy: string;
  notes?: string | null;
}) {
  const existing = await db
    .select({ id: movementMemosTable.id })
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
    version: existing.length + 1,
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

async function recalculateTotals(quoteId: number, organizationId: number) {
  const items = await db
    .select()
    .from(quoteLineItemsTable)
    .where(
      and(
        eq(quoteLineItemsTable.quoteId, quoteId),
        eq(quoteLineItemsTable.organizationId, organizationId),
      ),
    );

  let subtotal = 0;
  let discountTotal = 0;
  for (const item of items) {
    if (item.lineType === "inventory") {
      subtotal += item.amount;
    } else if (item.amount < 0) {
      discountTotal += Math.abs(item.amount);
    } else {
      subtotal += item.amount;
    }
  }
  const totalAmount = Math.max(0, Math.round((subtotal - discountTotal) * 100) / 100);
  await db
    .update(salesQuotesTable)
    .set({
      subtotal: Math.round(subtotal * 100) / 100,
      discountTotal: Math.round(discountTotal * 100) / 100,
      totalAmount,
    })
    .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, organizationId)));
}

async function buildBuilderDetail(quoteId: number, organizationId: number) {
  const [quote] = await db
    .select()
    .from(salesQuotesTable)
    .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, organizationId)));
  if (!quote) return null;

  const items = await db
    .select()
    .from(quoteLineItemsTable)
    .where(
      and(
        eq(quoteLineItemsTable.quoteId, quoteId),
        eq(quoteLineItemsTable.organizationId, organizationId),
      ),
    );
  items.sort((a, b) => a.lineNumber - b.lineNumber);

  const slabIds = items.map((i) => i.slabId).filter((id): id is number => id != null);
  const slabs =
    slabIds.length > 0
      ? await db
          .select()
          .from(slabsTable)
          .where(and(eq(slabsTable.organizationId, organizationId), inArray(slabsTable.id, slabIds)))
      : [];
  const slabMap = new Map(slabs.map((s) => [s.id, s]));

  return {
    quote: {
      id: quote.id,
      quoteCode: quote.quoteCode,
      clientId: quote.clientId ?? null,
      invoiceCode: quote.invoiceCode ?? null,
      transactionId: quote.transactionId ?? null,
      clientName: quote.clientName,
      clientEmail: quote.clientEmail ?? null,
      clientPhone: quote.clientPhone ?? null,
      employeeInitials: quote.employeeInitials,
      salesRepUserId: quote.salesRepUserId,
      stage: quote.stage,
      stageLabel: QUOTE_STAGE_LABELS[quote.stage] ?? `Stage ${quote.stage}`,
      subtotal: quote.subtotal,
      discountTotal: quote.discountTotal,
      totalAmount: quote.totalAmount,
      slabCount: slabIds.length,
      status: quote.status,
      quotedAt: quote.quotedAt ? quote.quotedAt.toISOString() : null,
      invoicedAt: quote.invoicedAt ? quote.invoicedAt.toISOString() : null,
      cancelledAt: quote.cancelledAt ? quote.cancelledAt.toISOString() : null,
      paidAt: quote.paidAt ? quote.paidAt.toISOString() : null,
      createdAt: quote.createdAt.toISOString(),
    },
    lineItems: items.map((i) => {
      const s = i.slabId ? slabMap.get(i.slabId) : undefined;
      return {
        id: i.id,
        quoteId: i.quoteId,
        lineNumber: i.lineNumber,
        lineType: i.lineType as "inventory" | "sales_metadata",
        slabId: i.slabId ?? null,
        qbrSlabId: s?.qbrSlabId ?? null,
        denCode: s?.denCode ?? null,
        originalDenCode: s?.originalDenCode ?? null,
        sqFt: s?.sqFt ?? null,
        description: i.description,
        amount: i.amount,
      };
    }),
  };
}

router.post("/quotes/draft", async (req, res, next) => {
  try {
    const body = req.body as { salesRepUserId?: unknown };
    const salesRepUserId =
      typeof body.salesRepUserId === "string" && body.salesRepUserId.trim()
        ? body.salesRepUserId.trim()
        : "";
    if (!salesRepUserId) {
      res.status(400).json({ error: "salesRepUserId is required to start a draft quote." });
      return;
    }

    const rep = await resolveRepProfile(salesRepUserId, req.tenant!.organizationId);
    const existing = await db
      .select({ quoteCode: salesQuotesTable.quoteCode })
      .from(salesQuotesTable)
      .where(eq(salesQuotesTable.organizationId, req.tenant!.organizationId));
    const seq = nextQuoteSequenceForRepDate(
      existing.map((q) => q.quoteCode),
      rep.initials,
    );
    const quoteCode = buildQuoteCode(rep.initials, seq);

    const [created] = await db
      .insert(salesQuotesTable)
      .values({
        organizationId: req.tenant!.organizationId,
        quoteCode,
        clientName: "Pending Contact",
        clientEmail: null,
        clientPhone: null,
        employeeInitials: rep.initials,
        salesRepUserId,
        stage: -1,
        status: 1,
      })
      .returning();

    res.status(201).json(await buildBuilderDetail(created!.id, req.tenant!.organizationId));
  } catch (err) {
    next(err);
  }
});

router.patch("/quotes/:id/contact", async (req, res, next) => {
  try {
    const quoteId = Number(req.params.id);
    if (!Number.isInteger(quoteId) || quoteId <= 0) {
      res.status(400).json({ error: "Invalid quote ID." });
      return;
    }

    const body = req.body as { clientName?: unknown; clientEmail?: unknown; clientPhone?: unknown };
    const clientName =
      typeof body.clientName === "string" ? body.clientName.trim().replace(/\s+/g, " ") : "";
    if (!clientName) {
      res.status(400).json({ error: "Contact name is required." });
      return;
    }
    const clientEmail = typeof body.clientEmail === "string" && body.clientEmail.trim() ? body.clientEmail.trim() : null;
    const clientPhone = typeof body.clientPhone === "string" && body.clientPhone.trim() ? body.clientPhone.trim() : null;

    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, req.tenant!.organizationId)));
    if (!quote || quote.status !== 1) {
      res.status(404).json({ error: "Draft quote not found." });
      return;
    }

    const nameKey = clientName.normalize("NFKC").toLowerCase();
    const [client] = await db
      .insert(clientsTable)
      .values({
        organizationId: req.tenant!.organizationId,
        nameKey,
        name: clientName,
        email: clientEmail,
        phone: clientPhone,
        status: 1,
      })
      .onConflictDoUpdate({
        target: [clientsTable.organizationId, clientsTable.nameKey],
        set: {
          name: clientName,
          status: 1,
          ...(clientEmail !== null ? { email: clientEmail } : {}),
          ...(clientPhone !== null ? { phone: clientPhone } : {}),
          updatedAt: new Date(),
        },
      })
      .returning({ id: clientsTable.id });

    await db
      .update(salesQuotesTable)
      .set({ clientId: client!.id, clientName, clientEmail, clientPhone })
      .where(
        and(
          eq(salesQuotesTable.id, quoteId),
          eq(salesQuotesTable.organizationId, req.tenant!.organizationId),
        ),
      );

    res.json(await buildBuilderDetail(quoteId, req.tenant!.organizationId));
  } catch (err) {
    next(err);
  }
});

router.post("/quotes/:id/attach-slab", async (req, res, next) => {
  try {
    const quoteId = Number(req.params.id);
    const body = req.body as { slabId?: unknown; performedBy?: unknown };
    const slabId = Number(body.slabId);
    const performedBy =
      typeof body.performedBy === "string" && body.performedBy.trim() ? body.performedBy.trim() : "";

    if (!Number.isInteger(quoteId) || quoteId <= 0 || !Number.isInteger(slabId) || slabId <= 0 || !performedBy) {
      res.status(400).json({ error: "quoteId, slabId, and performedBy are required." });
      return;
    }

    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, req.tenant!.organizationId)));
    if (!quote || quote.status !== 1 || quote.stage !== -1) {
      res.status(400).json({ error: "Slabs can only be attached to an Open Sales Draft." });
      return;
    }

    const [slab] = await db
      .select()
      .from(slabsTable)
      .where(and(eq(slabsTable.id, slabId), eq(slabsTable.organizationId, req.tenant!.organizationId)));
    if (!slab || slab.status !== 1) {
      res.status(404).json({ error: "Slab not found." });
      return;
    }
    if (
      slab.whId !== 2 ||
      slab.movementStage !== 15 ||
      slab.activeQuoteId != null ||
      !SHOWROOM_DEN_PATTERN.test(slab.denCode)
    ) {
      res.status(409).json({
        error: `Slab ${slab.qbrSlabId} is no longer available in TCF Showroom Dens 2.(1-10).(0-9).`,
      });
      return;
    }

    const [bs] = await db
      .select()
      .from(birthstonesTable)
      .where(
        and(
          eq(birthstonesTable.id, slab.birthstoneId),
          eq(birthstonesTable.organizationId, quote.organizationId),
        ),
      );
    const price = slab.salesQuotePrice ?? Math.round((bs?.defaultPricePerSqFt ?? 100) * slab.sqFt);

    const existingItems = await db
      .select()
      .from(quoteLineItemsTable)
      .where(and(eq(quoteLineItemsTable.quoteId, quote.id), eq(quoteLineItemsTable.organizationId, quote.organizationId)));
    const oddNums = existingItems.filter((i) => i.lineType === "inventory").map((i) => i.lineNumber);
    const nextOddLine = oddNums.length > 0 ? Math.max(...oddNums) + 2 : 1;

    await db
      .update(slabsTable)
      .set({
        originalDenCode: slab.denCode,
        denCode: "2.0.2",
        whId: 2,
        whLocationId: 0,
        whSlot: 2,
        movementStage: 14,
        activeQuoteId: quote.id,
        slabSetRetailPrice: price,
      })
      .where(and(eq(slabsTable.id, slab.id), eq(slabsTable.organizationId, quote.organizationId)));

    await db.insert(quoteLineItemsTable).values({
      organizationId: quote.organizationId,
      quoteId: quote.id,
      lineNumber: nextOddLine,
      lineType: "inventory",
      slabId: slab.id,
      description: `${bs?.stoneSpeciesName ?? "Stone"} ${bs?.stoneClassName ?? ""} ${bs?.stoneFinishName ?? ""} (${slab.qbrSlabId}) — ${slab.sqFt} sq ft`,
      amount: price,
    });

    await recordSlabMemo({
      organizationId: quote.organizationId,
      slabId: slab.id,
      slabRef: slab.qbrSlabId,
      fromDen: slab.denCode,
      toDen: "2.0.2",
      fromStage: 15,
      toStage: 14,
      eventLabel: `Temporary Hold — Attached to Draft Sales Quote ${quote.quoteCode}`,
      performedBy,
      notes: `Removed from ${slab.denCode} and public /onsite-inventory while draft ${quote.quoteCode} is open.`,
    });

    await recalculateTotals(quote.id, quote.organizationId);
    res.json(await buildBuilderDetail(quote.id, quote.organizationId));
  } catch (err) {
    next(err);
  }
});

router.delete("/quotes/:id/attach-slab/:slabId", async (req, res, next) => {
  try {
    const quoteId = Number(req.params.id);
    const slabId = Number(req.params.slabId);
    const performedBy =
      typeof req.query.performedBy === "string" && req.query.performedBy.trim()
        ? req.query.performedBy.trim()
        : "SALES_REP";

    if (!Number.isInteger(quoteId) || quoteId <= 0 || !Number.isInteger(slabId) || slabId <= 0) {
      res.status(400).json({ error: "Invalid quoteId or slabId." });
      return;
    }

    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, req.tenant!.organizationId)));
    if (!quote || quote.stage !== -1) {
      res.status(400).json({ error: "Slabs can only be removed from an Open Sales Draft." });
      return;
    }

    const [slab] = await db
      .select()
      .from(slabsTable)
      .where(
        and(
          eq(slabsTable.id, slabId),
          eq(slabsTable.organizationId, req.tenant!.organizationId),
          eq(slabsTable.activeQuoteId, quoteId),
        ),
      );
    if (!slab) {
      res.status(404).json({ error: "Slab is not attached to this draft quote." });
      return;
    }

    const restored = parseShowroomDen(slab.originalDenCode);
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
      .where(and(eq(slabsTable.id, slab.id), eq(slabsTable.organizationId, quote.organizationId)));

    await db
      .delete(quoteLineItemsTable)
      .where(
        and(
          eq(quoteLineItemsTable.quoteId, quoteId),
          eq(quoteLineItemsTable.organizationId, quote.organizationId),
          eq(quoteLineItemsTable.slabId, slab.id),
        ),
      );

    await recordSlabMemo({
      organizationId: quote.organizationId,
      slabId: slab.id,
      slabRef: slab.qbrSlabId,
      fromDen: slab.denCode,
      toDen: restored.denCode,
      fromStage: slab.movementStage,
      toStage: 15,
      eventLabel: `Released from Draft Sales Quote ${quote.quoteCode}`,
      performedBy,
      notes: `Returned to original TCF Showroom Den ${restored.denCode}.`,
    });

    await recalculateTotals(quoteId, quote.organizationId);
    res.json(await buildBuilderDetail(quoteId, quote.organizationId));
  } catch (err) {
    next(err);
  }
});

router.post("/quotes/:id/cancel-draft", async (req, res, next) => {
  try {
    const quoteId = Number(req.params.id);
    const body = req.body as { performedBy?: unknown };
    const performedBy =
      typeof body.performedBy === "string" && body.performedBy.trim() ? body.performedBy.trim() : "SALES_REP";

    if (!Number.isInteger(quoteId) || quoteId <= 0) {
      res.status(400).json({ error: "Invalid quote ID." });
      return;
    }

    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, req.tenant!.organizationId)));
    if (!quote) {
      res.status(404).json({ error: "Draft quote not found." });
      return;
    }
    if (quote.stage !== -1) {
      res.status(400).json({ error: "Only an unfinalized Open Sales Draft can be cancelled." });
      return;
    }

    const heldSlabs = await db
      .select()
      .from(slabsTable)
      .where(
        and(
          eq(slabsTable.organizationId, quote.organizationId),
          eq(slabsTable.activeQuoteId, quote.id),
        ),
      );

    const releasedSlabs: Array<{ slabId: number; qbrSlabId: string; restoredDen: string }> = [];
    for (const slab of heldSlabs) {
      const restored = parseShowroomDen(slab.originalDenCode);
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
        .where(and(eq(slabsTable.id, slab.id), eq(slabsTable.organizationId, quote.organizationId)));

      await recordSlabMemo({
        organizationId: quote.organizationId,
        slabId: slab.id,
        slabRef: slab.qbrSlabId,
        fromDen: slab.denCode,
        toDen: restored.denCode,
        fromStage: slab.movementStage,
        toStage: 15,
        eventLabel: `Cancelled Draft Sales Quote ${quote.quoteCode} — Returned to ${restored.denCode}`,
        performedBy,
        notes: "Sales rep cancelled unfinalized draft; slab restored to showroom availability.",
      });

      releasedSlabs.push({ slabId: slab.id, qbrSlabId: slab.qbrSlabId, restoredDen: restored.denCode });
    }

    await db
      .update(salesQuotesTable)
      .set({ stage: 0, status: -1 })
      .where(
        and(
          eq(salesQuotesTable.id, quote.id),
          eq(salesQuotesTable.organizationId, quote.organizationId),
        ),
      );

    res.json({
      cancelled: true,
      quoteId: quote.id,
      quoteCode: quote.quoteCode,
      releasedSlabs,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/quotes/:id/finalize", async (req, res, next) => {
  try {
    const quoteId = Number(req.params.id);
    const body = req.body as {
      performedBy?: unknown;
      discountDescription?: unknown;
      discountMode?: unknown;
      discountValue?: unknown;
      discountAmount?: unknown;
      sendEmail?: unknown;
    };
    const performedBy =
      typeof body.performedBy === "string" && body.performedBy.trim() ? body.performedBy.trim() : "";

    if (!Number.isInteger(quoteId) || quoteId <= 0 || !performedBy) {
      res.status(400).json({ error: "quoteId and performedBy are required." });
      return;
    }

    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, req.tenant!.organizationId)));
    if (!quote || quote.status !== 1 || quote.stage !== -1) {
      res.status(400).json({ error: "Only an Open Sales Draft can be finalized." });
      return;
    }
    if (!quote.clientName || quote.clientName === "Pending Contact") {
      res.status(400).json({ error: "Select or create a contact before finalizing this sales quote." });
      return;
    }

    const heldSlabs = await db
      .select()
      .from(slabsTable)
      .where(
        and(
          eq(slabsTable.organizationId, quote.organizationId),
          eq(slabsTable.activeQuoteId, quote.id),
        ),
      );
    if (heldSlabs.length === 0) {
      res.status(400).json({ error: "Attach at least one available showroom slab before finalizing." });
      return;
    }

    const inventoryItems = await db
      .select()
      .from(quoteLineItemsTable)
      .where(
        and(
          eq(quoteLineItemsTable.organizationId, quote.organizationId),
          eq(quoteLineItemsTable.quoteId, quote.id),
          eq(quoteLineItemsTable.lineType, "inventory"),
        ),
      );
    const inventorySubtotal = inventoryItems.reduce((sum, i) => sum + i.amount, 0);

    const settings = await getOrCreateAppSettings(req.tenant!.organizationId);
    const discountMode = body.discountMode === "percent" ? "percent" : "amount";
    const discountValue =
      body.discountValue !== undefined ? Number(body.discountValue) : Number(body.discountAmount ?? 0);
    const discountDescription =
      typeof body.discountDescription === "string" && body.discountDescription.trim()
        ? body.discountDescription.trim()
        : "Sales Courtesy Discount";

    const pricing = computeQuotePricing({
      subtotal: inventorySubtotal,
      discountMode,
      discountValue,
      salesTaxRatePercent: settings.salesTaxRatePercent,
      paymentProcessingFeePercent: settings.paymentProcessingFeePercent,
    });

    // Replace any prior sales_metadata rows (discount, tax, fee) with finalized calculations
    await db
      .delete(quoteLineItemsTable)
      .where(
        and(
          eq(quoteLineItemsTable.organizationId, quote.organizationId),
          eq(quoteLineItemsTable.quoteId, quote.id),
          eq(quoteLineItemsTable.lineType, "sales_metadata"),
        ),
      );

    if (pricing.discountAmount > 0) {
      const label =
        pricing.discountPercent != null
          ? `${discountDescription} (${pricing.discountPercent}%)`
          : discountDescription;
      await db.insert(quoteLineItemsTable).values({
        organizationId: quote.organizationId,
        quoteId: quote.id,
        lineNumber: 2,
        lineType: "sales_metadata",
        slabId: null,
        description: label,
        amount: -pricing.discountAmount,
      });
    }

    if (pricing.salesTaxAmount > 0) {
      await db.insert(quoteLineItemsTable).values({
        organizationId: quote.organizationId,
        quoteId: quote.id,
        lineNumber: 4,
        lineType: "sales_metadata",
        slabId: null,
        description: `Sales Tax (${pricing.salesTaxRatePercent}%)`,
        amount: pricing.salesTaxAmount,
      });
    }

    if (pricing.processingFeeAmount > 0) {
      await db.insert(quoteLineItemsTable).values({
        organizationId: quote.organizationId,
        quoteId: quote.id,
        lineNumber: 6,
        lineType: "sales_metadata",
        slabId: null,
        description: `Payment Processing Fee (${pricing.paymentProcessingFeePercent}%)`,
        amount: pricing.processingFeeAmount,
      });
    }

    await db
      .update(salesQuotesTable)
      .set({
        subtotal: pricing.subtotal,
        discountTotal: pricing.discountAmount,
        totalAmount: pricing.totalAmount,
      })
      .where(
        and(
          eq(salesQuotesTable.id, quote.id),
          eq(salesQuotesTable.organizationId, quote.organizationId),
        ),
      );

    const { wh2ZoneCount } = await getFacilityZoneCounts(
      req.tenant!.organizationId,
      req.tenant!.organizationName,
    );
    const resolvedQuoteDen = resolveDenForStage(16, {
      quoteCode: quote.quoteCode,
      zoneCount: wh2ZoneCount,
    });
    const quoteDen = resolvedQuoteDen.denCode;
    for (const slab of heldSlabs) {
      await db
        .update(slabsTable)
        .set({
          denCode: quoteDen,
          whId: 2,
          whLocationId: resolvedQuoteDen.whLocationId,
          whSlot: null,
          movementStage: 16,
        })
        .where(and(eq(slabsTable.id, slab.id), eq(slabsTable.organizationId, quote.organizationId)));

      await recordSlabMemo({
        organizationId: quote.organizationId,
        slabId: slab.id,
        slabRef: slab.qbrSlabId,
        fromDen: slab.denCode,
        toDen: quoteDen,
        fromStage: slab.movementStage,
        toStage: 16,
        eventLabel: `Finalized Sales Quote ${quote.quoteCode} — Bundled to ${quoteDen}`,
        performedBy,
        notes: `Bundled with ${heldSlabs.length} slab(s) for ${quote.clientName}.`,
      });
    }

    await db
      .update(salesQuotesTable)
      .set({ stage: 1, quotedAt: new Date() })
      .where(
        and(
          eq(salesQuotesTable.id, quote.id),
          eq(salesQuotesTable.organizationId, quote.organizationId),
        ),
      );

    const detail = (await buildBuilderDetail(quote.id, quote.organizationId))!;
    const rep = await resolveRepProfile(quote.salesRepUserId, quote.organizationId);

    const providerConfig = await loadDecryptedPaymentProvider(
      req.tenant!.organizationSlug,
      req.tenant!.organizationId,
    );
    const adapter = PAYMENT_PROVIDER_REGISTRY[providerConfig.provider];
    const paymentLink = providerConfig.enabled
      ? await adapter.createInvoicePaymentLink(providerConfig, {
          invoiceCode: quote.quoteCode,
          quoteCode: quote.quoteCode,
          clientName: quote.clientName,
          clientEmail: quote.clientEmail ?? null,
          totalAmountUsd: pricing.totalAmount,
          cashTotalUsd: pricing.cashTotal,
          description: `Sales Quote ${quote.quoteCode} (${heldSlabs.length} slab(s) · Den ${quoteDen})`,
        })
      : null;

    if (paymentLink?.paymentUrl) {
      await db
        .update(salesQuotesTable)
        .set({
          paymentUrl: paymentLink.paymentUrl,
          paymentProviderName: paymentLink.providerName,
        })
        .where(
          and(
            eq(salesQuotesTable.id, quote.id),
            eq(salesQuotesTable.organizationId, quote.organizationId),
          ),
        );
      await db.insert(paymentTransactionsTable).values({
        organizationId: quote.organizationId,
        salesQuoteId: quote.id,
        provider: providerConfig.provider,
        paymentMethod: "card",
        status: "pending",
        amount: pricing.totalAmount,
        currency: "USD",
        recordedBy: performedBy,
      });
    }

    let emailResult: QuoteEmailResult = {
      sent: false,
      messageId: null,
      fromEmail: null,
      toEmail: quote.clientEmail ?? "",
      error: quote.clientEmail ? null : "Contact has no email address; quote finalized without sending email.",
    };

    if (body.sendEmail !== false && quote.clientEmail) {
      emailResult = await sendSalesQuoteEmail({
        organizationId: req.tenant!.organizationId,
        organizationSlug: req.tenant!.organizationSlug,
        companyName: req.tenant!.organizationName,
        toEmail: quote.clientEmail,
        clientName: quote.clientName,
        quoteCode: quote.quoteCode,
        quoteDen,
        salesRepName: rep.fullName,
        salesRepInitials: rep.initials,
        subtotal: pricing.subtotal,
        discountTotal: pricing.discountAmount,
        salesTaxRatePercent: pricing.salesTaxRatePercent,
        salesTaxAmount: pricing.salesTaxAmount,
        cashTotal: pricing.cashTotal,
        paymentProcessingFeePercent: pricing.paymentProcessingFeePercent,
        processingFeeAmount: pricing.processingFeeAmount,
        totalAmount: pricing.totalAmount,
        paymentUrl: paymentLink?.paymentUrl ?? null,
        paymentProviderName: paymentLink?.providerName ?? null,
        lineItems: detail.lineItems.map((i) => ({
          qbrSlabId: i.qbrSlabId,
          description: i.description,
          amount: i.amount,
          lineType: i.lineType,
        })),
      });
    }

    res.json({
      ...detail,
      pricing,
      paymentLink,
      emailResult,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
