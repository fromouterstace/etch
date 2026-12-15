import { Router, type IRouter } from "express";
import { postCogsForSoldSlabs } from "../lib/auto-cogs";
import {
  GetSalesInvoiceParams,
  GetSalesInvoiceResponse,
  ListSalesInvoicesResponse,
  RecordInvoicePaymentBody,
  RecordInvoicePaymentParams,
  RecordInvoicePaymentResponse,
} from "@workspace/api-zod";
import { and, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import {
  db,
  quoteLineItemsTable,
  salesInvoiceItemsTable,
  salesInvoicesTable,
  salesQuotesTable,
  paymentTransactionsTable,
  slabsTable,
  systemUsersTable,
} from "@workspace/db";
import {
  loadSlabMaterialDetails,
} from "../lib/material-catalog";
import {
  claimReservedSlabRow,
  lockAvailableShowroomSlabs,
  recordSlabMemo,
  recordSlabMemosBatch,
  releaseReservedSlabRow,
} from "../lib/slab-reservation";
import {
  QUOTE_STAGE_LABELS,
  buildInvoiceCode,
  deriveThreeLetterInitials,
  extractInitialsFromUserCode,
  formatMmDdYyyy,
  resolveDenForStage,
} from "../lib/nqt-standards";
import { sendSalesInvoiceEmail, type QuoteEmailResult } from "../lib/gmail-sender";
import { assertSalesObjectOwner } from "../lib/sales-ownership";
import { computeQuotePricing } from "./sales-quote-builder";
import { getOrCreateAppSettings } from "./settings";
import { getFacilityZoneCounts } from "../lib/facilities";
import {
  createSalesInvoiceSnapshotWithItems,
  ensureQuoteClientLink,
  type FrozenInvoiceLine,
} from "../lib/sales-invoice-ledger";
import { commitRequestRlsTransaction } from "../middlewares/rlsContextMiddleware";

const router: IRouter = Router();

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

function formatInvoiceSnapshot(invoice: typeof salesInvoicesTable.$inferSelect | undefined) {
  if (!invoice) return null;
  return {
    id: invoice.id,
    invoiceCode: invoice.invoiceCode,
    status: invoice.status,
    subtotal: invoice.subtotal,
    discountTotal: invoice.discountTotal,
    salesTaxRatePercent: invoice.salesTaxRatePercent,
    salesTaxAmount: invoice.salesTaxAmount,
    processingFeeRatePercent: invoice.processingFeeRatePercent,
    processingFeeAmount: invoice.processingFeeAmount,
    cashTotal: invoice.cashTotal,
    depositPercent: invoice.depositPercent ?? 50,
    depositAmount: invoice.depositAmount ?? Math.round(invoice.totalAmount * ((invoice.depositPercent ?? 50) / 100) * 100) / 100,
    totalAmount: invoice.totalAmount,
    pricingSnapshotVersion: invoice.pricingSnapshotVersion,
    paymentUrl: invoice.paymentUrl,
    paymentProviderName: invoice.paymentProviderName,
    issuedAt: invoice.issuedAt.toISOString(),
    paidAt: invoice.paidAt?.toISOString() ?? null,
  };
}

function formatInvoiceQuoteDetail(
  quote: typeof salesQuotesTable.$inferSelect,
  invoice: typeof salesInvoicesTable.$inferSelect | undefined,
  rawItems: Array<{
    id: number;
    quoteId: number;
    lineNumber: number;
    lineType: string;
    slabId: number | null;
    description: string;
    amount: number;
  }>,
  slabs: Array<typeof slabsTable.$inferSelect>,
) {
  const items = [...rawItems].sort((a, b) => a.lineNumber - b.lineNumber);
  const slabIds = items.map((i) => i.slabId).filter((id): id is number => id != null);
  const slabMap = new Map(slabs.map((s) => [s.id, s]));

  return {
    quote: formatQuoteDetailHeader(quote, slabIds.length),
    invoice: formatInvoiceSnapshot(invoice),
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

async function buildInvoiceQuoteDetail(quoteId: number, organizationId: number) {
  const [quote] = await db
    .select()
    .from(salesQuotesTable)
    .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, organizationId)));
  if (!quote) return null;

  const quoteItems = await db
    .select()
    .from(quoteLineItemsTable)
    .where(
      and(
        eq(quoteLineItemsTable.quoteId, quoteId),
        eq(quoteLineItemsTable.organizationId, organizationId),
      ),
    );
  const [invoice] = await db
    .select()
    .from(salesInvoicesTable)
    .where(
      and(
        eq(salesInvoicesTable.sourceQuoteId, quoteId),
        eq(salesInvoicesTable.organizationId, organizationId),
      ),
    )
    .limit(1);
  const invoiceItems = invoice
    ? await db
        .select()
        .from(salesInvoiceItemsTable)
        .where(
          and(
            eq(salesInvoiceItemsTable.invoiceId, invoice.id),
            eq(salesInvoiceItemsTable.organizationId, organizationId),
          ),
        )
    : [];
  const items = invoice
    ? invoiceItems.map((item) => ({
        id: item.id,
        quoteId: quote.id,
        lineNumber: item.lineNumber,
        lineType: item.lineType,
        slabId: item.slabId,
        description: item.description,
        amount: item.amount,
      }))
    : quoteItems;

  const slabIds = items.map((i) => i.slabId).filter((id): id is number => id != null);
  const slabs =
    slabIds.length > 0
      ? await db
          .select()
          .from(slabsTable)
          .where(
            and(
              eq(slabsTable.organizationId, organizationId),
              inArray(slabsTable.id, slabIds),
            ),
          )
      : [];

  return formatInvoiceQuoteDetail(quote, invoice, items, slabs);
}

async function fetchPagedSalesInvoices(
  organizationId: number,
  query: Record<string, unknown>,
) {
  const rawLimit = query.limit !== undefined ? Number(query.limit) : NaN;
  const rawOffset = query.offset !== undefined ? Number(query.offset) : NaN;
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 1000) : undefined;
  const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : undefined;
  let dbQuery = db
    .select()
    .from(salesInvoicesTable)
    .where(eq(salesInvoicesTable.organizationId, organizationId))
    .orderBy(desc(salesInvoicesTable.issuedAt), desc(salesInvoicesTable.id))
    .$dynamic();
  if (limit !== undefined) dbQuery = dbQuery.limit(limit);
  if (offset !== undefined) dbQuery = dbQuery.offset(offset);
  return dbQuery;
}

router.get("/invoices", async (req, res, next): Promise<void> => {
  try {
    const organizationId = req.tenant!.organizationId;
    const pagedInvoices = await fetchPagedSalesInvoices(
      organizationId,
      req.query as Record<string, unknown>,
    );
    const quoteIds = pagedInvoices.map((invoice) => invoice.sourceQuoteId);
    const invoiceIds = pagedInvoices.map((invoice) => invoice.id);
    const [quotes, invoiceItemCounts] = await Promise.all([
      quoteIds.length
        ? db
            .select({
              id: salesQuotesTable.id,
              stage: salesQuotesTable.stage,
            })
            .from(salesQuotesTable)
            .where(
              and(
                eq(salesQuotesTable.organizationId, organizationId),
                inArray(salesQuotesTable.id, quoteIds),
              ),
            )
        : Promise.resolve([]),
      invoiceIds.length
        ? db
            .select({
              invoiceId: salesInvoiceItemsTable.invoiceId,
              slabCount: sql<number>`count(*)::int`,
            })
            .from(salesInvoiceItemsTable)
            .where(
              and(
                eq(salesInvoiceItemsTable.organizationId, organizationId),
                inArray(salesInvoiceItemsTable.invoiceId, invoiceIds),
                eq(salesInvoiceItemsTable.lineType, "inventory"),
                isNotNull(salesInvoiceItemsTable.slabId),
              ),
            )
            .groupBy(salesInvoiceItemsTable.invoiceId)
        : Promise.resolve([]),
    ]);
    const quoteStages = new Map(quotes.map((quote) => [quote.id, quote.stage]));
    const slabCounts = new Map<number, number>(
      invoiceItemCounts.map((row) => [row.invoiceId, Number(row.slabCount ?? 0)]),
    );
    res.json(ListSalesInvoicesResponse.parse({
      invoices: pagedInvoices.map((invoice) => ({
        id: invoice.id,
        sourceQuoteId: invoice.sourceQuoteId,
        invoiceCode: invoice.invoiceCode,
        quoteCode: invoice.quoteCode,
        clientName: invoice.clientName,
        clientEmail: invoice.clientEmail,
        employeeInitials: invoice.employeeInitials,
        salesRepUserId: invoice.salesRepUserId,
        status: invoice.status,
        stage: quoteStages.get(invoice.sourceQuoteId) ?? 2,
        stageLabel: QUOTE_STAGE_LABELS[quoteStages.get(invoice.sourceQuoteId) ?? 2] ?? "Invoice",
        slabCount: slabCounts.get(invoice.id) ?? 0,
        subtotal: invoice.subtotal,
        totalAmount: invoice.totalAmount,
        createdAt: invoice.issuedAt.toISOString(),
      })),
    }));
  } catch (err) {
    next(err);
  }
});

router.get("/invoices/:invoiceId", async (req, res, next): Promise<void> => {
  try {
    const parsedParams = GetSalesInvoiceParams.safeParse(req.params);
    if (!parsedParams.success) {
      res.status(400).json({ error: parsedParams.error.message });
      return;
    }
    const invoiceId = parsedParams.data.invoiceId;
    const organizationId = req.tenant!.organizationId;
    const [invoice] = await db
      .select()
      .from(salesInvoicesTable)
      .where(
        and(
          eq(salesInvoicesTable.id, invoiceId),
          eq(salesInvoicesTable.organizationId, organizationId),
        ),
      );
    if (!invoice) {
      res.status(404).json({ error: "Sales invoice not found." });
      return;
    }
    const items = await db
      .select()
      .from(salesInvoiceItemsTable)
      .where(
        and(
          eq(salesInvoiceItemsTable.invoiceId, invoice.id),
          eq(salesInvoiceItemsTable.organizationId, organizationId),
        ),
      )
      .orderBy(salesInvoiceItemsTable.lineNumber);
    const payments = await db
      .select()
      .from(paymentTransactionsTable)
      .where(
        and(
          eq(paymentTransactionsTable.salesInvoiceId, invoice.id),
          eq(paymentTransactionsTable.organizationId, organizationId),
        ),
      )
      .orderBy(desc(paymentTransactionsTable.createdAt), desc(paymentTransactionsTable.id));
    res.json(GetSalesInvoiceResponse.parse({ invoice, items, payments }));
  } catch (err) {
    next(err);
  }
});

function computeInvoiceLedgerStatus(
  ledger: Array<{ status: string; amount: number }>,
  totalAmount: number,
): { invoiceStatus: "refunded" | "paid" | "partially_paid" | "issued"; netPaid: number } {
  const paidTotal = ledger
    .filter((row) => row.status === "paid")
    .reduce((sum, row) => sum + row.amount, 0);
  const refundedTotal = ledger
    .filter((row) => row.status === "refunded")
    .reduce((sum, row) => sum + row.amount, 0);
  const netPaid = Math.max(0, Math.round((paidTotal - refundedTotal) * 100) / 100);
  if (refundedTotal > 0 && netPaid === 0) return { invoiceStatus: "refunded", netPaid };
  if (netPaid >= totalAmount) return { invoiceStatus: "paid", netPaid };
  if (netPaid > 0) return { invoiceStatus: "partially_paid", netPaid };
  return { invoiceStatus: "issued", netPaid };
}

function validatePaymentAmount(input: {
  status: string;
  amount: number;
  totalAmount: number;
  ledger: Array<{ status: string; amount: number }>;
  externalReference: string | null;
}): string | null {
  const ledgerStatus = computeInvoiceLedgerStatus(input.ledger, input.totalAmount);
  if (input.status === "paid" && input.amount > input.totalAmount - ledgerStatus.netPaid + 0.01) {
    return "Payment exceeds the remaining invoice balance.";
  }
  if (input.status !== "refunded") return null;
  if (!input.externalReference) return "Enter the processor refund reference before recording a refund.";
  const collected = input.ledger
    .filter((row) => row.status === "paid")
    .reduce((sum, row) => sum + row.amount, 0);
  const previouslyRefunded = input.ledger
    .filter((row) => row.status === "refunded")
    .reduce((sum, row) => sum + row.amount, 0);
  if (input.amount > Math.max(0, collected - previouslyRefunded) + 0.01) {
    return "Refund exceeds the amount actually collected and not already refunded.";
  }
  return null;
}

async function hasDuplicateExternalPayment(
  organizationId: number,
  provider: string,
  externalReference: string | null,
): Promise<boolean> {
  if (!externalReference) return false;
  const [duplicate] = await db
    .select({ id: paymentTransactionsTable.id })
    .from(paymentTransactionsTable)
    .where(
      and(
        eq(paymentTransactionsTable.organizationId, organizationId),
        eq(paymentTransactionsTable.provider, provider),
        eq(paymentTransactionsTable.externalReference, externalReference),
      ),
    )
    .limit(1);
  return Boolean(duplicate);
}

async function transitionPaidInvoiceSlabsToSold(input: {
  organizationId: number;
  invoice: typeof salesInvoicesTable.$inferSelect;
  fullyPaidAt: Date;
  recordedBy: string;
}): Promise<void> {
  await db
    .update(salesQuotesTable)
    .set({ stage: 4, paidAt: input.fullyPaidAt })
    .where(
      and(
        eq(salesQuotesTable.id, input.invoice.sourceQuoteId),
        eq(salesQuotesTable.organizationId, input.organizationId),
      ),
    );
  const inventoryItems = await db
    .select({ slabId: salesInvoiceItemsTable.slabId })
    .from(salesInvoiceItemsTable)
    .where(
      and(
        eq(salesInvoiceItemsTable.organizationId, input.organizationId),
        eq(salesInvoiceItemsTable.invoiceId, input.invoice.id),
        eq(salesInvoiceItemsTable.lineType, "inventory"),
        isNotNull(salesInvoiceItemsTable.slabId),
      ),
    );
  const slabIds = [...new Set(inventoryItems.flatMap((item) => (item.slabId == null ? [] : [item.slabId])))];
  if (slabIds.length === 0) return;

  const slabsToSell = await db
    .select()
    .from(slabsTable)
    .where(
      and(
        eq(slabsTable.organizationId, input.organizationId),
        inArray(slabsTable.id, slabIds),
        eq(slabsTable.status, 1),
        eq(slabsTable.whId, 2),
        or(
          eq(slabsTable.activeQuoteId, input.invoice.sourceQuoteId),
          eq(slabsTable.denCode, `2.0.5.${input.invoice.invoiceCode}`),
        ),
        inArray(slabsTable.movementStage, [17, 18]),
      ),
    );
  if (slabsToSell.length === 0) return;
  const sellIds = slabsToSell.map((slab) => slab.id);
  await db
    .update(slabsTable)
    .set({ whId: 3, whLocationId: 0, whSlot: 0, denCode: "3.0.0", movementStage: 19 })
    .where(
      and(
        eq(slabsTable.organizationId, input.organizationId),
        inArray(slabsTable.id, sellIds),
      ),
    );
  await recordSlabMemosBatch(
    input.organizationId,
    slabsToSell.map((slab) => ({
      slabId: slab.id,
      slabRef: slab.qbrSlabId,
      fromDen: slab.denCode,
      toDen: "3.0.0",
      fromStage: slab.movementStage,
      toStage: 19,
      eventLabel: `SOLD: Sales invoice ${input.invoice.invoiceCode} paid in full`,
      performedBy: input.recordedBy,
      notes: `Invoice ${input.invoice.invoiceCode} reached its full paid amount.`,
    })),
  );
  const perSlabRevenueCents =
    slabsToSell.length > 0
      ? Math.round(((input.invoice.subtotal - input.invoice.discountTotal) * 100) / slabsToSell.length)
      : 0;
  await postCogsForSoldSlabs({
    organizationId: input.organizationId,
    salesInvoiceId: input.invoice.id,
    invoiceCode: input.invoice.invoiceCode,
    performedBy: input.recordedBy,
    slabs: slabsToSell.map((slab) => ({
      id: slab.id,
      qbrSlabId: slab.qbrSlabId,
      slabSqft: Number(slab.slabSqft) || 0,
      slabCostBasis: slab.slabCostBasis,
      revenueCents: perSlabRevenueCents,
    })),
  });
}

function parsePaymentInput(
  rawParams: unknown,
  rawBody: unknown,
):
  | {
      ok: true;
      invoiceId: number;
      amount: number;
      status: "pending" | "paid" | "failed" | "refunded" | "voided";
      provider: string;
      paymentMethod: string;
      externalReference: string | null;
      recordedBy: string;
    }
  | { ok: false; error: string } {
  const parsedParams = RecordInvoicePaymentParams.safeParse(rawParams);
  if (!parsedParams.success) return { ok: false, error: parsedParams.error.message };
  const parsedBody = RecordInvoicePaymentBody.safeParse(rawBody);
  if (!parsedBody.success) return { ok: false, error: parsedBody.error.message };
  const provider = parsedBody.data.provider.trim();
  const paymentMethod = parsedBody.data.paymentMethod.trim();
  if (!provider || !paymentMethod) {
    return {
      ok: false,
      error: "invoiceId, positive amount, provider, payment method, and valid status are required.",
    };
  }
  return {
    ok: true,
    invoiceId: parsedParams.data.invoiceId,
    amount: parsedBody.data.amount,
    status: parsedBody.data.status,
    provider,
    paymentMethod,
    externalReference: parsedBody.data.externalReference?.trim() || null,
    recordedBy: parsedBody.data.recordedBy?.trim() || "SALES_REP",
  };
}

async function validateInvoicePayment(input: {
  organizationId: number;
  invoice: typeof salesInvoicesTable.$inferSelect;
  status: string;
  amount: number;
  paymentMethod: string;
  externalReference: string | null;
  ledger: Array<{ status: string; amount: number; paymentMethod: string }>;
}): Promise<{ status: 400 | 409; error: string } | null> {
  if (input.status === "paid" && input.paymentMethod === "cash") {
    const quoteHasCheckout = input.invoice.paymentUrl
      ? false
      : await db.select({ paymentUrl: salesQuotesTable.paymentUrl })
        .from(salesQuotesTable)
        .where(and(
          eq(salesQuotesTable.organizationId, input.organizationId),
          eq(salesQuotesTable.id, input.invoice.sourceQuoteId),
        ))
        .then(([quote]) => Boolean(quote?.paymentUrl));
    const checkoutPending = Boolean(
      input.invoice.paymentUrl ||
      quoteHasCheckout ||
      input.ledger.some((row) => row.status === "pending"),
    );
    if (checkoutPending) {
      return { status: 409, error: "Resolve or close the active hosted checkout before recording cash." };
    }
  }
  const error = validatePaymentAmount({
    status: input.status,
    amount: input.amount,
    totalAmount: input.invoice.totalAmount,
    ledger: input.ledger,
    externalReference: input.externalReference,
  });
  return error ? { status: 400, error } : null;
}

router.post("/invoices/:invoiceId/payments", async (req, res, next): Promise<void> => {
  try {
    const input = parsePaymentInput(req.params, req.body);
    if (!input.ok) {
      res.status(400).json({ error: input.error });
      return;
    }
    const organizationId = req.tenant!.organizationId;
    const { invoiceId, amount, status, provider, paymentMethod, externalReference, recordedBy } = input;
    const [invoice] = await db
      .select()
      .from(salesInvoicesTable)
      .where(
        and(
          eq(salesInvoicesTable.id, invoiceId),
          eq(salesInvoicesTable.organizationId, organizationId),
        ),
      )
      .for("update");
    if (!invoice) {
      res.status(404).json({ error: "Sales invoice not found." });
      return;
    }
    const ownerCheck = await assertSalesObjectOwner(req, invoice.salesRepUserId, "sales invoice");
    if (!ownerCheck.ok) {
      res.status(ownerCheck.status).json({ error: ownerCheck.error });
      return;
    }
    if (await hasDuplicateExternalPayment(organizationId, provider, externalReference)) {
      res.status(409).json({ error: "A payment with that provider reference already exists." });
      return;
    }
    const currentLedger = await db
      .select({
        status: paymentTransactionsTable.status,
        amount: paymentTransactionsTable.amount,
        paymentMethod: paymentTransactionsTable.paymentMethod,
      })
      .from(paymentTransactionsTable)
      .where(and(
        eq(paymentTransactionsTable.organizationId, organizationId),
        eq(paymentTransactionsTable.salesInvoiceId, invoice.id),
      ))
      .for("update");
    const paymentError = await validateInvoicePayment({
      organizationId,
      invoice,
      status,
      amount,
      ledger: currentLedger,
      paymentMethod,
      externalReference,
    });
    if (paymentError) {
      res.status(paymentError.status).json({ error: paymentError.error });
      return;
    }
    const paidAt = status === "paid" ? new Date() : null;
    const [payment] = await db
      .insert(paymentTransactionsTable)
      .values({
        organizationId,
        salesInvoiceId: invoice.id,
        provider,
        paymentMethod,
        status,
        amount: Math.round(amount * 100) / 100,
        currency: invoice.currency,
        externalReference,
        recordedBy,
        paidAt,
      })
      .returning();

    const ledger = await db
      .select({
        status: paymentTransactionsTable.status,
        amount: paymentTransactionsTable.amount,
      })
      .from(paymentTransactionsTable)
      .where(
        and(
          eq(paymentTransactionsTable.organizationId, organizationId),
          eq(paymentTransactionsTable.salesInvoiceId, invoice.id),
        ),
      );
    const { invoiceStatus, netPaid } = computeInvoiceLedgerStatus(ledger, invoice.totalAmount);
    await db
      .update(salesInvoicesTable)
      .set({
        status: invoiceStatus,
        paidAt: invoiceStatus === "paid" ? paidAt ?? invoice.paidAt : null,
      })
      .where(
        and(
          eq(salesInvoicesTable.id, invoice.id),
          eq(salesInvoicesTable.organizationId, organizationId),
        ),
      );
    if (invoiceStatus === "paid") {
      await transitionPaidInvoiceSlabsToSold({
        organizationId,
        invoice,
        fullyPaidAt: paidAt ?? invoice.paidAt ?? new Date(),
        recordedBy,
      });
    }
    res.status(201).json(
      RecordInvoicePaymentResponse.parse({
        payment,
        invoiceStatus,
        paidTotal: netPaid,
      }),
    );
  } catch (err) {
    next(err);
  }
});

function isPositiveInt(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

function formatAddedSlabDescription(
  bs: { stoneSpeciesName?: string; stoneClassName?: string; stoneFinishName?: string } | undefined,
  slab: { qbrSlabId: string; sqFt: number },
): string {
  const species = bs?.stoneSpeciesName ?? "Stone";
  const stoneClass = bs?.stoneClassName ?? "";
  const finish = bs?.stoneFinishName ?? "";
  return `${species} ${stoneClass} ${finish} (${slab.qbrSlabId}) — ${slab.sqFt} sq ft`;
}

function resolveAddedSlabPrice(
  slab: { salesQuotePrice: number | null; sqFt: number },
  bs: { defaultPricePerSqFt?: number | null } | undefined,
): number {
  return slab.salesQuotePrice ?? Math.round((bs?.defaultPricePerSqFt ?? 100) * slab.sqFt);
}

router.post("/invoices/:quoteId/add-slab", async (req, res, next) => {
  try {
    const quoteId = Number(req.params.quoteId);
    const body = req.body as { slabId?: unknown; performedBy?: unknown };
    const slabId = Number(body.slabId);
    const performedBy = typeof body.performedBy === "string" ? body.performedBy.trim() : "";

    if (!isPositiveInt(quoteId) || !isPositiveInt(slabId) || !performedBy) {
      res.status(400).json({ error: "quoteId, slabId, and performedBy are required." });
      return;
    }

    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, req.tenant!.organizationId)));
    if (!quote || quote.status !== 1 || quote.stage !== 1) {
      res.status(400).json({ error: "Additional slabs can only be added to an open Sales Quote (stage 1)." });
      return;
    }
    const ownerCheck = await assertSalesObjectOwner(req, quote.salesRepUserId, "sales quote");
    if (!ownerCheck.ok) {
      res.status(ownerCheck.status).json({ error: ownerCheck.error });
      return;
    }

    const locked = await lockAvailableShowroomSlabs(req.tenant!.organizationId, [slabId]);
    if (!locked.ok) {
      res.status(locked.status).json({ error: locked.error });
      return;
    }
    const slab = locked.slabs[0]!;

    const materialDetails = (await loadSlabMaterialDetails(quote.organizationId, [slab])).get(slab.id);
    const price = resolveAddedSlabPrice(slab, materialDetails);

    const existingItems = await db
      .select()
      .from(quoteLineItemsTable)
      .where(and(eq(quoteLineItemsTable.quoteId, quote.id), eq(quoteLineItemsTable.organizationId, quote.organizationId)));
    const oddNums = existingItems.filter((i) => i.lineType === "inventory").map((i) => i.lineNumber);
    const nextOddLine = oddNums.length > 0 ? Math.max(...oddNums) + 2 : 1;

    const claimed = await claimReservedSlabRow({
      organizationId: quote.organizationId,
      slab,
      quoteId: quote.id,
      nextStage: 16,
      retailPrice: price,
    });
    if (!claimed) {
      res.status(409).json({ error: `Slab ${slab.qbrSlabId} was just reserved by another quote.` });
      return;
    }

    await db.insert(quoteLineItemsTable).values({
      organizationId: quote.organizationId,
      quoteId: quote.id,
      lineNumber: nextOddLine,
      lineType: "inventory",
      slabId: slab.id,
      description: formatAddedSlabDescription(materialDetails, slab),
      amount: price,
    });

    await recordSlabMemo({
      organizationId: quote.organizationId,
      slabId: slab.id,
      slabRef: slab.qbrSlabId,
      fromDen: slab.denCode,
      toDen: slab.denCode,
      fromStage: 15,
      toStage: 16,
      eventLabel: `Added to Sales Quote ${quote.quoteCode} during Invoicing — reserved at Bay ${slab.denCode}`,
      performedBy,
      notes: `Attached to ${quote.quoteCode} before finalizing Sales Invoice.`,
    });

    const updatedItems = await db
      .select()
      .from(quoteLineItemsTable)
      .where(
        and(
          eq(quoteLineItemsTable.quoteId, quote.id),
          eq(quoteLineItemsTable.organizationId, quote.organizationId),
          eq(quoteLineItemsTable.lineType, "inventory"),
        ),
      );
    const newSubtotal = Math.round(updatedItems.reduce((sum, i) => sum + i.amount, 0) * 100) / 100;
    await db
      .update(salesQuotesTable)
      .set({ subtotal: newSubtotal })
      .where(
        and(
          eq(salesQuotesTable.id, quote.id),
          eq(salesQuotesTable.organizationId, quote.organizationId),
        ),
      );

    res.json(await buildInvoiceQuoteDetail(quote.id, quote.organizationId));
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

    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, req.tenant!.organizationId)));
    if (!quote || quote.status !== 1 || quote.stage !== 1) {
      res.status(400).json({ error: "Slabs can only be removed from an open Sales Quote (stage 1)." });
      return;
    }
    const ownerCheck = await assertSalesObjectOwner(req, quote.salesRepUserId, "sales quote");
    if (!ownerCheck.ok) {
      res.status(ownerCheck.status).json({ error: ownerCheck.error });
      return;
    }

    const attached = await db
      .select()
      .from(slabsTable)
      .where(
        and(
          eq(slabsTable.organizationId, quote.organizationId),
          eq(slabsTable.activeQuoteId, quote.id),
        ),
      );
    if (attached.length <= 1) {
      res.status(400).json({ error: "A sales quote must keep at least one slab." });
      return;
    }

    const slab = attached.find((s) => s.id === slabId);
    if (!slab) {
      res.status(404).json({ error: "Slab is not attached to this quote." });
      return;
    }

    const releasedDen = await releaseReservedSlabRow({
      organizationId: quote.organizationId,
      slab,
    });

    await db
      .delete(quoteLineItemsTable)
      .where(
        and(
          eq(quoteLineItemsTable.quoteId, quote.id),
          eq(quoteLineItemsTable.organizationId, quote.organizationId),
          eq(quoteLineItemsTable.slabId, slab.id),
        ),
      );

    await recordSlabMemo({
      organizationId: quote.organizationId,
      slabId: slab.id,
      slabRef: slab.qbrSlabId,
      fromDen: slab.denCode,
      toDen: releasedDen,
      fromStage: slab.movementStage,
      toStage: 15,
      eventLabel: `Removed from Sales Quote ${quote.quoteCode} during Invoicing`,
      performedBy,
      notes: `Reservation released at Showroom Bay ${releasedDen}.`,
    });

    const remainingItems = await db
      .select()
      .from(quoteLineItemsTable)
      .where(
        and(
          eq(quoteLineItemsTable.quoteId, quote.id),
          eq(quoteLineItemsTable.organizationId, quote.organizationId),
          eq(quoteLineItemsTable.lineType, "inventory"),
        ),
      );
    const newSubtotal = Math.round(remainingItems.reduce((sum, i) => sum + i.amount, 0) * 100) / 100;
    await db
      .update(salesQuotesTable)
      .set({ subtotal: newSubtotal })
      .where(
        and(
          eq(salesQuotesTable.id, quote.id),
          eq(salesQuotesTable.organizationId, quote.organizationId),
        ),
      );

    res.json(await buildInvoiceQuoteDetail(quote.id, quote.organizationId));
  } catch (err) {
    next(err);
  }
});

function buildFrozenInvoiceLines(
  inventoryItems: Array<typeof quoteLineItemsTable.$inferSelect>,
  pricing: ReturnType<typeof computeQuotePricing>,
  discountDescription: string,
): FrozenInvoiceLine[] {
  const invoiceLines: FrozenInvoiceLine[] = inventoryItems.map((item) => ({
    sourceQuoteLineItemId: item.id,
    lineNumber: item.lineNumber,
    lineType: item.lineType,
    slabId: item.slabId,
    description: item.description,
    amount: item.amount,
  }));
  if (pricing.discountAmount > 0) {
    const label =
      pricing.discountPercent != null
        ? `${discountDescription} (${pricing.discountPercent}%)`
        : discountDescription;
    invoiceLines.push({
      lineNumber: 2,
      lineType: "sales_metadata",
      slabId: null,
      description: label,
      amount: -pricing.discountAmount,
    });
  }
  if (pricing.salesTaxAmount > 0) {
    invoiceLines.push({
      lineNumber: 4,
      lineType: "sales_metadata",
      slabId: null,
      description: `Sales Tax (${pricing.salesTaxRatePercent}%)`,
      amount: pricing.salesTaxAmount,
    });
  }
  if (pricing.processingFeeAmount > 0) {
    invoiceLines.push({
      lineNumber: 6,
      lineType: "sales_metadata",
      slabId: null,
      description: `Payment Processing Fee (${pricing.paymentProcessingFeePercent}%)`,
      amount: pricing.processingFeeAmount,
    });
  }
  return invoiceLines;
}

async function moveSlabsToInvoiceDen(input: {
  organizationId: number;
  attachedSlabs: Array<typeof slabsTable.$inferSelect>;
  resolvedInvoiceDen: ReturnType<typeof resolveDenForStage>;
  invoiceCode: string;
  quoteCode: string;
  clientName: string;
  performedBy: string;
}): Promise<void> {
  if (input.attachedSlabs.length === 0) return;
  const invoiceDen = input.resolvedInvoiceDen.denCode;
  const slabIds = input.attachedSlabs.map((slab) => slab.id);
  await db
    .update(slabsTable)
    .set({ movementStage: 17 })
    .where(
      and(
        eq(slabsTable.organizationId, input.organizationId),
        inArray(slabsTable.id, slabIds),
      ),
    );
  await recordSlabMemosBatch(
    input.organizationId,
    input.attachedSlabs.map((slab) => ({
      slabId: slab.id,
      slabRef: slab.qbrSlabId,
      fromDen: slab.denCode,
      toDen: slab.denCode,
      fromStage: slab.movementStage,
      toStage: 17,
      eventLabel: `Finalized Sales Invoice ${input.invoiceCode} — Reserved at Bay ${slab.denCode} (${invoiceDen})`,
      performedBy: input.performedBy,
      notes: `Converted from Sales Quote ${input.quoteCode} (${input.attachedSlabs.length} slab(s)) for ${input.clientName}.`,
    })),
  );
}

async function deliverFinalizedInvoiceEmail(input: {
  sendEmail: unknown;
  tenant: { organizationId: number; organizationSlug: string; organizationName: string };
  quote: typeof salesQuotesTable.$inferSelect;
  invoiceCode: string;
  invoiceDen: string;
  rep: { fullName: string; initials: string; email?: string | null };
  pricing: ReturnType<typeof computeQuotePricing>;
  paymentLink: { paymentUrl?: string | null; providerName?: string | null } | null;
  lineItems: Array<{ qbrSlabId: string | null; description: string; amount: number; lineType: string }>;
}): Promise<QuoteEmailResult> {
  if (input.sendEmail === false || !input.quote.clientEmail) {
    return {
      sent: false,
      messageId: null,
      fromEmail: null,
      toEmail: input.quote.clientEmail ?? "",
      error: input.quote.clientEmail
        ? null
        : "Contact has no email address; invoice finalized without sending email.",
    };
  }
  return sendSalesInvoiceEmail({
    organizationId: input.tenant.organizationId,
    organizationSlug: input.tenant.organizationSlug,
    companyName: input.tenant.organizationName,
    toEmail: input.quote.clientEmail,
    clientName: input.quote.clientName,
    invoiceCode: input.invoiceCode,
    quoteCode: input.quote.quoteCode,
    invoiceDen: input.invoiceDen,
    salesRepName: input.rep.fullName,
    salesRepInitials: input.rep.initials,
    salesRepEmail: input.rep.email ?? null,
    subtotal: input.pricing.subtotal,
    discountTotal: input.pricing.discountAmount,
    salesTaxRatePercent: input.pricing.salesTaxRatePercent,
    salesTaxAmount: input.pricing.salesTaxAmount,
    cashTotal: input.pricing.cashTotal,
    paymentProcessingFeePercent: input.pricing.paymentProcessingFeePercent,
    processingFeeAmount: input.pricing.processingFeeAmount,
    totalAmount: input.pricing.totalAmount,
    paymentUrl: input.paymentLink?.paymentUrl ?? null,
    paymentProviderName: input.paymentLink?.providerName ?? null,
    lineItems: input.lineItems,
  });
}

function parseDepositPercent(raw: unknown, fallback: number | null | undefined): number {
  const num = raw !== undefined ? Number(raw) : (fallback ?? 50);
  return Number.isFinite(num) ? Math.min(100, Math.max(0, num)) : 50;
}

function parseInvoiceFinalizeDiscount(
  body: { discountMode?: unknown; discountValue?: unknown; discountDescription?: unknown },
  fallbackDiscount: number,
) {
  const discountMode: "amount" | "percent" = body.discountMode === "percent" ? "percent" : "amount";
  const discountValue = body.discountValue !== undefined ? Number(body.discountValue) : fallbackDiscount;
  const discountDescription =
    typeof body.discountDescription === "string" && body.discountDescription.trim()
      ? body.discountDescription.trim()
      : "Sales Courtesy Discount";
  return { discountMode, discountValue, discountDescription };
}

function buildFinalizedInvoiceDetail(
  quote: typeof salesQuotesTable.$inferSelect,
  invoice: typeof salesInvoicesTable.$inferSelect,
  invoiceItems: Array<typeof salesInvoiceItemsTable.$inferSelect>,
  attachedSlabs: Array<typeof slabsTable.$inferSelect>,
) {
  const finalizedSlabs = attachedSlabs.map((slab) => ({ ...slab, movementStage: 17 }));
  const items = invoiceItems.map((item) => ({
    id: item.id,
    quoteId: quote.id,
    lineNumber: item.lineNumber,
    lineType: item.lineType,
    slabId: item.slabId,
    description: item.description,
    amount: item.amount,
  }));
  return formatInvoiceQuoteDetail(quote, invoice, items, finalizedSlabs);
}

router.post("/invoices/:quoteId/finalize", async (req, res, next) => {
  try {
    const quoteId = Number(req.params.quoteId);
    const body = req.body as {
      performedBy?: unknown;
      discountDescription?: unknown;
      discountMode?: unknown;
      discountValue?: unknown;
      depositPercent?: unknown;
      sendEmail?: unknown;
    };
    const performedBy = typeof body.performedBy === "string" ? body.performedBy.trim() : "";

    if (!isPositiveInt(quoteId) || !performedBy) {
      res.status(400).json({ error: "quoteId and performedBy are required." });
      return;
    }

    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, req.tenant!.organizationId)));
    if (!quote || quote.status !== 1 || quote.stage !== 1) {
      res.status(400).json({ error: "Only an open Sales Quote (stage 1) can be finalized into a Sales Invoice." });
      return;
    }
    const ownerCheck = await assertSalesObjectOwner(req, quote.salesRepUserId, "sales quote");
    if (!ownerCheck.ok) {
      res.status(ownerCheck.status).json({ error: ownerCheck.error });
      return;
    }

    const attachedSlabs = await db
      .select()
      .from(slabsTable)
      .where(
        and(
          eq(slabsTable.organizationId, quote.organizationId),
          eq(slabsTable.activeQuoteId, quote.id),
        ),
      );
    if (attachedSlabs.length === 0) {
      res.status(400).json({ error: "No slabs are attached to this Sales Quote." });
      return;
    }

    const rep = await resolveRepProfile(quote.salesRepUserId || performedBy, quote.organizationId);
    const existingInvoices = await db
      .select({ invoiceCode: salesInvoicesTable.invoiceCode })
      .from(salesInvoicesTable)
      .where(eq(salesInvoicesTable.organizationId, quote.organizationId));
    const seq = nextInvoiceSequenceForRepDate(
      existingInvoices.map((r) => r.invoiceCode),
      rep.initials,
    );
    const invoiceCode = buildInvoiceCode(rep.initials, seq);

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
    const { discountMode, discountValue, discountDescription } = parseInvoiceFinalizeDiscount(
      body,
      quote.discountTotal,
    );

    const pricing = computeQuotePricing({
      subtotal: inventorySubtotal,
      discountMode,
      discountValue,
      salesTaxRatePercent: settings.salesTaxRatePercent,
      paymentProcessingFeePercent: settings.paymentProcessingFeePercent,
    });
    const invoiceLines = buildFrozenInvoiceLines(inventoryItems, pricing, discountDescription);

    const clientId = await ensureQuoteClientLink(quote);
    if (clientId == null) {
      res.status(400).json({ error: "Select a saved client before finalizing this invoice." });
      return;
    }
    const depositPercent = parseDepositPercent(body.depositPercent, quote.depositPercent);
    const { invoice, items: invoiceItems } = await createSalesInvoiceSnapshotWithItems({
      quote,
      clientId,
      invoiceCode,
      pricing,
      depositPercent,
      refundWindowHours: settings.refundWindowHours,
      refundWindowConfigured: settings.refundWindowConfigured,
      lines: invoiceLines,
      preloadedSlabs: attachedSlabs,
    });

    const { wh2ZoneCount } = await getFacilityZoneCounts(
      req.tenant!.organizationId,
      req.tenant!.organizationName,
    );
    const resolvedInvoiceDen = resolveDenForStage(17, {
      invoiceCode,
      zoneCount: wh2ZoneCount,
    });
    const invoiceDen = resolvedInvoiceDen.denCode;

    await moveSlabsToInvoiceDen({
      organizationId: quote.organizationId,
      attachedSlabs,
      resolvedInvoiceDen,
      invoiceCode,
      quoteCode: quote.quoteCode,
      clientName: quote.clientName,
      performedBy,
    });

    const [updatedQuote] = await db
      .update(salesQuotesTable)
      .set({
        invoiceCode,
        depositPercent,
        stage: 2,
        invoicedAt: new Date(),
      })
      .where(
        and(
          eq(salesQuotesTable.id, quote.id),
          eq(salesQuotesTable.organizationId, quote.organizationId),
        ),
      )
      .returning();

    const finalizedQuote = updatedQuote ?? quote;
    const paymentLink = null;
    const detail = buildFinalizedInvoiceDetail(finalizedQuote, invoice, invoiceItems, attachedSlabs);

    // Commit DB transaction and release connection/locks before external email I/O.
    await commitRequestRlsTransaction(req);

    const emailResult = await deliverFinalizedInvoiceEmail({
      sendEmail: body.sendEmail,
      tenant: req.tenant!,
      quote: finalizedQuote,
      invoiceCode,
      invoiceDen,
      rep,
      pricing,
      paymentLink,
      lineItems: detail.lineItems.map((i) => ({
        qbrSlabId: i.qbrSlabId,
        description: i.description,
        amount: i.amount,
        lineType: i.lineType,
      })),
    });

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
