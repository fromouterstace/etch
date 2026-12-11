import { Router, type IRouter } from "express";
import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  birthstonesTable,
  movementMemosTable,
  quoteLineItemsTable,
  salesQuotesTable,
  slabsTable,
  systemUsersTable,
} from "@workspace/db";
import {
  QUOTE_STAGE_LABELS,
  buildInvoiceCode,
  deriveThreeLetterInitials,
  extractInitialsFromUserCode,
  formatMmDdYyyy,
  resolveDenForStage,
} from "../lib/nqt-standards";
import { sendSalesInvoiceEmail, type QuoteEmailResult } from "../lib/gmail-sender";
import { computeQuotePricing, parseShowroomDen } from "./sales-quote-builder";
import { getOrCreateAppSettings, loadDecryptedPaymentProvider } from "./settings";
import { PAYMENT_PROVIDER_REGISTRY } from "../lib/payment-providers";
import { getFacilityZoneCounts } from "../lib/facilities";

const router: IRouter = Router();

const SHOWROOM_DEN_PATTERN = /^2\.([1-9]|10)\.[0-9]$/;

export function nextInvoiceSequenceForRepDate(
  existingInvoiceCodes: Array<string | null | undefined>,
  initials: string,
  date = new Date(),
): number {
  const suffix = `${formatMmDdYyyy(date)}${deriveThreeLetterInitials(initials)}`;
  let maxSeq = 0;
  for (const code of existingInvoiceCodes) {
    if (code && code.endsWith(suffix)) {
      const lead = Number(code.slice(0, code.length - suffix.length));
      if (Number.isInteger(lead) && lead > maxSeq) {
        maxSeq = lead;
      }
    }
  }
  return maxSeq + 1;
}

async function resolveRepProfile(salesRepUserId: string) {
  const [user] = await db
    .select()
    .from(systemUsersTable)
    .where(eq(systemUsersTable.userCode, salesRepUserId));
  const fullName = user?.fullName ?? salesRepUserId;
  const initials = user
    ? deriveThreeLetterInitials(user.initials, user.fullName)
    : extractInitialsFromUserCode(salesRepUserId);
  return { fullName, initials };
}

async function recordSlabMemo(input: {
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
    .where(and(eq(movementMemosTable.entityType, "slab"), eq(movementMemosTable.entityId, input.slabId)));
  await db.insert(movementMemosTable).values({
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

async function buildInvoiceQuoteDetail(quoteId: number) {
  const [quote] = await db.select().from(salesQuotesTable).where(eq(salesQuotesTable.id, quoteId));
  if (!quote) return null;

  const items = await db
    .select()
    .from(quoteLineItemsTable)
    .where(eq(quoteLineItemsTable.quoteId, quoteId));
  items.sort((a, b) => a.lineNumber - b.lineNumber);

  const slabIds = items.map((i) => i.slabId).filter((id): id is number => id != null);
  const slabs = slabIds.length > 0 ? await db.select().from(slabsTable).where(inArray(slabsTable.id, slabIds)) : [];
  const slabMap = new Map(slabs.map((s) => [s.id, s]));

  return {
    quote: {
      id: quote.id,
      quoteCode: quote.quoteCode,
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

router.post("/invoices/:quoteId/add-slab", async (req, res, next) => {
  try {
    const quoteId = Number(req.params.quoteId);
    const body = req.body as { slabId?: unknown; performedBy?: unknown };
    const slabId = Number(body.slabId);
    const performedBy =
      typeof body.performedBy === "string" && body.performedBy.trim() ? body.performedBy.trim() : "";

    if (!Number.isInteger(quoteId) || quoteId <= 0 || !Number.isInteger(slabId) || slabId <= 0 || !performedBy) {
      res.status(400).json({ error: "quoteId, slabId, and performedBy are required." });
      return;
    }

    const [quote] = await db.select().from(salesQuotesTable).where(eq(salesQuotesTable.id, quoteId));
    if (!quote || quote.status !== 1 || quote.stage !== 1) {
      res.status(400).json({ error: "Additional slabs can only be added to an open Sales Quote (stage 1)." });
      return;
    }

    const [slab] = await db.select().from(slabsTable).where(eq(slabsTable.id, slabId));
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
        error: `Slab ${slab.qbrSlabId} is not available in TCF Showroom Dens 2.(1-10).(0-9).`,
      });
      return;
    }

    const [bs] = await db
      .select()
      .from(birthstonesTable)
      .where(eq(birthstonesTable.id, slab.birthstoneId));
    const price = slab.salesQuotePrice ?? Math.round((bs?.defaultPricePerSqFt ?? 100) * slab.sqFt);

    const existingItems = await db
      .select()
      .from(quoteLineItemsTable)
      .where(eq(quoteLineItemsTable.quoteId, quote.id));
    const oddNums = existingItems.filter((i) => i.lineType === "inventory").map((i) => i.lineNumber);
    const nextOddLine = oddNums.length > 0 ? Math.max(...oddNums) + 2 : 1;

    const { wh2ZoneCount } = await getFacilityZoneCounts(
      req.tenant!.organizationId,
      req.tenant!.organizationName,
    );
    const resolvedQuoteDen = resolveDenForStage(16, {
      quoteCode: quote.quoteCode,
      zoneCount: wh2ZoneCount,
    });
    const quoteDen = resolvedQuoteDen.denCode;
    await db
      .update(slabsTable)
      .set({
        originalDenCode: slab.denCode,
        denCode: quoteDen,
        whId: 2,
        whLocationId: resolvedQuoteDen.whLocationId,
        whSlot: null,
        movementStage: 16,
        activeQuoteId: quote.id,
        slabSetRetailPrice: price,
      })
      .where(eq(slabsTable.id, slab.id));

    await db.insert(quoteLineItemsTable).values({
      quoteId: quote.id,
      lineNumber: nextOddLine,
      lineType: "inventory",
      slabId: slab.id,
      description: `${bs?.stoneSpeciesName ?? "Stone"} ${bs?.stoneClassName ?? ""} ${bs?.stoneFinishName ?? ""} (${slab.qbrSlabId}) — ${slab.sqFt} sq ft`,
      amount: price,
    });

    await recordSlabMemo({
      slabId: slab.id,
      slabRef: slab.qbrSlabId,
      fromDen: slab.denCode,
      toDen: quoteDen,
      fromStage: 15,
      toStage: 16,
      eventLabel: `Added to Sales Quote ${quote.quoteCode} during Invoicing`,
      performedBy,
      notes: `Attached to ${quote.quoteCode} before finalizing Sales Invoice.`,
    });

    const updatedItems = await db
      .select()
      .from(quoteLineItemsTable)
      .where(and(eq(quoteLineItemsTable.quoteId, quote.id), eq(quoteLineItemsTable.lineType, "inventory")));
    const newSubtotal = Math.round(updatedItems.reduce((sum, i) => sum + i.amount, 0) * 100) / 100;
    await db
      .update(salesQuotesTable)
      .set({ subtotal: newSubtotal })
      .where(eq(salesQuotesTable.id, quote.id));

    res.json(await buildInvoiceQuoteDetail(quote.id));
  } catch (err) {
    next(err);
  }
});

router.delete("/invoices/:quoteId/remove-slab/:slabId", async (req, res, next) => {
  try {
    const quoteId = Number(req.params.quoteId);
    const slabId = Number(req.params.slabId);
    const performedBy =
      typeof req.query.performedBy === "string" && req.query.performedBy.trim()
        ? req.query.performedBy.trim()
        : "SALES_REP";

    if (!Number.isInteger(quoteId) || quoteId <= 0 || !Number.isInteger(slabId) || slabId <= 0) {
      res.status(400).json({ error: "Invalid quoteId or slabId." });
      return;
    }

    const [quote] = await db.select().from(salesQuotesTable).where(eq(salesQuotesTable.id, quoteId));
    if (!quote || quote.status !== 1 || quote.stage !== 1) {
      res.status(400).json({ error: "Slabs can only be removed from an open Sales Quote (stage 1)." });
      return;
    }

    const attached = await db
      .select()
      .from(slabsTable)
      .where(eq(slabsTable.activeQuoteId, quote.id));
    if (attached.length <= 1) {
      res.status(400).json({ error: "A sales quote must keep at least one slab." });
      return;
    }

    const slab = attached.find((s) => s.id === slabId);
    if (!slab) {
      res.status(404).json({ error: "Slab is not attached to this quote." });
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
      .where(eq(slabsTable.id, slab.id));

    await db
      .delete(quoteLineItemsTable)
      .where(and(eq(quoteLineItemsTable.quoteId, quote.id), eq(quoteLineItemsTable.slabId, slab.id)));

    await recordSlabMemo({
      slabId: slab.id,
      slabRef: slab.qbrSlabId,
      fromDen: slab.denCode,
      toDen: restored.denCode,
      fromStage: slab.movementStage,
      toStage: 15,
      eventLabel: `Removed from Sales Quote ${quote.quoteCode} during Invoicing`,
      performedBy,
      notes: `Returned to Showroom Den ${restored.denCode}.`,
    });

    const remainingItems = await db
      .select()
      .from(quoteLineItemsTable)
      .where(and(eq(quoteLineItemsTable.quoteId, quote.id), eq(quoteLineItemsTable.lineType, "inventory")));
    const newSubtotal = Math.round(remainingItems.reduce((sum, i) => sum + i.amount, 0) * 100) / 100;
    await db
      .update(salesQuotesTable)
      .set({ subtotal: newSubtotal })
      .where(eq(salesQuotesTable.id, quote.id));

    res.json(await buildInvoiceQuoteDetail(quote.id));
  } catch (err) {
    next(err);
  }
});

router.post("/invoices/:quoteId/finalize", async (req, res, next) => {
  try {
    const quoteId = Number(req.params.quoteId);
    const body = req.body as {
      performedBy?: unknown;
      discountDescription?: unknown;
      discountMode?: unknown;
      discountValue?: unknown;
      sendEmail?: unknown;
    };
    const performedBy =
      typeof body.performedBy === "string" && body.performedBy.trim() ? body.performedBy.trim() : "";

    if (!Number.isInteger(quoteId) || quoteId <= 0 || !performedBy) {
      res.status(400).json({ error: "quoteId and performedBy are required." });
      return;
    }

    const [quote] = await db.select().from(salesQuotesTable).where(eq(salesQuotesTable.id, quoteId));
    if (!quote || quote.status !== 1 || quote.stage !== 1) {
      res.status(400).json({ error: "Only an open Sales Quote (stage 1) can be finalized into a Sales Invoice." });
      return;
    }

    const attachedSlabs = await db
      .select()
      .from(slabsTable)
      .where(eq(slabsTable.activeQuoteId, quote.id));
    if (attachedSlabs.length === 0) {
      res.status(400).json({ error: "No slabs are attached to this Sales Quote." });
      return;
    }

    const rep = await resolveRepProfile(performedBy);
    const existingInvoices = await db
      .select({ invoiceCode: salesQuotesTable.invoiceCode })
      .from(salesQuotesTable);
    const seq = nextInvoiceSequenceForRepDate(
      existingInvoices.map((r) => r.invoiceCode),
      rep.initials,
    );
    const invoiceCode = buildInvoiceCode(rep.initials, seq);

    const inventoryItems = await db
      .select()
      .from(quoteLineItemsTable)
      .where(and(eq(quoteLineItemsTable.quoteId, quote.id), eq(quoteLineItemsTable.lineType, "inventory")));
    const inventorySubtotal = inventoryItems.reduce((sum, i) => sum + i.amount, 0);

    const settings = await getOrCreateAppSettings(req.tenant!.organizationId);
    const discountMode = body.discountMode === "percent" ? "percent" : "amount";
    const discountValue =
      body.discountValue !== undefined ? Number(body.discountValue) : quote.discountTotal;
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

    await db
      .delete(quoteLineItemsTable)
      .where(and(eq(quoteLineItemsTable.quoteId, quote.id), eq(quoteLineItemsTable.lineType, "sales_metadata")));

    if (pricing.discountAmount > 0) {
      const label =
        pricing.discountPercent != null
          ? `${discountDescription} (${pricing.discountPercent}%)`
          : discountDescription;
      await db.insert(quoteLineItemsTable).values({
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
        quoteId: quote.id,
        lineNumber: 6,
        lineType: "sales_metadata",
        slabId: null,
        description: `Payment Processing Fee (${pricing.paymentProcessingFeePercent}%)`,
        amount: pricing.processingFeeAmount,
      });
    }

    const { wh2ZoneCount } = await getFacilityZoneCounts(
      req.tenant!.organizationId,
      req.tenant!.organizationName,
    );
    const resolvedInvoiceDen = resolveDenForStage(17, {
      invoiceCode,
      zoneCount: wh2ZoneCount,
    });
    const invoiceDen = resolvedInvoiceDen.denCode;
    for (const slab of attachedSlabs) {
      await db
        .update(slabsTable)
        .set({
          denCode: invoiceDen,
          whId: 2,
          whLocationId: resolvedInvoiceDen.whLocationId,
          whSlot: null,
          movementStage: 17,
        })
        .where(eq(slabsTable.id, slab.id));

      await recordSlabMemo({
        slabId: slab.id,
        slabRef: slab.qbrSlabId,
        fromDen: slab.denCode,
        toDen: invoiceDen,
        fromStage: slab.movementStage,
        toStage: 17,
        eventLabel: `Finalized Sales Invoice ${invoiceCode} — Moved to ${invoiceDen}`,
        performedBy,
        notes: `Converted from Sales Quote ${quote.quoteCode} (${attachedSlabs.length} slab(s)) for ${quote.clientName}.`,
      });
    }

    await db
      .update(salesQuotesTable)
      .set({
        invoiceCode,
        stage: 2,
        invoicedAt: new Date(),
        subtotal: pricing.subtotal,
        discountTotal: pricing.discountAmount,
        totalAmount: pricing.totalAmount,
      })
      .where(eq(salesQuotesTable.id, quote.id));

    const detail = (await buildInvoiceQuoteDetail(quote.id))!;

    const providerConfig = await loadDecryptedPaymentProvider(
      req.tenant!.organizationSlug,
      req.tenant!.organizationId,
    );
    const adapter = PAYMENT_PROVIDER_REGISTRY[providerConfig.provider];
    const paymentLink = providerConfig.enabled
      ? await adapter.createInvoicePaymentLink(providerConfig, {
          invoiceCode,
          quoteCode: quote.quoteCode,
          clientName: quote.clientName,
          clientEmail: quote.clientEmail ?? null,
          totalAmountUsd: pricing.totalAmount,
          cashTotalUsd: pricing.cashTotal,
          description: `${attachedSlabs.length} natural stone slab(s) · Den ${invoiceDen}`,
        })
      : null;

    if (paymentLink?.paymentUrl) {
      await db
        .update(salesQuotesTable)
        .set({
          paymentUrl: paymentLink.paymentUrl,
          paymentProviderName: paymentLink.providerName,
        })
        .where(eq(salesQuotesTable.id, quote.id));
    }

    let emailResult: QuoteEmailResult = {
      sent: false,
      messageId: null,
      fromEmail: null,
      toEmail: quote.clientEmail ?? "",
      error: quote.clientEmail ? null : "Contact has no email address; invoice finalized without sending email.",
    };

    if (body.sendEmail !== false && quote.clientEmail) {
      emailResult = await sendSalesInvoiceEmail({
        organizationId: req.tenant!.organizationId,
        organizationSlug: req.tenant!.organizationSlug,
        companyName: req.tenant!.organizationName,
        toEmail: quote.clientEmail,
        clientName: quote.clientName,
        invoiceCode,
        quoteCode: quote.quoteCode,
        invoiceDen,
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
