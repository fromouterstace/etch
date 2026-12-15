import { Router, type IRouter } from "express";
import { postCogsForSoldSlabs } from "../lib/auto-cogs";
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
  db,
  birthstonesTable,
  slabsTable,
  salesQuotesTable,
  clientsTable,
  quoteLineItemsTable,
  salesInvoicesTable,
  salesInvoiceItemsTable,
  paymentTransactionsTable,
  movementMemosTable,
  deletionRequestsTable,
  quoteEditEventsTable,
  shipToContactsTable,
} from "@workspace/db";
import {
  loadSlabMaterialDetails,
  type MaterialCatalogEntry,
} from "../lib/material-catalog";
import {
  claimReservedSlabRow,
  claimReservedSlabRowsBatch,
  lockAvailableShowroomSlabs,
  recordSlabMemo,
  recordSlabMemosBatch,
  releaseReservedSlabRowsBatch,
} from "../lib/slab-reservation";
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
  EditSalesQuoteParams,
  EditSalesQuoteBody,
  EditSalesQuoteResponse,
  ListSalesQuoteEditHistoryParams,
  ListSalesQuoteEditHistoryResponse,
} from "@workspace/api-zod";
import {
  QUOTE_STAGE_LABELS,
  buildQuoteCode,
  buildInvoiceCode,
  buildTransactionId,
  extractInitialsFromUserCode,
} from "../lib/nqt-standards";
import { mapMemoRow } from "./dashboard";
import { getOrCreateAppSettings, loadDecryptedPaymentProvider } from "./settings";
import { PAYMENT_PROVIDER_REGISTRY } from "../lib/payment-providers";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { assertSalesObjectOwner } from "../lib/sales-ownership";
import { createSalesInvoiceSnapshot, ensureQuoteClientLink } from "../lib/sales-invoice-ledger";
import type { FrozenInvoiceLine } from "../lib/sales-invoice-ledger";
import { computeQuotePricing } from "./sales-quote-builder";

const router: IRouter = Router();

function rateFromLineDescription(description: string | undefined): number {
  const match = description?.match(/\((\d+(?:\.\d+)?)%\)/);
  return match ? Number(match[1]) : 0;
}

function parseOptionalPagination(query: Record<string, unknown>): {
  limit?: number;
  offset?: number;
} {
  const rawLimit = query.limit !== undefined ? Number(query.limit) : NaN;
  const rawOffset = query.offset !== undefined ? Number(query.offset) : NaN;
  return {
    limit: Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 1000) : undefined,
    offset: Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : undefined,
  };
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

function formatQuoteShipToAndDeposit(quote: typeof salesQuotesTable.$inferSelect) {
  const depositPercent = quote.depositPercent ?? 50;
  return {
    shipToContactId: quote.shipToContactId ?? null,
    shipToName: quote.shipToName ?? null,
    shipToCompany: quote.shipToCompany ?? null,
    shipToEmail: quote.shipToEmail ?? null,
    shipToPhone: quote.shipToPhone ?? null,
    shipToAddress: quote.shipToAddress ?? null,
    depositPercent,
    depositAmount: Math.round(quote.totalAmount * (depositPercent / 100) * 100) / 100,
  };
}

function formatQuoteDetailHeader(
  quote: typeof salesQuotesTable.$inferSelect,
  slabCount: number,
) {
  return {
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
    ...formatQuoteShipToAndDeposit(quote),
    slabCount,
    status: quote.status,
    quotedAt: quote.quotedAt ? quote.quotedAt.toISOString() : null,
    invoicedAt: quote.invoicedAt ? quote.invoicedAt.toISOString() : null,
    cancelledAt: quote.cancelledAt ? quote.cancelledAt.toISOString() : null,
    paidAt: quote.paidAt ? quote.paidAt.toISOString() : null,
    createdAt: quote.createdAt.toISOString(),
  };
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
    quote: formatQuoteDetailHeader(quote, slabIds.length),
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
    const { limit, offset } = parseOptionalPagination(req.query as Record<string, unknown>);
    const whereClauses = [
      eq(salesQuotesTable.organizationId, organizationId),
      eq(salesQuotesTable.status, 1),
    ];
    if (parsed.data.stage !== undefined) {
      whereClauses.push(eq(salesQuotesTable.stage, parsed.data.stage));
    }

    const baseQuotesQuery = db
      .select()
      .from(salesQuotesTable)
      .where(and(...whereClauses))
      .orderBy(desc(salesQuotesTable.createdAt));

    const quotes =
      limit !== undefined && offset !== undefined
        ? await baseQuotesQuery.limit(limit).offset(offset)
        : limit !== undefined
          ? await baseQuotesQuery.limit(limit)
          : offset !== undefined
            ? await baseQuotesQuery.offset(offset)
            : await baseQuotesQuery;

    const quoteIds = quotes.map((q) => q.id);
    const slabCountRows = quoteIds.length
      ? await db
          .select({
            quoteId: quoteLineItemsTable.quoteId,
            slabCount: sql<number>`count(*)::int`,
          })
          .from(quoteLineItemsTable)
          .where(
            and(
              eq(quoteLineItemsTable.organizationId, organizationId),
              inArray(quoteLineItemsTable.quoteId, quoteIds),
              eq(quoteLineItemsTable.lineType, "inventory"),
              isNotNull(quoteLineItemsTable.slabId),
            ),
          )
          .groupBy(quoteLineItemsTable.quoteId)
      : [];

    const slabCountByQuote = new Map<number, number>(
      slabCountRows.map((row) => [row.quoteId, Number(row.slabCount ?? 0)]),
    );

    const result = quotes.map((q) => ({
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

    res.json(result);
  } catch (err) {
    next(err);
  }
});

async function upsertQuoteClientRecord(
  organizationId: number,
  input: { clientName: string; clientEmail?: string | null; clientPhone?: string | null },
): Promise<number> {
  const clientName = input.clientName.trim().replace(/\s+/g, " ");
  const email = input.clientEmail?.trim() || null;
  const phone = input.clientPhone?.trim() || null;
  const [client] = await db
    .insert(clientsTable)
    .values({
      organizationId,
      nameKey: clientName.normalize("NFKC").toLowerCase(),
      name: clientName,
      email,
      phone,
      status: 1,
    })
    .onConflictDoUpdate({
      target: [clientsTable.organizationId, clientsTable.nameKey],
      set: {
        name: clientName,
        status: 1,
        ...(email ? { email } : {}),
        ...(phone ? { phone } : {}),
        updatedAt: new Date(),
      },
    })
    .returning({ id: clientsTable.id });
  return client!.id;
}

function formatQuoteSlabDescription(
  material: typeof birthstonesTable.$inferSelect | MaterialCatalogEntry | undefined,
  slab: { qbrSlabId: string; sqFt: number },
  customDescription?: string | null,
): string {
  if (customDescription) return customDescription;
  return `${material?.stoneSpeciesName ?? "Stone"} ${material?.stoneClassName ?? ""} (${slab.qbrSlabId}) — ${slab.sqFt} sq ft`;
}

async function lockInitialQuoteSlabs(input: {
  organizationId: number;
  quoteId: number;
  quoteCode: string;
  clientName: string;
  salesRepUserId: string;
  selectedSlabs: Array<typeof slabsTable.$inferSelect>;
  materialDetailsBySlabId: Map<
    number,
    typeof birthstonesTable.$inferSelect | MaterialCatalogEntry
  >;
}): Promise<void> {
  if (input.selectedSlabs.length === 0) return;

  const lineItemsToInsert: Array<typeof quoteLineItemsTable.$inferInsert> = [];
  const claimItems: Array<{ slab: typeof slabsTable.$inferSelect; retailPrice: number }> = [];
  let oddLine = 1;
  for (const s of input.selectedSlabs) {
    const materialDetails = input.materialDetailsBySlabId.get(s.id);
    const price = s.salesQuotePrice ?? Math.round((materialDetails?.defaultPricePerSqFt ?? 100) * s.sqFt);
    lineItemsToInsert.push({
      organizationId: input.organizationId,
      quoteId: input.quoteId,
      lineNumber: oddLine,
      lineType: "inventory",
      slabId: s.id,
      description: `${materialDetails?.stoneSpeciesName ?? "Stone"} ${materialDetails?.stoneClassName ?? ""} ${materialDetails?.stoneFinishName ?? ""} (${s.qbrSlabId}) — ${s.sqFt} sq ft`,
      amount: price,
    });
    claimItems.push({ slab: s, retailPrice: price });
    oddLine += 2;
  }

  await db.insert(quoteLineItemsTable).values(lineItemsToInsert);

  const claimedIds = await claimReservedSlabRowsBatch({
    organizationId: input.organizationId,
    quoteId: input.quoteId,
    nextStage: 15,
    items: claimItems,
  });
  const missed = input.selectedSlabs.find((s) => !claimedIds.has(s.id));
  if (missed) {
    throw new Error(`Slab ${missed.qbrSlabId} was reserved by another quote.`);
  }

  await recordSlabMemosBatch(
    input.organizationId,
    input.selectedSlabs.map((s) => ({
      slabId: s.id,
      slabRef: s.qbrSlabId,
      fromDen: s.denCode,
      toDen: s.denCode,
      fromStage: 15,
      toStage: 15,
      eventLabel: `Open Sales Draft ${input.quoteCode}: Slab reserved for ${input.clientName}`,
      performedBy: input.salesRepUserId,
      notes: `Physical location preserved at Bay ${s.denCode}; availability locked to draft ${input.quoteCode}.`,
    })),
  );
}

router.post("/quotes", async (req, res, next) => {
  try {
    const parsed = CreateQuoteBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const d = parsed.data;
    const organizationId = getTenantOrgId(req);
    const locked = await lockAvailableShowroomSlabs(organizationId, d.slabIds);
    if (!locked.ok) {
      res.status(locked.status).json({ error: locked.error });
      return;
    }
    const selectedSlabs = locked.slabs;

    const initials = extractInitialsFromUserCode(d.salesRepUserId);
    const existingQuotes = await db
      .select({ id: salesQuotesTable.id })
      .from(salesQuotesTable)
      .where(eq(salesQuotesTable.organizationId, organizationId));
    const dailySeq = existingQuotes.length + 1;
    const now = new Date();
    const quoteCode = buildQuoteCode(
      initials,
      dailySeq,
      now,
      req.tenant!.organizationTimeZone,
    );
    const clientId = await upsertQuoteClientRecord(organizationId, d);

    const [created] = await db
      .insert(salesQuotesTable)
      .values({
        organizationId,
        quoteCode,
        clientId,
        clientName: d.clientName,
        clientEmail: d.clientEmail ?? null,
        clientPhone: d.clientPhone ?? null,
        employeeInitials: initials,
        salesRepUserId: d.salesRepUserId,
        stage: -1, // Open Sales Draft
        status: 1,
        createdAt: now,
      })
      .returning();

    const materialDetailsBySlabId = await loadSlabMaterialDetails(
      organizationId,
      selectedSlabs,
    );

    // Insert ODD line items for inventory slabs (1, 3, 5, ...) and lock slabs to Den 2.0.2
    await lockInitialQuoteSlabs({
      organizationId,
      quoteId: created!.id,
      quoteCode,
      clientName: d.clientName,
      salesRepUserId: d.salesRepUserId,
      selectedSlabs,
      materialDetailsBySlabId,
    });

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

router.get("/quotes/:id/edit-history", async (req, res, next) => {
  try {
    const params = ListSalesQuoteEditHistoryParams.safeParse({ id: Number(req.params.id) });
    if (!params.success) {
      res.status(400).json({ error: "Invalid quote ID." });
      return;
    }
    const organizationId = getTenantOrgId(req);
    const [quote] = await db
      .select({ id: salesQuotesTable.id })
      .from(salesQuotesTable)
      .where(and(
        eq(salesQuotesTable.id, params.data.id),
        eq(salesQuotesTable.organizationId, organizationId),
      ));
    if (!quote) {
      res.status(404).json({ error: "Quote not found." });
      return;
    }
    const events = await db
      .select({
        id: quoteEditEventsTable.id,
        actorUserCode: quoteEditEventsTable.actorUserCode,
        reason: quoteEditEventsTable.reason,
        beforeState: quoteEditEventsTable.beforeState,
        afterState: quoteEditEventsTable.afterState,
        createdAt: quoteEditEventsTable.createdAt,
      })
      .from(quoteEditEventsTable)
      .where(and(
        eq(quoteEditEventsTable.organizationId, organizationId),
        eq(quoteEditEventsTable.quoteId, quote.id),
      ))
      .orderBy(desc(quoteEditEventsTable.createdAt), desc(quoteEditEventsTable.id))
      .limit(50);
    res.json(ListSalesQuoteEditHistoryResponse.parse({
      events: events.map((event) => ({ ...event, createdAt: event.createdAt.toISOString() })),
    }));
  } catch (err) {
    next(err);
  }
});

// eslint-disable-next-line complexity, sonarjs/cognitive-complexity -- keep quote, slab, invoice and audit writes in one tenant transaction.
router.patch("/quotes/:id/edit", async (req, res, next) => {
  try {
    const params = EditSalesQuoteParams.safeParse({ id: Number(req.params.id) });
    const body = EditSalesQuoteBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: "Invalid quote edit." });
      return;
    }
    const organizationId = getTenantOrgId(req);
    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(and(
        eq(salesQuotesTable.id, params.data.id),
        eq(salesQuotesTable.organizationId, organizationId),
      ));
    if (!quote) {
      res.status(404).json({ error: "Quote not found." });
      return;
    }
    const ownerCheck = await assertSalesObjectOwner(req, quote.salesRepUserId, "sales quote");
    if (!ownerCheck.ok) {
      res.status(ownerCheck.status).json({ error: ownerCheck.error });
      return;
    }
    if (quote.status !== 1 || ![-1, 1, 2].includes(quote.stage)) {
      res.status(409).json({ error: "Only open drafts, quotes, and unpaid invoices can be edited." });
      return;
    }

    const [invoice] = await db
      .select()
      .from(salesInvoicesTable)
      .where(and(
        eq(salesInvoicesTable.organizationId, organizationId),
        eq(salesInvoicesTable.sourceQuoteId, quote.id),
      ))
      .limit(1);
    const payments = await db
      .select({ status: paymentTransactionsTable.status })
      .from(paymentTransactionsTable)
      .where(and(
        eq(paymentTransactionsTable.organizationId, organizationId),
        invoice
          ? eq(paymentTransactionsTable.salesInvoiceId, invoice.id)
          : eq(paymentTransactionsTable.salesQuoteId, quote.id),
      ));
    if (
      invoice?.paymentUrl ||
      quote.paymentUrl ||
      payments.some((payment) => ["pending", "paid", "refunded"].includes(payment.status))
    ) {
      res.status(409).json({ error: "This record has a live checkout link or payment activity. Close or complete checkout before editing." });
      return;
    }
    if (invoice && invoice.status !== "issued") {
      res.status(409).json({ error: "Only unpaid issued invoices can be edited." });
      return;
    }

    const normalizedItems = body.data.items.map((item) => ({
      ...item,
      description: item.description.trim(),
      amount: Math.round(item.amount * 100) / 100,
      slabId: item.slabId ?? null,
    }));
    if (normalizedItems.some((item) =>
      !item.description ||
      (item.lineType === "inventory" && (!item.slabId || item.amount <= 0)) ||
      (item.lineType === "sales_metadata" && item.slabId != null)
    )) {
      res.status(400).json({ error: "Slab lines need a slab and positive price; other lines cannot reference a slab." });
      return;
    }
    const selectedSlabIds = normalizedItems
      .filter((item) => item.lineType === "inventory")
      .map((item) => item.slabId!);
    if (selectedSlabIds.length === 0 || new Set(selectedSlabIds).size !== selectedSlabIds.length) {
      res.status(400).json({ error: "Keep at least one slab and include each slab only once." });
      return;
    }

    const oldItems = await db
      .select()
      .from(quoteLineItemsTable)
      .where(and(
        eq(quoteLineItemsTable.organizationId, organizationId),
        eq(quoteLineItemsTable.quoteId, quote.id),
      ));
    const oldSlabIds = oldItems
      .filter((item) => item.lineType === "inventory" && item.slabId != null)
      .map((item) => item.slabId!);
    const oldSet = new Set(oldSlabIds);
    const selectedSet = new Set(selectedSlabIds);
    const addedSlabIds = selectedSlabIds.filter((slabId) => !oldSet.has(slabId));
    const removedSlabIds = oldSlabIds.filter((slabId) => !selectedSet.has(slabId));
    const lockedNew = addedSlabIds.length
      ? await lockAvailableShowroomSlabs(organizationId, addedSlabIds)
      : { ok: true as const, slabs: [] as Array<typeof slabsTable.$inferSelect> };
    if (!lockedNew.ok) {
      res.status(lockedNew.status).json({ error: lockedNew.error });
      return;
    }
    const allSlabs = await db
      .select()
      .from(slabsTable)
      .where(and(
        eq(slabsTable.organizationId, organizationId),
        inArray(slabsTable.id, [...new Set([...oldSlabIds, ...addedSlabIds])]),
      ));
    const slabById = new Map(allSlabs.map((slab) => [slab.id, slab]));
    if (removedSlabIds.some((slabId) => slabById.get(slabId)?.activeQuoteId !== quote.id)) {
      res.status(409).json({ error: "A slab reservation changed. Reload the quote and try again." });
      return;
    }

    const beforeState = {
      client: { name: quote.clientName, email: quote.clientEmail, phone: quote.clientPhone },
      shipTo: {
        name: quote.shipToName,
        company: quote.shipToCompany,
        email: quote.shipToEmail,
        phone: quote.shipToPhone,
        address: quote.shipToAddress,
      },
      items: oldItems.map(({ lineType, slabId, description, amount }) => ({ lineType, slabId, description, amount })),
      invoice: invoice ? {
        invoiceCode: invoice.invoiceCode,
        subtotal: invoice.subtotal,
        discountTotal: invoice.discountTotal,
        totalAmount: invoice.totalAmount,
      } : null,
    };

    const removedSlabs = removedSlabIds.flatMap((slabId) => {
      const slab = slabById.get(slabId);
      return slab ? [slab] : [];
    });
    if (removedSlabs.length > 0) {
      const releasedDenBySlabId = await releaseReservedSlabRowsBatch(organizationId, removedSlabs);
      await recordSlabMemosBatch(
        organizationId,
        removedSlabs.map((slab) => ({
          slabId: slab.id,
          slabRef: slab.qbrSlabId,
          fromDen: slab.denCode,
          toDen: releasedDenBySlabId.get(slab.id) ?? slab.denCode,
          fromStage: slab.movementStage,
          toStage: 15,
          eventLabel: `Slab removed from ${quote.quoteCode} during audited edit`,
          performedBy: req.tenant!.userCode,
          notes: `Edit reason: ${body.data.reason.trim()}`,
        })),
      );
    }
    const targetStage = quote.stage === -1 ? 15 : quote.stage === 1 ? 16 : 17;
    if (lockedNew.slabs.length > 0) {
      const requestedBySlabId = new Map(
        normalizedItems.flatMap((item) => (item.slabId != null ? [[item.slabId, item] as const] : [])),
      );
      const claimedIds = await claimReservedSlabRowsBatch({
        organizationId,
        quoteId: quote.id,
        nextStage: targetStage,
        items: lockedNew.slabs.map((slab) => ({
          slab,
          retailPrice: requestedBySlabId.get(slab.id)!.amount,
        })),
      });
      const missed = lockedNew.slabs.find((slab) => !claimedIds.has(slab.id));
      if (missed) {
        throw new Error(`Could not reserve slab ${missed.qbrSlabId} during quote edit.`);
      }
      await recordSlabMemosBatch(
        organizationId,
        lockedNew.slabs.map((slab) => ({
          slabId: slab.id,
          slabRef: slab.qbrSlabId,
          fromDen: slab.denCode,
          toDen: slab.denCode,
          fromStage: 15,
          toStage: targetStage,
          eventLabel: `Slab added to ${quote.quoteCode} during audited edit`,
          performedBy: req.tenant!.userCode,
          notes: `Edit reason: ${body.data.reason.trim()}`,
        })),
      );
    }

    const clientId = await upsertQuoteClientRecord(organizationId, {
      clientName: body.data.clientName,
      clientEmail: body.data.clientEmail,
      clientPhone: body.data.clientPhone,
    });
    let shipToContactId: number | null = null;
    const shipToName = body.data.shipToName?.trim() || null;
    const shipToCompany = body.data.shipToCompany?.trim() || null;
    const shipToEmail = body.data.shipToEmail?.trim() || null;
    const shipToPhone = body.data.shipToPhone?.trim() || null;
    const shipToAddress = body.data.shipToAddress?.trim() || null;
    if (shipToName && shipToCompany && shipToEmail && shipToPhone) {
      const [existingShipTo] = await db
        .select({ id: shipToContactsTable.id })
        .from(shipToContactsTable)
        .where(and(
          eq(shipToContactsTable.organizationId, organizationId),
          eq(shipToContactsTable.clientId, clientId),
          eq(shipToContactsTable.name, shipToName),
          eq(shipToContactsTable.email, shipToEmail),
        ))
        .limit(1);
      if (existingShipTo) {
        shipToContactId = existingShipTo.id;
        await db.update(shipToContactsTable)
          .set({ company: shipToCompany, phone: shipToPhone, address: shipToAddress, status: 1 })
          .where(and(
            eq(shipToContactsTable.id, existingShipTo.id),
            eq(shipToContactsTable.organizationId, organizationId),
          ));
      } else {
        const [createdShipTo] = await db.insert(shipToContactsTable).values({
          organizationId,
          clientId,
          name: shipToName,
          company: shipToCompany,
          email: shipToEmail,
          phone: shipToPhone,
          address: shipToAddress,
          status: 1,
        }).returning({ id: shipToContactsTable.id });
        shipToContactId = createdShipTo?.id ?? null;
      }
    }

    await db.delete(quoteLineItemsTable).where(and(
      eq(quoteLineItemsTable.organizationId, organizationId),
      eq(quoteLineItemsTable.quoteId, quote.id),
    ));
    let nextInventoryLine = 1;
    let nextMetadataLine = 2;
    const insertedItems: Array<typeof quoteLineItemsTable.$inferSelect> = [];
    for (const item of normalizedItems) {
      const lineNumber = item.lineType === "inventory" ? nextInventoryLine : nextMetadataLine;
      if (item.lineType === "inventory") nextInventoryLine += 2;
      else nextMetadataLine += 2;
      const [createdItem] = await db.insert(quoteLineItemsTable).values({
        organizationId,
        quoteId: quote.id,
        lineNumber,
        lineType: item.lineType,
        slabId: item.slabId,
        description: item.description,
        amount: item.amount,
      }).returning();
      if (createdItem) insertedItems.push(createdItem);
    }
    const subtotal = Math.round(insertedItems
      .filter((item) => item.amount > 0)
      .reduce((sum, item) => sum + item.amount, 0) * 100) / 100;
    const discountAmount = Math.round(insertedItems
      .filter((item) => item.amount < 0)
      .reduce((sum, item) => sum + Math.abs(item.amount), 0) * 100) / 100;
    const quotePricing = invoice
      ? computeQuotePricing({
          subtotal,
          discountMode: "amount",
          discountValue: discountAmount,
          salesTaxRatePercent: invoice.salesTaxRatePercent,
          paymentProcessingFeePercent: invoice.processingFeeRatePercent,
        })
      : null;
    const totalAmount = quotePricing?.totalAmount ?? Math.max(0, Math.round((subtotal - discountAmount) * 100) / 100);

    await db.update(salesQuotesTable).set({
      clientId,
      clientName: body.data.clientName.trim(),
      clientEmail: body.data.clientEmail?.trim() || null,
      clientPhone: body.data.clientPhone?.trim() || null,
      shipToContactId,
      shipToName,
      shipToCompany,
      shipToEmail,
      shipToPhone,
      shipToAddress,
      subtotal,
      discountTotal: quotePricing?.discountAmount ?? discountAmount,
      totalAmount,
    }).where(and(
      eq(salesQuotesTable.id, quote.id),
      eq(salesQuotesTable.organizationId, organizationId),
    ));

    if (invoice && quotePricing) {
      await db.delete(salesInvoiceItemsTable).where(and(
        eq(salesInvoiceItemsTable.organizationId, organizationId),
        eq(salesInvoiceItemsTable.invoiceId, invoice.id),
      ));
      const slabRows = allSlabs;
      const slabMap = new Map(slabRows.map((slab) => [slab.id, slab]));
      const invoiceLines: Array<typeof salesInvoiceItemsTable.$inferInsert> = insertedItems.map((item) => ({
        organizationId,
        invoiceId: invoice.id,
        sourceQuoteLineItemId: item.id,
        lineNumber: item.lineNumber,
        lineType: item.lineType,
        slabId: item.slabId,
        slabQbrId: item.slabId == null ? null : slabMap.get(item.slabId)?.qbrSlabId ?? null,
        slabSqFt: item.slabId == null ? null : slabMap.get(item.slabId)?.sqFt ?? null,
        description: item.description,
        amount: item.amount,
      }));
      let nextExtraLine = Math.max(0, ...invoiceLines.map((item) => item.lineNumber)) + 2;
      if (nextExtraLine % 2 !== 0) nextExtraLine += 1;
      if (quotePricing.salesTaxAmount > 0) {
        invoiceLines.push({
          organizationId,
          invoiceId: invoice.id,
          lineNumber: nextExtraLine,
          lineType: "sales_metadata",
          slabId: null,
          slabQbrId: null,
          slabSqFt: null,
          description: `Sales Tax (${quotePricing.salesTaxRatePercent}%)`,
          amount: quotePricing.salesTaxAmount,
        });
        nextExtraLine += 2;
      }
      if (quotePricing.processingFeeAmount > 0) {
        invoiceLines.push({
          organizationId,
          invoiceId: invoice.id,
          lineNumber: nextExtraLine,
          lineType: "sales_metadata",
          slabId: null,
          slabQbrId: null,
          slabSqFt: null,
          description: `Payment Processing Fee (${quotePricing.paymentProcessingFeePercent}%)`,
          amount: quotePricing.processingFeeAmount,
        });
      }
      await db.insert(salesInvoiceItemsTable).values(invoiceLines);
      await db.update(salesInvoicesTable).set({
        clientId,
        clientName: body.data.clientName.trim(),
        clientEmail: body.data.clientEmail?.trim() || null,
        clientPhone: body.data.clientPhone?.trim() || null,
        shipToContactId,
        shipToName,
        shipToCompany,
        shipToEmail,
        shipToPhone,
        shipToAddress,
        subtotal: quotePricing.subtotal,
        discountTotal: quotePricing.discountAmount,
        salesTaxRatePercent: quotePricing.salesTaxRatePercent,
        salesTaxAmount: quotePricing.salesTaxAmount,
        processingFeeRatePercent: quotePricing.paymentProcessingFeePercent,
        processingFeeAmount: quotePricing.processingFeeAmount,
        cashTotal: quotePricing.cashTotal,
        totalAmount: quotePricing.totalAmount,
        depositAmount: Math.round(quotePricing.totalAmount * (invoice.depositPercent / 100) * 100) / 100,
        pricingSnapshotVersion: invoice.pricingSnapshotVersion + 1,
      }).where(and(
        eq(salesInvoicesTable.id, invoice.id),
        eq(salesInvoicesTable.organizationId, organizationId),
      ));
    }

    const afterState = {
      client: {
        name: body.data.clientName.trim(),
        email: body.data.clientEmail?.trim() || null,
        phone: body.data.clientPhone?.trim() || null,
      },
      shipTo: {
        name: shipToName,
        company: shipToCompany,
        email: shipToEmail,
        phone: shipToPhone,
        address: shipToAddress,
      },
      items: insertedItems.map(({ lineType, slabId, description, amount }) => ({ lineType, slabId, description, amount })),
      invoice: invoice ? {
        invoiceCode: invoice.invoiceCode,
        subtotal: quotePricing?.subtotal ?? subtotal,
        discountTotal: quotePricing?.discountAmount ?? discountAmount,
        totalAmount,
      } : null,
    };
    await db.insert(quoteEditEventsTable).values({
      organizationId,
      quoteId: quote.id,
      actorUserId: req.user?.id ?? req.tenant!.userCode,
      actorUserCode: req.tenant!.userCode,
      reason: body.data.reason.trim(),
      beforeState,
      afterState,
    });
    const detail = await buildQuoteDetail(quote.id, organizationId);
    res.json(EditSalesQuoteResponse.parse(detail));
  } catch (err) {
    next(err);
  }
});

async function addInventoryQuoteLineItem(
  quote: typeof salesQuotesTable.$inferSelect,
  existingItems: Array<typeof quoteLineItemsTable.$inferSelect>,
  data: { slabId?: number | null; amount?: number | null; description?: string | null; performedBy: string },
): Promise<string | null> {
  if (!data.slabId) return "slabId is required for inventory (odd) line items.";
  const locked = await lockAvailableShowroomSlabs(quote.organizationId, [data.slabId]);
  if (!locked.ok) return locked.error;
  const slab = locked.slabs[0]!;
  const maxOdd = existingItems
    .filter((i) => i.lineNumber % 2 === 1)
    .reduce((m, i) => Math.max(m, i.lineNumber), -1);
  const nextOdd = maxOdd < 0 ? 1 : maxOdd + 2;
  const materialDetails = (await loadSlabMaterialDetails(quote.organizationId, [slab])).get(slab.id);
  const price = data.amount
    ?? slab.salesQuotePrice
    ?? Math.round((materialDetails?.defaultPricePerSqFt ?? 100) * slab.sqFt);

  const claimed = await claimReservedSlabRow({
    organizationId: quote.organizationId,
    slab,
    quoteId: quote.id,
    nextStage: 15,
    retailPrice: price,
  });
  if (!claimed) return "Selected slab was just reserved by another quote.";

  await db.insert(quoteLineItemsTable).values({
    organizationId: quote.organizationId,
    quoteId: quote.id,
    lineNumber: nextOdd,
    lineType: "inventory",
    slabId: slab.id,
    description: formatQuoteSlabDescription(materialDetails, slab, data.description),
    amount: price,
  });
  await recordSlabMemo({
    organizationId: quote.organizationId,
    slabId: slab.id,
    slabRef: slab.qbrSlabId,
    fromDen: slab.denCode,
    toDen: slab.denCode,
    fromStage: 15,
    toStage: 15,
    eventLabel: `Open Sales Draft ${quote.quoteCode}: Slab added & reserved`,
    performedBy: data.performedBy,
  });
  return null;
}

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
    const ownerCheck = await assertSalesObjectOwner(req, quote.salesRepUserId, "sales quote");
    if (!ownerCheck.ok) {
      res.status(ownerCheck.status).json({ error: ownerCheck.error });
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
      const errMsg = await addInventoryQuoteLineItem(quote, existingItems, body.data);
      if (errMsg) {
        res.status(400).json({ error: errMsg });
        return;
      }
    } else {
      const maxEven = existingItems
        .filter((i) => i.lineNumber % 2 === 0)
        .reduce((m, i) => Math.max(m, i.lineNumber), 0);
      await db.insert(quoteLineItemsTable).values({
        organizationId: quote.organizationId,
        quoteId: quote.id,
        lineNumber: maxEven + 2,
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

type QuoteTransitionContext = {
  quote: typeof salesQuotesTable.$inferSelect;
  heldSlabs: Array<typeof slabsTable.$inferSelect>;
  performedBy: string;
  notes?: string | null;
  tenant: { organizationId: number; organizationName: string; organizationSlug: string };
};

async function transitionCloseDraft(ctx: QuoteTransitionContext): Promise<string | null> {
  if (ctx.quote.stage !== -1) return "Only an Open Sales Draft (-1) can be closed unsent.";
  if (ctx.heldSlabs.length > 0) {
    const releasedDenBySlabId = await releaseReservedSlabRowsBatch(
      ctx.quote.organizationId,
      ctx.heldSlabs,
    );
    await recordSlabMemosBatch(
      ctx.quote.organizationId,
      ctx.heldSlabs.map((s) => {
        const restoreDen = releasedDenBySlabId.get(s.id) ?? s.denCode;
        return {
          slabId: s.id,
          slabRef: s.qbrSlabId,
          fromDen: s.denCode,
          toDen: restoreDen,
          fromStage: s.movementStage,
          toStage: 15,
          eventLabel: `Closed Sales Draft ${ctx.quote.quoteCode}: Reservation released at Bay ${restoreDen}`,
          performedBy: ctx.performedBy,
          notes: ctx.notes ?? undefined,
        };
      }),
    );
  }
  await db
    .update(salesQuotesTable)
    .set({ stage: 0 })
    .where(and(eq(salesQuotesTable.id, ctx.quote.id), eq(salesQuotesTable.organizationId, ctx.quote.organizationId)));
  return null;
}

async function transitionSendQuote(ctx: QuoteTransitionContext): Promise<string | null> {
  if (ctx.quote.stage !== -1) return "Only an Open Sales Draft (-1) can be emailed as a Sales Quote.";
  if (ctx.heldSlabs.length > 0) {
    await db
      .update(slabsTable)
      .set({ movementStage: 16 })
      .where(
        and(
          eq(slabsTable.organizationId, ctx.quote.organizationId),
          inArray(slabsTable.id, ctx.heldSlabs.map((s) => s.id)),
        ),
      );
    await recordSlabMemosBatch(
      ctx.quote.organizationId,
      ctx.heldSlabs.map((s) => ({
        slabId: s.id,
        slabRef: s.qbrSlabId,
        fromDen: s.denCode,
        toDen: s.denCode,
        fromStage: s.movementStage,
        toStage: 16,
        eventLabel: `Sales Quote ${ctx.quote.quoteCode} emailed to client — reserved at Bay ${s.denCode}`,
        performedBy: ctx.performedBy,
        notes: ctx.notes ?? undefined,
      })),
    );
  }
  await db
    .update(salesQuotesTable)
    .set({ stage: 1, quotedAt: new Date() })
    .where(and(eq(salesQuotesTable.id, ctx.quote.id), eq(salesQuotesTable.organizationId, ctx.quote.organizationId)));
  return null;
}

async function transitionFinalizeInvoice(ctx: QuoteTransitionContext): Promise<string | null> {
  const { quote } = ctx;
  if (quote.stage !== 1) return "Only an active Sales Quote (Stage 1) can be finalized into a Sales Invoice.";
  const existingInvoices = await db
    .select({ invoiceCode: salesInvoicesTable.invoiceCode })
    .from(salesInvoicesTable)
    .where(eq(salesInvoicesTable.organizationId, quote.organizationId));
  const invoiceCode = buildInvoiceCode(quote.employeeInitials, existingInvoices.length + 1);
  const quoteItems = await db
    .select()
    .from(quoteLineItemsTable)
    .where(and(eq(quoteLineItemsTable.organizationId, quote.organizationId), eq(quoteLineItemsTable.quoteId, quote.id)));
  const taxLines = quoteItems.filter((item) => item.description.toLowerCase().startsWith("sales tax"));
  const processingLines = quoteItems.filter((item) => item.description.toLowerCase().includes("processing fee"));
  const salesTaxAmount = taxLines.reduce((sum, item) => sum + item.amount, 0);
  const processingFeeAmount = processingLines.reduce((sum, item) => sum + item.amount, 0);
  const clientId = await ensureQuoteClientLink(quote);
  if (clientId == null) return "Select a saved client before finalizing this invoice.";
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
  if (ctx.heldSlabs.length > 0) {
    await db
      .update(slabsTable)
      .set({ movementStage: 17 })
      .where(
        and(
          eq(slabsTable.organizationId, quote.organizationId),
          inArray(slabsTable.id, ctx.heldSlabs.map((s) => s.id)),
        ),
      );
    await recordSlabMemosBatch(
      quote.organizationId,
      ctx.heldSlabs.map((s) => ({
        slabId: s.id,
        slabRef: s.qbrSlabId,
        fromDen: s.denCode,
        toDen: s.denCode,
        fromStage: s.movementStage,
        toStage: 17,
        eventLabel: `Sales Invoice ${invoiceCode} finalized — reserved at Bay ${s.denCode}`,
        performedBy: ctx.performedBy,
        notes: ctx.notes ?? undefined,
      })),
    );
  }
  await db
    .update(salesQuotesTable)
    .set({ stage: 2, invoiceCode, invoicedAt: new Date() })
    .where(and(eq(salesQuotesTable.id, quote.id), eq(salesQuotesTable.organizationId, quote.organizationId)));
  return null;
}

async function transitionStartPayment(ctx: QuoteTransitionContext): Promise<string | null> {
  const { quote } = ctx;
  if (quote.stage !== 2) return "Only a Sales Invoice (Stage 2) can enter payment processing.";
  if (ctx.heldSlabs.length > 0) {
    await db
      .update(slabsTable)
      .set({ movementStage: 18 })
      .where(
        and(
          eq(slabsTable.organizationId, quote.organizationId),
          inArray(slabsTable.id, ctx.heldSlabs.map((s) => s.id)),
        ),
      );
    await recordSlabMemosBatch(
      quote.organizationId,
      ctx.heldSlabs.map((s) => ({
        slabId: s.id,
        slabRef: s.qbrSlabId,
        fromDen: s.denCode,
        toDen: s.denCode,
        fromStage: s.movementStage,
        toStage: 18,
        eventLabel: `Sales Invoice ${quote.invoiceCode ?? quote.quoteCode} In Payment — reserved at Bay ${s.denCode}`,
        performedBy: ctx.performedBy,
        notes: ctx.notes ?? undefined,
      })),
    );
  }
  await db
    .update(salesQuotesTable)
    .set({ stage: 3 })
    .where(and(eq(salesQuotesTable.id, quote.id), eq(salesQuotesTable.organizationId, quote.organizationId)));
  if (!quote.paymentUrl) {
    try {
      await generateAndPersistPaymentLink(quote.id, ctx.tenant.organizationId, ctx.tenant.organizationSlug);
    } catch {
      // Stage transition succeeds even if external payment provider is unavailable.
    }
  }
  return null;
}

async function moveHeldSlabsToSoldAndPostCogs(
  ctx: QuoteTransitionContext,
  invoice: typeof salesInvoicesTable.$inferSelect | undefined,
  txId: string,
): Promise<void> {
  const { quote } = ctx;
  if (ctx.heldSlabs.length === 0) return;

  await db
    .update(slabsTable)
    .set({ whId: 3, whLocationId: 0, whSlot: 0, denCode: "3.0.0", movementStage: 19 })
    .where(
      and(
        eq(slabsTable.organizationId, quote.organizationId),
        inArray(slabsTable.id, ctx.heldSlabs.map((s) => s.id)),
      ),
    );
  await recordSlabMemosBatch(
    quote.organizationId,
    ctx.heldSlabs.map((s) => ({
      slabId: s.id,
      slabRef: s.qbrSlabId,
      fromDen: s.denCode,
      toDen: "3.0.0",
      fromStage: s.movementStage,
      toStage: 19,
      eventLabel: `SOLD: Paid in full (${txId}) — Client Packing List issued`,
      performedBy: ctx.performedBy,
      notes: ctx.notes ?? undefined,
    })),
  );
  const netSubtotal = (invoice?.subtotal ?? quote.subtotal) - (invoice?.discountTotal ?? quote.discountTotal);
  const revCents = Math.round((netSubtotal * 100) / ctx.heldSlabs.length);
  await postCogsForSoldSlabs({
    organizationId: quote.organizationId,
    salesInvoiceId: invoice?.id ?? null,
    invoiceCode: invoice?.invoiceCode ?? quote.invoiceCode ?? quote.quoteCode,
    performedBy: ctx.performedBy,
    slabs: ctx.heldSlabs.map((s) => ({
      id: s.id,
      qbrSlabId: s.qbrSlabId,
      slabSqft: Number(s.slabSqft) || 0,
      slabCostBasis: s.slabCostBasis,
      revenueCents: revCents,
    })),
  });
}

async function transitionMarkPaid(ctx: QuoteTransitionContext): Promise<string | null> {
  const { quote } = ctx;
  if (quote.stage !== 2 && quote.stage !== 3) {
    return "Invoice must be in Stage 2 or Stage 3 to be marked Paid In Full.";
  }
  const now = new Date();
  const txId = buildTransactionId(quote.invoiceCode ?? quote.quoteCode, now);
  const [invoice] = await db
    .select()
    .from(salesInvoicesTable)
    .where(and(eq(salesInvoicesTable.organizationId, quote.organizationId), eq(salesInvoicesTable.sourceQuoteId, quote.id)))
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
    recordedBy: ctx.performedBy,
    paidAt: now,
  });
  if (invoice) {
    await db
      .update(salesInvoicesTable)
      .set({ status: "paid", paidAt: now })
      .where(and(eq(salesInvoicesTable.id, invoice.id), eq(salesInvoicesTable.organizationId, quote.organizationId)));
  }
  await moveHeldSlabsToSoldAndPostCogs(ctx, invoice, txId);
  await db
    .update(salesQuotesTable)
    .set({ stage: 4, transactionId: txId, paidAt: now })
    .where(and(eq(salesQuotesTable.id, quote.id), eq(salesQuotesTable.organizationId, quote.organizationId)));
  return null;
}

async function transitionCloseSale(ctx: QuoteTransitionContext): Promise<string | null> {
  const { quote } = ctx;
  if (quote.stage !== 4) {
    return "Only a Paid In Full invoice (Stage 4) can be closed to final (3.0.1).";
  }
  if (ctx.heldSlabs.length > 0) {
    await db
      .update(slabsTable)
      .set({ whId: 3, whLocationId: 0, whSlot: 1, denCode: "3.0.1", movementStage: 20 })
      .where(
        and(
          eq(slabsTable.organizationId, quote.organizationId),
          inArray(slabsTable.id, ctx.heldSlabs.map((s) => s.id)),
        ),
      );
    await recordSlabMemosBatch(
      quote.organizationId,
      ctx.heldSlabs.map((s) => ({
        slabId: s.id,
        slabRef: s.qbrSlabId,
        fromDen: s.denCode,
        toDen: "3.0.1",
        fromStage: s.movementStage,
        toStage: 20,
        eventLabel: "CLOSED: Sale manually moved to Final Den (AR / Finance)",
        performedBy: ctx.performedBy,
        notes: ctx.notes ?? undefined,
      })),
    );
  }
  const [invoice] = await db
    .select({ id: salesInvoicesTable.id })
    .from(salesInvoicesTable)
    .where(and(eq(salesInvoicesTable.organizationId, quote.organizationId), eq(salesInvoicesTable.sourceQuoteId, quote.id)))
    .limit(1);
  if (invoice) {
    await db
      .update(salesInvoicesTable)
      .set({ status: "closed" })
      .where(and(eq(salesInvoicesTable.id, invoice.id), eq(salesInvoicesTable.organizationId, quote.organizationId)));
  }
  await db
    .update(salesQuotesTable)
    .set({ stage: 5 })
    .where(and(eq(salesQuotesTable.id, quote.id), eq(salesQuotesTable.organizationId, quote.organizationId)));
  return null;
}

async function transitionCancelQuote(ctx: QuoteTransitionContext): Promise<string | null> {
  const { quote } = ctx;
  if (quote.stage < 1 || quote.stage > 3) {
    return "Only sent quotes or unpaid invoices (Stages 1–3) can be cancelled back to Den 2.0.2.";
  }
  if (ctx.heldSlabs.length > 0) {
    const releasedDenBySlabId = await releaseReservedSlabRowsBatch(
      quote.organizationId,
      ctx.heldSlabs,
    );
    await recordSlabMemosBatch(
      quote.organizationId,
      ctx.heldSlabs.map((s) => {
        const releasedDen = releasedDenBySlabId.get(s.id) ?? s.denCode;
        return {
          slabId: s.id,
          slabRef: s.qbrSlabId,
          fromDen: s.denCode,
          toDen: releasedDen,
          fromStage: s.movementStage,
          toStage: 15,
          eventLabel: `Quote/Invoice ${quote.invoiceCode ?? quote.quoteCode} cancelled — reservation released at Bay ${releasedDen}`,
          performedBy: ctx.performedBy,
          notes: ctx.notes ?? undefined,
        };
      }),
    );
  }
  await db
    .update(salesQuotesTable)
    .set({ stage: 0, cancelledAt: new Date() })
    .where(and(eq(salesQuotesTable.id, quote.id), eq(salesQuotesTable.organizationId, quote.organizationId)));
  const [invoice] = await db
    .select({ id: salesInvoicesTable.id })
    .from(salesInvoicesTable)
    .where(and(eq(salesInvoicesTable.organizationId, quote.organizationId), eq(salesInvoicesTable.sourceQuoteId, quote.id)))
    .limit(1);
  if (invoice) {
    await db
      .update(salesInvoicesTable)
      .set({ status: "cancelled" })
      .where(and(eq(salesInvoicesTable.id, invoice.id), eq(salesInvoicesTable.organizationId, quote.organizationId)));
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
  return null;
}

const QUOTE_TRANSITION_HANDLERS: Record<string, (ctx: QuoteTransitionContext) => Promise<string | null>> = {
  close_draft: transitionCloseDraft,
  send_quote: transitionSendQuote,
  finalize_invoice: transitionFinalizeInvoice,
  start_payment: transitionStartPayment,
  mark_paid: transitionMarkPaid,
  close_sale: transitionCloseSale,
  cancel_quote: transitionCancelQuote,
};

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
    const ownerCheck = await assertSalesObjectOwner(req, quote.salesRepUserId, "sales quote");
    if (!ownerCheck.ok) {
      res.status(ownerCheck.status).json({ error: ownerCheck.error });
      return;
    }
    if (quote.status !== 1) {
      res.status(409).json({ error: "Archived quotes cannot be transitioned." });
      return;
    }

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

    const heldSlabs = await db
      .select()
      .from(slabsTable)
      .where(
        and(
          eq(slabsTable.organizationId, quote.organizationId),
          eq(slabsTable.activeQuoteId, quote.id),
        ),
      );

    const handler = QUOTE_TRANSITION_HANDLERS[body.data.action];
    if (handler) {
      const transitionError = await handler({
        quote,
        heldSlabs,
        performedBy: body.data.performedBy,
        notes: body.data.notes,
        tenant: req.tenant!,
      });
      if (transitionError) {
        res.status(400).json({ error: transitionError });
        return;
      }
    }

    const detail = await buildQuoteDetail(quote.id, quote.organizationId);
    res.json(detail);
  } catch (err) {
    next(err);
  }
});

function computeQuoteCashTotalUsd(
  invoice: { cashTotal: number } | undefined,
  items: Array<typeof quoteLineItemsTable.$inferSelect>,
  quoteTotal: number,
): number {
  if (invoice) return invoice.cashTotal;
  const feeItem = items.find(
    (li) => li.lineType === "sales_metadata" && li.description.toLowerCase().includes("processing fee"),
  );
  if (feeItem && feeItem.amount > 0) {
    return Math.round((quoteTotal - feeItem.amount) * 100) / 100;
  }
  return quoteTotal;
}

async function getPaymentLinkAmounts(input: {
  invoice: typeof salesInvoicesTable.$inferSelect | undefined;
  quote: typeof salesQuotesTable.$inferSelect;
  items: Array<typeof quoteLineItemsTable.$inferSelect>;
  organizationId: number;
}): Promise<{ amountDue: number; cashTotalUsd: number; hasPendingCard: boolean }> {
  if (!input.invoice) {
    return {
      amountDue: input.quote.totalAmount,
      cashTotalUsd: computeQuoteCashTotalUsd(undefined, input.items, input.quote.totalAmount),
      hasPendingCard: false,
    };
  }
  const paymentRows = await db.select({
    status: paymentTransactionsTable.status,
    paymentMethod: paymentTransactionsTable.paymentMethod,
    amount: paymentTransactionsTable.amount,
  }).from(paymentTransactionsTable).where(and(
    eq(paymentTransactionsTable.organizationId, input.organizationId),
    eq(paymentTransactionsTable.salesInvoiceId, input.invoice.id),
  ));
  const paidTotal = paymentRows.filter((payment) => payment.status === "paid").reduce((sum, payment) => sum + payment.amount, 0);
  const refundedTotal = paymentRows.filter((payment) => payment.status === "refunded").reduce((sum, payment) => sum + payment.amount, 0);
  const netPaid = Math.max(0, Math.round((paidTotal - refundedTotal) * 100) / 100);
  const amountDue = Math.max(0, Math.round((input.invoice.totalAmount - netPaid) * 100) / 100);
  return {
    amountDue,
    cashTotalUsd: Math.min(amountDue, Math.max(0, Math.round((input.invoice.cashTotal - netPaid) * 100) / 100)),
    hasPendingCard: paymentRows.some((payment) => payment.status === "pending" && payment.paymentMethod === "card"),
  };
}

async function persistPaymentLink(input: {
  organizationId: number;
  provider: string;
  quote: typeof salesQuotesTable.$inferSelect;
  invoice: typeof salesInvoicesTable.$inferSelect | undefined;
  amountDue: number;
  result: Awaited<ReturnType<(typeof PAYMENT_PROVIDER_REGISTRY)[keyof typeof PAYMENT_PROVIDER_REGISTRY]["createInvoicePaymentLink"]>>;
}): Promise<void> {
  if (!input.result.paymentUrl) return;
  if (input.invoice) {
    await db.update(salesInvoicesTable).set({
      paymentUrl: input.result.paymentUrl,
      paymentProviderName: input.result.providerName,
    }).where(and(
      eq(salesInvoicesTable.id, input.invoice.id),
      eq(salesInvoicesTable.organizationId, input.organizationId),
    ));
    await db.insert(paymentTransactionsTable).values({
      organizationId: input.organizationId,
      salesInvoiceId: input.invoice.id,
      provider: input.provider,
      paymentMethod: "card",
      status: "pending",
      amount: input.amountDue,
      currency: input.invoice.currency,
      recordedBy: "SALES_REP",
    });
    return;
  }
  await db.update(salesQuotesTable).set({
    paymentUrl: input.result.paymentUrl,
    paymentProviderName: input.result.providerName,
  }).where(and(
    eq(salesQuotesTable.id, input.quote.id),
    eq(salesQuotesTable.organizationId, input.organizationId),
  ));
  await db.insert(paymentTransactionsTable).values({
    organizationId: input.organizationId,
    salesQuoteId: input.quote.id,
    provider: input.provider,
    paymentMethod: "card",
    status: "pending",
    amount: input.quote.totalAmount,
    currency: "USD",
    recordedBy: "SALES_REP",
  });
}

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
  const providerConfig = await loadDecryptedPaymentProvider(organizationSlug, organizationId);
  const adapter = PAYMENT_PROVIDER_REGISTRY[providerConfig.provider];
  const amounts = await getPaymentLinkAmounts({ invoice, quote, items, organizationId });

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

  if (amounts.amountDue <= 0) {
    return {
      provider: providerConfig.provider,
      providerName: adapter.name,
      status: "error" as const,
      paymentUrl: null,
      externalInvoiceId: null,
      message: "No invoice balance remains to collect.",
    };
  }
  const existingPaymentUrl = invoice?.paymentUrl ?? quote.paymentUrl;
  if (existingPaymentUrl) {
    return {
      provider: providerConfig.provider,
      providerName: adapter.name,
      status: "created" as const,
      paymentUrl: existingPaymentUrl,
      externalInvoiceId: null,
      message: "The existing hosted checkout is still active.",
    };
  }
  if (amounts.hasPendingCard) {
    return {
      provider: providerConfig.provider,
      providerName: adapter.name,
      status: "error" as const,
      paymentUrl: null,
      externalInvoiceId: null,
      message: "A card checkout is already pending. Resolve it before creating another link.",
    };
  }
  const refCode = invoice?.invoiceCode ?? quote.invoiceCode ?? quote.quoteCode;
  const docLabel = invoice || quote.invoiceCode ? "Sales Invoice" : "Sales Quote";
  const result = await adapter.createInvoicePaymentLink(providerConfig, {
    invoiceCode: refCode,
    quoteCode: quote.quoteCode,
    clientName: quote.clientName,
    clientEmail: quote.clientEmail ?? null,
    totalAmountUsd: amounts.amountDue,
    cashTotalUsd: amounts.cashTotalUsd,
    description: `${docLabel} ${refCode} (${slabCount} slab(s))`,
  });

  await persistPaymentLink({
    organizationId,
    provider: providerConfig.provider,
    quote,
    invoice,
    amountDue: amounts.amountDue,
    result,
  });
  return result;
}

router.post("/quotes/:id/payment-link", async (req, res, next) => {
  try {
    const params = CreateQuotePaymentLinkParams.safeParse({ id: Number(req.params.id) });
    if (!params.success || params.data.id <= 0) {
      res.status(400).json({ error: "Invalid quote ID." });
      return;
    }

    const [quote] = await db
      .select({ salesRepUserId: salesQuotesTable.salesRepUserId })
      .from(salesQuotesTable)
      .where(
        and(
          eq(salesQuotesTable.id, params.data.id),
          eq(salesQuotesTable.organizationId, req.tenant!.organizationId),
        ),
      )
      .limit(1);
    if (!quote) {
      res.status(404).json({ error: "Quote not found." });
      return;
    }
    const ownerCheck = await assertSalesObjectOwner(req, quote.salesRepUserId, "sales quote");
    if (!ownerCheck.ok) {
      res.status(ownerCheck.status).json({ error: ownerCheck.error });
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
