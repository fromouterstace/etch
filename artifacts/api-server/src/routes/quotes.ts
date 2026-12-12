import { Router, type IRouter } from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  db,
  birthstonesTable,
  slabsTable,
  salesQuotesTable,
  clientsTable,
  quoteLineItemsTable,
  salesInvoicesTable,
  paymentTransactionsTable,
  movementMemosTable,
  deletionRequestsTable,
} from "@workspace/db";
import {
  ListQuotesQueryParams,
  CreateQuoteBody,
  GetQuoteParams,
  AddQuoteLineItemParams,
  AddQuoteLineItemBody,
  TransitionQuoteStageParams,
  TransitionQuoteStageBody,
  CreateQuotePaymentLinkParams,
  CreateQuotePaymentLinkResponse,
} from "@workspace/api-zod";
import {
  QUOTE_STAGE_LABELS,
  buildQuoteCode,
  buildInvoiceCode,
  buildTransactionId,
  extractInitialsFromUserCode,
  resolveDenForStage,
} from "../lib/nqt-standards";
import { mapMemoRow } from "./dashboard";
import { getOrCreateAppSettings, loadDecryptedPaymentProvider } from "./settings";
import { PAYMENT_PROVIDER_REGISTRY } from "../lib/payment-providers";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { getFacilityZoneCounts } from "../lib/facilities";
import { createSalesInvoiceSnapshot, ensureQuoteClientLink } from "../lib/sales-invoice-ledger";
import type { FrozenInvoiceLine } from "../lib/sales-invoice-ledger";

const router: IRouter = Router();

function rateFromLineDescription(description: string | undefined): number {
  const match = description?.match(/\((\d+(?:\.\d+)?)%\)/);
  return match ? Number(match[1]) : 0;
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
    .select()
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

async function recalculateQuoteTotals(quoteId: number, organizationId: number) {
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
    } else {
      if (item.amount < 0) {
        discountTotal += Math.abs(item.amount);
      } else {
        subtotal += item.amount;
      }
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

async function buildQuoteDetail(quoteId: number, organizationId?: number) {
  const [quote] = await db
    .select()
    .from(salesQuotesTable)
    .where(
      organizationId !== undefined
        ? and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, organizationId))
        : eq(salesQuotesTable.id, quoteId),
    );
  if (!quote) return null;

  const items = await db
    .select()
    .from(quoteLineItemsTable)
    .where(
      and(
        eq(quoteLineItemsTable.quoteId, quoteId),
        eq(quoteLineItemsTable.organizationId, quote.organizationId),
      ),
    );

  items.sort((a, b) => a.lineNumber - b.lineNumber);

  const slabIds = items.map((i) => i.slabId).filter((id): id is number => id != null);
  const slabs =
    slabIds.length > 0
      ? await db
          .select()
          .from(slabsTable)
          .where(
            and(
              eq(slabsTable.organizationId, quote.organizationId),
              inArray(slabsTable.id, slabIds),
            ),
          )
      : [];
  const slabMap = new Map(slabs.map((s) => [s.id, s]));

  const packingListMemos =
    slabIds.length > 0
      ? await db
          .select()
          .from(movementMemosTable)
          .where(
            and(
              eq(movementMemosTable.organizationId, quote.organizationId),
              eq(movementMemosTable.entityType, "slab"),
              inArray(movementMemosTable.entityId, slabIds),
            ),
          )
          .orderBy(desc(movementMemosTable.createdAt), desc(movementMemosTable.id))
      : [];

  return {
    quote: {
      id: quote.id,
      quoteCode: quote.quoteCode,
      clientId: quote.clientId ?? null,
      invoiceCode: quote.invoiceCode ?? null,
      transactionId: quote.transactionId ?? null,
      paymentUrl: quote.paymentUrl ?? null,
      paymentProviderName: quote.paymentProviderName ?? null,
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
        description: i.description,
        amount: i.amount,
      };
    }),
    packingListMemos: packingListMemos.map(mapMemoRow),
  };
}

router.get("/quotes", async (req, res, next) => {
  try {
    const parsed = ListQuotesQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const organizationId = getTenantOrgId(req);
    const [quotes, items] = await Promise.all([
      db
        .select()
        .from(salesQuotesTable)
        .where(
          and(
            eq(salesQuotesTable.organizationId, organizationId),
            eq(salesQuotesTable.status, 1),
          ),
        )
        .orderBy(desc(salesQuotesTable.createdAt)),
      db
        .select()
        .from(quoteLineItemsTable)
        .where(eq(quoteLineItemsTable.organizationId, organizationId)),
    ]);

    const slabCountByQuote = new Map<number, number>();
    for (const item of items) {
      if (item.lineType === "inventory" && item.slabId != null) {
        slabCountByQuote.set(item.quoteId, (slabCountByQuote.get(item.quoteId) ?? 0) + 1);
      }
    }

    let result = quotes.map((q) => ({
      id: q.id,
      quoteCode: q.quoteCode,
      clientId: q.clientId ?? null,
      invoiceCode: q.invoiceCode ?? null,
      transactionId: q.transactionId ?? null,
      paymentUrl: q.paymentUrl ?? null,
      paymentProviderName: q.paymentProviderName ?? null,
      clientName: q.clientName,
      clientEmail: q.clientEmail ?? null,
      clientPhone: q.clientPhone ?? null,
      employeeInitials: q.employeeInitials,
      salesRepUserId: q.salesRepUserId,
      stage: q.stage,
      stageLabel: QUOTE_STAGE_LABELS[q.stage] ?? `Stage ${q.stage}`,
      subtotal: q.subtotal,
      discountTotal: q.discountTotal,
      totalAmount: q.totalAmount,
      slabCount: slabCountByQuote.get(q.id) ?? 0,
      status: q.status,
      quotedAt: q.quotedAt ? q.quotedAt.toISOString() : null,
      invoicedAt: q.invoicedAt ? q.invoicedAt.toISOString() : null,
      cancelledAt: q.cancelledAt ? q.cancelledAt.toISOString() : null,
      paidAt: q.paidAt ? q.paidAt.toISOString() : null,
      createdAt: q.createdAt.toISOString(),
    }));

    if (parsed.data.stage !== undefined) {
      result = result.filter((q) => q.stage === parsed.data.stage);
    }

    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post("/quotes", async (req, res, next) => {
  try {
    const parsed = CreateQuoteBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const d = parsed.data;
    const organizationId = getTenantOrgId(req);
    const selectedSlabs = await db
      .select()
      .from(slabsTable)
      .where(
        and(
          eq(slabsTable.organizationId, organizationId),
          inArray(slabsTable.id, d.slabIds),
        ),
      );

    if (selectedSlabs.length !== d.slabIds.length) {
      res.status(404).json({ error: "One or more selected slabs were not found." });
      return;
    }

    // Verify all slabs are available in TCF Showroom Den 2.(1-10).(0-9) and not locked
    for (const s of selectedSlabs) {
      if (s.movementStage !== 15 || s.activeQuoteId != null || s.status !== 1) {
        res.status(400).json({
          error: `Slab ${s.qbrSlabId} (Den ${s.denCode}) is not available for Quote Builder reservation.`,
        });
        return;
      }
    }

    const initials = extractInitialsFromUserCode(d.salesRepUserId);
    const existingQuotes = await db
      .select({ id: salesQuotesTable.id })
      .from(salesQuotesTable)
      .where(eq(salesQuotesTable.organizationId, organizationId));
    const dailySeq = existingQuotes.length + 1;
    const quoteCode = buildQuoteCode(initials, dailySeq);
    const clientName = d.clientName.trim().replace(/\s+/g, " ");
    const [client] = await db
      .insert(clientsTable)
      .values({
        organizationId,
        nameKey: clientName.normalize("NFKC").toLowerCase(),
        name: clientName,
        email: d.clientEmail?.trim() || null,
        phone: d.clientPhone?.trim() || null,
        status: 1,
      })
      .onConflictDoUpdate({
        target: [clientsTable.organizationId, clientsTable.nameKey],
        set: {
          name: clientName,
          status: 1,
          ...(d.clientEmail?.trim() ? { email: d.clientEmail.trim() } : {}),
          ...(d.clientPhone?.trim() ? { phone: d.clientPhone.trim() } : {}),
          updatedAt: new Date(),
        },
      })
      .returning({ id: clientsTable.id });

    const [created] = await db
      .insert(salesQuotesTable)
      .values({
        organizationId,
        quoteCode,
        clientId: client!.id,
        clientName: d.clientName,
        clientEmail: d.clientEmail ?? null,
        clientPhone: d.clientPhone ?? null,
        employeeInitials: initials,
        salesRepUserId: d.salesRepUserId,
        stage: -1, // Open Sales Draft
        status: 1,
      })
      .returning();

    const birthstones = await db
      .select()
      .from(birthstonesTable)
      .where(eq(birthstonesTable.organizationId, organizationId));
    const bsMap = new Map(birthstones.map((b) => [b.id, b]));

    // Insert ODD line items for inventory slabs (1, 3, 5, ...) and lock slabs to Den 2.0.2
    let oddLine = 1;
    for (const s of selectedSlabs) {
      const bs = bsMap.get(s.birthstoneId);
      const price = s.salesQuotePrice ?? Math.round((bs?.defaultPricePerSqFt ?? 100) * s.sqFt);
      await db.insert(quoteLineItemsTable).values({
        organizationId,
        quoteId: created!.id,
        lineNumber: oddLine,
        lineType: "inventory",
        slabId: s.id,
        description: `${bs?.stoneSpeciesName ?? "Stone"} ${bs?.stoneClassName ?? ""} ${bs?.stoneFinishName ?? ""} (${s.qbrSlabId}) — ${s.sqFt} sq ft`,
        amount: price,
      });
      oddLine += 2;

      // Reservation Lock: move from 2.(1-10).(0-9) -> 2.0.2, preserving originalDenCode
      await db
        .update(slabsTable)
        .set({
          originalDenCode: s.denCode,
          denCode: "2.0.2",
          movementStage: 14,
          activeQuoteId: created!.id,
          slabSetRetailPrice: price,
        })
        .where(and(eq(slabsTable.id, s.id), eq(slabsTable.organizationId, organizationId)));

      await recordSlabMemo({
        organizationId,
        slabId: s.id,
        slabRef: s.qbrSlabId,
        fromDen: s.denCode,
        toDen: "2.0.2",
        fromStage: 15,
        toStage: 14,
        eventLabel: `Open Sales Draft ${quoteCode}: Slab locked for ${d.clientName}`,
        performedBy: d.salesRepUserId,
        notes: `Original Den ${s.denCode} saved for rollback if draft closes unsent.`,
      });
    }

    // Optional EVEN line item for discount / sales metadata (line 2)
    if (d.discountAmount && d.discountAmount !== 0) {
      await db.insert(quoteLineItemsTable).values({
        organizationId,
        quoteId: created!.id,
        lineNumber: 2,
        lineType: "sales_metadata",
        slabId: null,
        description: d.discountDescription || "Sales Courtesy Discount",
        amount: -Math.abs(d.discountAmount),
      });
    }

    await recalculateQuoteTotals(created!.id, organizationId);
    const detail = await buildQuoteDetail(created!.id, organizationId);
    res.status(201).json(detail);
  } catch (err) {
    next(err);
  }
});

router.get("/quotes/:id", async (req, res, next) => {
  try {
    const params = GetQuoteParams.safeParse({ id: Number(req.params.id) });
    if (!params.success) {
      res.status(400).json({ error: "Invalid quote ID" });
      return;
    }

    const detail = await buildQuoteDetail(params.data.id, getTenantOrgId(req));
    if (!detail) {
      res.status(404).json({ error: "Quote not found" });
      return;
    }
    res.json(detail);
  } catch (err) {
    next(err);
  }
});

router.post("/quotes/:id/line-items", async (req, res, next) => {
  try {
    const params = AddQuoteLineItemParams.safeParse({ id: Number(req.params.id) });
    const body = AddQuoteLineItemBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: "Invalid line item payload" });
      return;
    }

    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(
        and(
          eq(salesQuotesTable.id, params.data.id),
          eq(salesQuotesTable.organizationId, getTenantOrgId(req)),
        ),
      );
    if (!quote) {
      res.status(404).json({ error: "Quote not found" });
      return;
    }
    if (quote.stage !== -1) {
      res.status(400).json({ error: "Line items can only be added to an Open Sales Draft (Stage -1)." });
      return;
    }

    const existingItems = await db
      .select()
      .from(quoteLineItemsTable)
      .where(and(eq(quoteLineItemsTable.quoteId, quote.id), eq(quoteLineItemsTable.organizationId, quote.organizationId)));

    if (body.data.lineType === "inventory") {
      if (!body.data.slabId) {
        res.status(400).json({ error: "slabId is required for inventory (odd) line items." });
        return;
      }
      const [slab] = await db
        .select()
        .from(slabsTable)
        .where(
          and(
            eq(slabsTable.id, body.data.slabId),
            eq(slabsTable.organizationId, quote.organizationId),
          ),
        );
      if (!slab || slab.movementStage !== 15 || slab.activeQuoteId != null) {
        res.status(400).json({ error: "Selected slab is not available in a TCF Showroom Den." });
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

      const maxOdd = existingItems
        .filter((i) => i.lineNumber % 2 === 1)
        .reduce((m, i) => Math.max(m, i.lineNumber), -1);
      const nextOdd = maxOdd < 0 ? 1 : maxOdd + 2;
      const price =
        body.data.amount ??
        slab.salesQuotePrice ??
        Math.round((bs?.defaultPricePerSqFt ?? 100) * slab.sqFt);

      await db.insert(quoteLineItemsTable).values({
        organizationId: quote.organizationId,
        quoteId: quote.id,
        lineNumber: nextOdd,
        lineType: "inventory",
        slabId: slab.id,
        description:
          body.data.description ||
          `${bs?.stoneSpeciesName ?? "Stone"} ${bs?.stoneClassName ?? ""} (${slab.qbrSlabId}) — ${slab.sqFt} sq ft`,
        amount: price,
      });

      await db
        .update(slabsTable)
        .set({
          originalDenCode: slab.denCode,
          denCode: "2.0.2",
          movementStage: 14,
          activeQuoteId: quote.id,
          slabSetRetailPrice: price,
        })
        .where(and(eq(slabsTable.id, slab.id), eq(slabsTable.organizationId, quote.organizationId)));

      await recordSlabMemo({
        organizationId: quote.organizationId,
        slabId: slab.id,
        slabRef: slab.qbrSlabId,
        fromDen: slab.denCode,
        toDen: "2.0.2",
        fromStage: 15,
        toStage: 14,
        eventLabel: `Open Sales Draft ${quote.quoteCode}: Slab added & locked`,
        performedBy: body.data.performedBy,
      });
    } else {
      // EVEN line item for sales_metadata (discounts, delivery fees, fabrication notes)
      const maxEven = existingItems
        .filter((i) => i.lineNumber % 2 === 0)
        .reduce((m, i) => Math.max(m, i.lineNumber), 0);
      const nextEven = maxEven + 2;

      await db.insert(quoteLineItemsTable).values({
        organizationId: quote.organizationId,
        quoteId: quote.id,
        lineNumber: nextEven,
        lineType: "sales_metadata",
        slabId: null,
        description: body.data.description || "Sales Metadata Adjustment",
        amount: body.data.amount ?? 0,
      });
    }

    await recalculateQuoteTotals(quote.id, quote.organizationId);
    const detail = await buildQuoteDetail(quote.id, quote.organizationId);
    res.status(201).json(detail);
  } catch (err) {
    next(err);
  }
});

router.post("/quotes/:id/transition", async (req, res, next) => {
  try {
    const params = TransitionQuoteStageParams.safeParse({ id: Number(req.params.id) });
    const body = TransitionQuoteStageBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: "Invalid quote transition payload" });
      return;
    }

    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(
        and(
          eq(salesQuotesTable.id, params.data.id),
          eq(salesQuotesTable.organizationId, getTenantOrgId(req)),
        ),
      );
    if (!quote) {
      res.status(404).json({ error: "Quote not found" });
      return;
    }
    if (quote.status !== 1) {
      res.status(409).json({ error: "Archived quotes cannot be transitioned." });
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

    const { action, performedBy, notes } = body.data;
    const [pendingVoid] = await db
      .select({ id: deletionRequestsTable.id })
      .from(deletionRequestsTable)
      .where(
        and(
          eq(deletionRequestsTable.entityType, "paid_sale_void"),
          eq(deletionRequestsTable.entityId, quote.id),
          eq(deletionRequestsTable.organizationId, quote.organizationId),
          eq(deletionRequestsTable.status, "pending_keys"),
        ),
      )
      .limit(1);
    if (pendingVoid) {
      res.status(409).json({ error: "This quote has a pending paid-sale void request and cannot be transitioned." });
      return;
    }

    if (action === "close_draft") {
      if (quote.stage !== -1) {
        res.status(400).json({ error: "Only an Open Sales Draft (-1) can be closed unsent." });
        return;
      }
      // Return slabs to their originally assigned TCF Den
      for (const s of heldSlabs) {
        const restoreDen = s.originalDenCode ?? "2.1.0";
        const parts = restoreDen.split(".");
        const loc = Number(parts[1]) || 1;
        const slot = Number(parts[2]) || 0;
        await db
          .update(slabsTable)
          .set({
            whId: 2,
            whLocationId: loc,
            whSlot: slot,
            denCode: restoreDen,
            movementStage: 15,
            activeQuoteId: null,
          })
          .where(
            and(
              eq(slabsTable.id, s.id),
              eq(slabsTable.organizationId, quote.organizationId),
            ),
          );

        await recordSlabMemo({
          organizationId: quote.organizationId,
          slabId: s.id,
          slabRef: s.qbrSlabId,
          fromDen: s.denCode,
          toDen: restoreDen,
          fromStage: s.movementStage,
          toStage: 15,
          eventLabel: `Closed Sales Draft ${quote.quoteCode}: Returned to original Den ${restoreDen}`,
          performedBy,
          notes,
        });
      }
      await db
        .update(salesQuotesTable)
        .set({ stage: 0 })
        .where(
          and(
            eq(salesQuotesTable.id, quote.id),
            eq(salesQuotesTable.organizationId, quote.organizationId),
          ),
        );
    } else if (action === "send_quote") {
      if (quote.stage !== -1) {
        res.status(400).json({ error: "Only an Open Sales Draft (-1) can be emailed as a Sales Quote." });
        return;
      }
      const { wh2ZoneCount } = await getFacilityZoneCounts(
        req.tenant!.organizationId,
        req.tenant!.organizationName,
      );
      const resolved = resolveDenForStage(16, {
        quoteCode: quote.quoteCode,
        zoneCount: wh2ZoneCount,
      });
      const targetDen = resolved.denCode;
      for (const s of heldSlabs) {
        await db
          .update(slabsTable)
          .set({
            whId: 2,
            whLocationId: resolved.whLocationId,
            whSlot: null,
            denCode: targetDen,
            movementStage: 16,
          })
          .where(
            and(
              eq(slabsTable.id, s.id),
              eq(slabsTable.organizationId, quote.organizationId),
            ),
          );

        await recordSlabMemo({
          organizationId: quote.organizationId,
          slabId: s.id,
          slabRef: s.qbrSlabId,
          fromDen: s.denCode,
          toDen: targetDen,
          fromStage: s.movementStage,
          toStage: 16,
          eventLabel: `Sales Quote ${quote.quoteCode} emailed to client — moved to ${targetDen}`,
          performedBy,
          notes,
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
    } else if (action === "finalize_invoice") {
      if (quote.stage !== 1) {
        res.status(400).json({ error: "Only an active Sales Quote (Stage 1) can be finalized into a Sales Invoice." });
        return;
      }
      const existingInvoices = await db
        .select({ invoiceCode: salesInvoicesTable.invoiceCode })
        .from(salesInvoicesTable)
        .where(eq(salesInvoicesTable.organizationId, quote.organizationId));
      const invoiceSeq = existingInvoices.length + 1;
      const invoiceCode = buildInvoiceCode(quote.employeeInitials, invoiceSeq);
      const quoteItems = await db
        .select()
        .from(quoteLineItemsTable)
        .where(
          and(
            eq(quoteLineItemsTable.organizationId, quote.organizationId),
            eq(quoteLineItemsTable.quoteId, quote.id),
          ),
        );
      const taxLines = quoteItems.filter((item) => item.description.toLowerCase().startsWith("sales tax"));
      const processingLines = quoteItems.filter((item) =>
        item.description.toLowerCase().includes("processing fee"),
      );
      const salesTaxAmount = taxLines.reduce((sum, item) => sum + item.amount, 0);
      const processingFeeAmount = processingLines.reduce((sum, item) => sum + item.amount, 0);
      const clientId = await ensureQuoteClientLink(quote);
      if (clientId == null) {
        res.status(400).json({ error: "Select a saved client before finalizing this invoice." });
        return;
      }
      const appSettings = await getOrCreateAppSettings(quote.organizationId);
      const invoiceLines: FrozenInvoiceLine[] = quoteItems.map((item) => ({
        sourceQuoteLineItemId: item.id,
        lineNumber: item.lineNumber,
        lineType: item.lineType,
        slabId: item.slabId,
        description: item.description,
        amount: item.amount,
      }));
      await createSalesInvoiceSnapshot({
        quote,
        clientId,
        invoiceCode,
        pricingSnapshotVersion: taxLines.length || processingLines.length ? 1 : 0,
        refundWindowHours: appSettings.refundWindowHours,
        refundWindowConfigured: appSettings.refundWindowConfigured,
        pricing: {
          subtotal: quote.subtotal,
          discountAmount: quote.discountTotal,
          salesTaxRatePercent: rateFromLineDescription(taxLines[0]?.description),
          salesTaxAmount,
          paymentProcessingFeePercent: rateFromLineDescription(processingLines[0]?.description),
          processingFeeAmount,
          cashTotal: Math.round((quote.totalAmount - processingFeeAmount) * 100) / 100,
          totalAmount: quote.totalAmount,
        },
        lines: invoiceLines,
      });
      const { wh2ZoneCount } = await getFacilityZoneCounts(
        req.tenant!.organizationId,
        req.tenant!.organizationName,
      );
      const resolved = resolveDenForStage(17, {
        invoiceCode,
        zoneCount: wh2ZoneCount,
      });
      const targetDen = resolved.denCode;

      for (const s of heldSlabs) {
        await db
          .update(slabsTable)
          .set({
            whId: 2,
            whLocationId: resolved.whLocationId,
            whSlot: null,
            denCode: targetDen,
            movementStage: 17,
          })
          .where(
            and(
              eq(slabsTable.id, s.id),
              eq(slabsTable.organizationId, quote.organizationId),
            ),
          );

        await recordSlabMemo({
          organizationId: quote.organizationId,
          slabId: s.id,
          slabRef: s.qbrSlabId,
          fromDen: s.denCode,
          toDen: targetDen,
          fromStage: s.movementStage,
          toStage: 17,
          eventLabel: `Sales Invoice ${invoiceCode} finalized for Square payment`,
          performedBy,
          notes,
        });
      }
      await db
        .update(salesQuotesTable)
        .set({ stage: 2, invoiceCode, invoicedAt: new Date() })
        .where(
          and(
            eq(salesQuotesTable.id, quote.id),
            eq(salesQuotesTable.organizationId, quote.organizationId),
          ),
        );
    } else if (action === "start_payment") {
      if (quote.stage !== 2) {
        res.status(400).json({ error: "Only a Sales Invoice (Stage 2) can enter payment processing." });
        return;
      }
      const { wh2ZoneCount } = await getFacilityZoneCounts(
        req.tenant!.organizationId,
        req.tenant!.organizationName,
      );
      const resolved = resolveDenForStage(18, { zoneCount: wh2ZoneCount });
      for (const s of heldSlabs) {
        await db
          .update(slabsTable)
          .set({
            whId: 2,
            whLocationId: resolved.whLocationId,
            whSlot: null,
            denCode: resolved.denCode,
            movementStage: 18,
          })
          .where(
            and(
              eq(slabsTable.id, s.id),
              eq(slabsTable.organizationId, quote.organizationId),
            ),
          );

        await recordSlabMemo({
          organizationId: quote.organizationId,
          slabId: s.id,
          slabRef: s.qbrSlabId,
          fromDen: s.denCode,
          toDen: resolved.denCode,
          fromStage: s.movementStage,
          toStage: 18,
          eventLabel: `Sales Invoice ${quote.invoiceCode ?? quote.quoteCode} In Payment — Movement Memo appended to Client Packing List`,
          performedBy,
          notes,
        });
      }
      await db
        .update(salesQuotesTable)
        .set({ stage: 3 })
        .where(
          and(
            eq(salesQuotesTable.id, quote.id),
            eq(salesQuotesTable.organizationId, quote.organizationId),
          ),
        );
      if (!quote.paymentUrl) {
        try {
          await generateAndPersistPaymentLink(
            quote.id,
            req.tenant!.organizationId,
            req.tenant!.organizationSlug,
          );
        } catch {
          // Stage transition succeeds even if external payment provider is unavailable.
        }
      }
    } else if (action === "mark_paid") {
      if (quote.stage !== 2 && quote.stage !== 3) {
        res.status(400).json({ error: "Invoice must be in Stage 2 or Stage 3 to be marked Paid In Full." });
        return;
      }
      const now = new Date();
      const txId = buildTransactionId(quote.invoiceCode ?? quote.quoteCode, now);
      const [invoice] = await db
        .select()
        .from(salesInvoicesTable)
        .where(
          and(
            eq(salesInvoicesTable.organizationId, quote.organizationId),
            eq(salesInvoicesTable.sourceQuoteId, quote.id),
          ),
        )
        .limit(1);
      await db.insert(paymentTransactionsTable).values({
        organizationId: quote.organizationId,
        salesQuoteId: invoice ? null : quote.id,
        salesInvoiceId: invoice?.id ?? null,
        provider: "manual",
        paymentMethod: "manual",
        status: "paid",
        amount: invoice?.totalAmount ?? quote.totalAmount,
        currency: invoice?.currency ?? "USD",
        externalReference: txId,
        recordedBy: performedBy,
        paidAt: now,
      });
      if (invoice) {
        await db
          .update(salesInvoicesTable)
          .set({ status: "paid", paidAt: now })
          .where(
            and(
              eq(salesInvoicesTable.id, invoice.id),
              eq(salesInvoicesTable.organizationId, quote.organizationId),
            ),
          );
      }
      for (const s of heldSlabs) {
        await db
          .update(slabsTable)
          .set({
            whId: 3,
            whLocationId: 0,
            whSlot: 0,
            denCode: "3.0.0",
            movementStage: 19,
          })
          .where(
            and(
              eq(slabsTable.id, s.id),
              eq(slabsTable.organizationId, quote.organizationId),
            ),
          );

        await recordSlabMemo({
          organizationId: quote.organizationId,
          slabId: s.id,
          slabRef: s.qbrSlabId,
          fromDen: s.denCode,
          toDen: "3.0.0",
          fromStage: s.movementStage,
          toStage: 19,
          eventLabel: `SOLD: Paid in full (${txId}) — Client Packing List issued`,
          performedBy,
          notes,
        });
      }
      await db
        .update(salesQuotesTable)
        .set({ stage: 4, transactionId: txId, paidAt: now })
        .where(
          and(
            eq(salesQuotesTable.id, quote.id),
            eq(salesQuotesTable.organizationId, quote.organizationId),
          ),
        );
    } else if (action === "close_sale") {
      if (quote.stage !== 4) {
        res.status(400).json({ error: "Only a Paid In Full invoice (Stage 4) can be closed to final (3.0.1)." });
        return;
      }
      for (const s of heldSlabs) {
        await db
          .update(slabsTable)
          .set({
            whId: 3,
            whLocationId: 0,
            whSlot: 1,
            denCode: "3.0.1",
            movementStage: 20,
          })
          .where(
            and(
              eq(slabsTable.id, s.id),
              eq(slabsTable.organizationId, quote.organizationId),
            ),
          );

        await recordSlabMemo({
          organizationId: quote.organizationId,
          slabId: s.id,
          slabRef: s.qbrSlabId,
          fromDen: s.denCode,
          toDen: "3.0.1",
          fromStage: s.movementStage,
          toStage: 20,
          eventLabel: "CLOSED: Sale manually moved to Final Den (AR / Finance)",
          performedBy,
          notes,
        });
      }
      const [invoice] = await db
        .select({ id: salesInvoicesTable.id })
        .from(salesInvoicesTable)
        .where(
          and(
            eq(salesInvoicesTable.organizationId, quote.organizationId),
            eq(salesInvoicesTable.sourceQuoteId, quote.id),
          ),
        )
        .limit(1);
      if (invoice) {
        await db
          .update(salesInvoicesTable)
          .set({ status: "closed" })
          .where(
            and(
              eq(salesInvoicesTable.id, invoice.id),
              eq(salesInvoicesTable.organizationId, quote.organizationId),
            ),
          );
      }
      await db
        .update(salesQuotesTable)
        .set({ stage: 5 })
        .where(
          and(
            eq(salesQuotesTable.id, quote.id),
            eq(salesQuotesTable.organizationId, quote.organizationId),
          ),
        );
    } else if (action === "cancel_quote") {
      if (quote.stage < 1 || quote.stage > 3) {
        res.status(400).json({ error: "Only sent quotes or unpaid invoices (Stages 1–3) can be cancelled back to Den 2.0.2." });
        return;
      }
      // Per NQT Standard: slabs on closed/cancelled sent quotes & invoices return to 2.0.2 for re-slotting
      for (const s of heldSlabs) {
        await db
          .update(slabsTable)
          .set({
            whId: 2,
            whLocationId: 0,
            whSlot: 2,
            denCode: "2.0.2",
            movementStage: 14,
            activeQuoteId: null,
          })
          .where(
            and(
              eq(slabsTable.id, s.id),
              eq(slabsTable.organizationId, quote.organizationId),
            ),
          );

        await recordSlabMemo({
          organizationId: quote.organizationId,
          slabId: s.id,
          slabRef: s.qbrSlabId,
          fromDen: s.denCode,
          toDen: "2.0.2",
          fromStage: s.movementStage,
          toStage: 14,
          eventLabel: `Quote/Invoice ${quote.invoiceCode ?? quote.quoteCode} cancelled — returned to 2.0.2 (TCF-HOLD-IN) for re-slotting`,
          performedBy,
          notes,
        });
      }
      await db
        .update(salesQuotesTable)
        .set({ stage: 0, cancelledAt: new Date() })
        .where(
          and(
            eq(salesQuotesTable.id, quote.id),
            eq(salesQuotesTable.organizationId, quote.organizationId),
          ),
        );
      const [invoice] = await db
        .select({ id: salesInvoicesTable.id })
        .from(salesInvoicesTable)
        .where(
          and(
            eq(salesInvoicesTable.organizationId, quote.organizationId),
            eq(salesInvoicesTable.sourceQuoteId, quote.id),
          ),
        )
        .limit(1);
      if (invoice) {
        await db
          .update(salesInvoicesTable)
          .set({ status: "cancelled" })
          .where(
            and(
              eq(salesInvoicesTable.id, invoice.id),
              eq(salesInvoicesTable.organizationId, quote.organizationId),
            ),
          );
        await db
          .update(paymentTransactionsTable)
          .set({ status: "voided" })
          .where(
            and(
              eq(paymentTransactionsTable.organizationId, quote.organizationId),
              eq(paymentTransactionsTable.salesInvoiceId, invoice.id),
              eq(paymentTransactionsTable.status, "pending"),
            ),
          );
      }
    }

    const detail = await buildQuoteDetail(quote.id, quote.organizationId);
    res.json(detail);
  } catch (err) {
    next(err);
  }
});

async function generateAndPersistPaymentLink(
  quoteId: number,
  organizationId: number,
  organizationSlug: string,
) {
  const [quote] = await db
    .select()
    .from(salesQuotesTable)
    .where(
      and(
        eq(salesQuotesTable.id, quoteId),
        eq(salesQuotesTable.organizationId, organizationId),
      ),
    );
  if (!quote) return null;

  const items = await db
    .select()
    .from(quoteLineItemsTable)
    .where(and(eq(quoteLineItemsTable.quoteId, quote.id), eq(quoteLineItemsTable.organizationId, quote.organizationId)));

  const feeItem = items.find(
    (li) => li.lineType === "sales_metadata" && li.description.toLowerCase().includes("processing fee"),
  );
  const slabCount = items.filter((li) => li.lineType === "inventory" && li.slabId != null).length;
  const [invoice] = await db
    .select()
    .from(salesInvoicesTable)
    .where(
      and(
        eq(salesInvoicesTable.organizationId, organizationId),
        eq(salesInvoicesTable.sourceQuoteId, quote.id),
      ),
    )
    .limit(1);
  const cashTotalUsd =
    invoice
      ? invoice.cashTotal
      : feeItem && feeItem.amount > 0
      ? Math.round((quote.totalAmount - feeItem.amount) * 100) / 100
      : quote.totalAmount;

  const providerConfig = await loadDecryptedPaymentProvider(organizationSlug, organizationId);
  const adapter = PAYMENT_PROVIDER_REGISTRY[providerConfig.provider];

  if (!providerConfig.enabled) {
    return {
      provider: providerConfig.provider,
      providerName: adapter.name,
      status: "not_configured" as const,
      paymentUrl: null,
      externalInvoiceId: null,
      message: `${adapter.name} is currently disabled in /settings. Enable a hosted payment provider to generate checkout links.`,
    };
  }

  const refCode = invoice?.invoiceCode ?? quote.invoiceCode ?? quote.quoteCode;
  const result = await adapter.createInvoicePaymentLink(providerConfig, {
    invoiceCode: refCode,
    quoteCode: quote.quoteCode,
    clientName: quote.clientName,
    clientEmail: quote.clientEmail ?? null,
    totalAmountUsd: invoice?.totalAmount ?? quote.totalAmount,
    cashTotalUsd,
    description: `${invoice || quote.invoiceCode ? "Sales Invoice" : "Sales Quote"} ${refCode} (${slabCount} slab(s))`,
  });

  if (result.paymentUrl) {
    if (invoice) {
      await db
        .update(salesInvoicesTable)
        .set({
          paymentUrl: result.paymentUrl,
          paymentProviderName: result.providerName,
        })
        .where(
          and(
            eq(salesInvoicesTable.id, invoice.id),
            eq(salesInvoicesTable.organizationId, organizationId),
          ),
        );
      await db.insert(paymentTransactionsTable).values({
        organizationId,
        salesInvoiceId: invoice.id,
        provider: providerConfig.provider,
        paymentMethod: "card",
        status: "pending",
        amount: invoice.totalAmount,
        currency: invoice.currency,
        recordedBy: "SALES_REP",
      });
    } else {
      await db
        .update(salesQuotesTable)
        .set({
          paymentUrl: result.paymentUrl,
          paymentProviderName: result.providerName,
        })
        .where(
          and(
            eq(salesQuotesTable.id, quote.id),
            eq(salesQuotesTable.organizationId, organizationId),
          ),
        );
      await db.insert(paymentTransactionsTable).values({
        organizationId,
        salesQuoteId: quote.id,
        provider: providerConfig.provider,
        paymentMethod: "card",
        status: "pending",
        amount: quote.totalAmount,
        currency: "USD",
        recordedBy: "SALES_REP",
      });
    }
  }

  return result;
}

router.post("/quotes/:id/payment-link", async (req, res, next) => {
  try {
    const params = CreateQuotePaymentLinkParams.safeParse({ id: Number(req.params.id) });
    if (!params.success || params.data.id <= 0) {
      res.status(400).json({ error: "Invalid quote ID." });
      return;
    }

    const result = await generateAndPersistPaymentLink(
      params.data.id,
      req.tenant!.organizationId,
      req.tenant!.organizationSlug,
    );
    if (!result) {
      res.status(404).json({ error: "Quote not found." });
      return;
    }

    res.json(CreateQuotePaymentLinkResponse.parse(result));
  } catch (err) {
    next(err);
  }
});

export default router;
