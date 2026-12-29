/**
 * Audited edit of a draft, quote or unpaid invoice.
 * Every write runs on the request's tenant transaction, so quote, slab, invoice and audit rows stay together.
 */
import type { Request } from "express";
import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  paymentTransactionsTable,
  quoteEditEventsTable,
  quoteLineItemsTable,
  salesInvoiceItemsTable,
  salesInvoicesTable,
  salesQuotesTable,
  shipToContactsTable,
  slabsTable,
} from "@workspace/db";
import type { EditSalesQuoteBody } from "@workspace/api-zod";
import { computeQuotePricing } from "../routes/sales-quote-builder";
import { upsertQuoteClientRecord } from "./quote-client";
import { assertSalesObjectOwner } from "./sales-ownership";
import {
  claimReservedSlabRowsBatch,
  lockAvailableShowroomSlabs,
  recordSlabMemosBatch,
  releaseReservedSlabRowsBatch,
} from "./slab-reservation";

type EditInput = ReturnType<typeof EditSalesQuoteBody.parse>;
type Quote = typeof salesQuotesTable.$inferSelect;
type Invoice = typeof salesInvoicesTable.$inferSelect | undefined;
type Slab = typeof slabsTable.$inferSelect;
type LineItem = typeof quoteLineItemsTable.$inferSelect;
type Pricing = ReturnType<typeof computeQuotePricing>;
type InvoiceLine = typeof salesInvoiceItemsTable.$inferInsert;

type Refusal = { ok: false; status: number; error: string };
export type QuoteEditResult = { ok: true; quoteId: number } | Refusal;

type EditContext = { organizationId: number; quote: Quote; performedBy: string; reason: string };

const refuse = (status: number, error: string): Refusal => ({ ok: false, status, error });
const roundMoney = (value: number) => Math.round(value * 100) / 100;
const trimmedOrNull = (value: string | null | undefined) => value?.trim() || null;

async function loadEditableQuote(req: Request, organizationId: number, quoteId: number) {
  const [quote] = await db
    .select()
    .from(salesQuotesTable)
    .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, organizationId)));
  if (!quote) return refuse(404, "Quote not found.");
  const ownerCheck = await assertSalesObjectOwner(req, quote.salesRepUserId, "sales quote");
  if (!ownerCheck.ok) return refuse(ownerCheck.status, ownerCheck.error);
  if (quote.status !== 1 || ![-1, 1, 2].includes(quote.stage)) {
    return refuse(409, "Only open drafts, quotes, and unpaid invoices can be edited.");
  }
  return { ok: true as const, quote };
}

async function hasCheckoutActivity(organizationId: number, quote: Quote, invoice: Invoice) {
  const payments = await db
    .select({ status: paymentTransactionsTable.status })
    .from(paymentTransactionsTable)
    .where(and(
      eq(paymentTransactionsTable.organizationId, organizationId),
      invoice
        ? eq(paymentTransactionsTable.salesInvoiceId, invoice.id)
        : eq(paymentTransactionsTable.salesQuoteId, quote.id),
    ));
  return Boolean(
    invoice?.paymentUrl ||
    quote.paymentUrl ||
    payments.some((payment) => ["pending", "paid", "refunded"].includes(payment.status)),
  );
}

async function loadUnpaidInvoice(organizationId: number, quote: Quote) {
  const [invoice] = await db
    .select()
    .from(salesInvoicesTable)
    .where(and(
      eq(salesInvoicesTable.organizationId, organizationId),
      eq(salesInvoicesTable.sourceQuoteId, quote.id),
    ))
    .limit(1);
  if (await hasCheckoutActivity(organizationId, quote, invoice)) {
    return refuse(409, "This record has a live checkout link or payment activity. Close or complete checkout before editing.");
  }
  if (invoice && invoice.status !== "issued") return refuse(409, "Only unpaid issued invoices can be edited.");
  return { ok: true as const, invoice };
}

function isInvalidLine(item: { description: string; lineType: string; slabId: number | null; amount: number }) {
  if (!item.description) return true;
  if (item.lineType === "inventory") return !item.slabId || item.amount <= 0;
  return item.lineType === "sales_metadata" && item.slabId != null;
}

function parseEditLines(items: EditInput["items"]) {
  const lines = items.map((item) => ({
    ...item,
    description: item.description.trim(),
    amount: roundMoney(item.amount),
    slabId: item.slabId ?? null,
  }));
  if (lines.some(isInvalidLine)) {
    return refuse(400, "Slab lines need a slab and positive price; other lines cannot reference a slab.");
  }
  const slabIds = lines.filter((item) => item.lineType === "inventory").map((item) => item.slabId!);
  if (slabIds.length === 0 || new Set(slabIds).size !== slabIds.length) {
    return refuse(400, "Keep at least one slab and include each slab only once.");
  }
  return { ok: true as const, lines, slabIds };
}

type EditLines = Extract<ReturnType<typeof parseEditLines>, { ok: true }>["lines"];

/** Locks newly added slabs and confirms removed ones are still held by this quote. */
async function planSlabChanges(context: EditContext, oldItems: LineItem[], selectedSlabIds: number[]) {
  const { organizationId, quote } = context;
  const oldSlabIds = oldItems
    .filter((item) => item.lineType === "inventory" && item.slabId != null)
    .map((item) => item.slabId!);
  const oldSet = new Set(oldSlabIds);
  const selectedSet = new Set(selectedSlabIds);
  const addedIds = selectedSlabIds.filter((slabId) => !oldSet.has(slabId));
  const removedIds = oldSlabIds.filter((slabId) => !selectedSet.has(slabId));
  const lockedNew = addedIds.length
    ? await lockAvailableShowroomSlabs(organizationId, addedIds)
    : { ok: true as const, slabs: [] as Slab[] };
  if (!lockedNew.ok) return refuse(lockedNew.status, lockedNew.error);
  const allSlabs = await db
    .select()
    .from(slabsTable)
    .where(and(
      eq(slabsTable.organizationId, organizationId),
      inArray(slabsTable.id, [...new Set([...oldSlabIds, ...addedIds])]),
    ));
  const slabById = new Map(allSlabs.map((slab) => [slab.id, slab]));
  if (removedIds.some((slabId) => slabById.get(slabId)?.activeQuoteId !== quote.id)) {
    return refuse(409, "A slab reservation changed. Reload the quote and try again.");
  }
  const removed = removedIds.flatMap((slabId) => slabById.get(slabId) ?? []);
  return { ok: true as const, added: lockedNew.slabs, removed, slabById };
}

async function releaseRemovedSlabs({ organizationId, quote, performedBy, reason }: EditContext, removed: Slab[]) {
  if (removed.length === 0) return;
  const releasedDenBySlabId = await releaseReservedSlabRowsBatch(organizationId, removed);
  await recordSlabMemosBatch(
    organizationId,
    removed.map((slab) => ({
      slabId: slab.id,
      slabRef: slab.qbrSlabId,
      fromDen: slab.denCode,
      toDen: releasedDenBySlabId.get(slab.id) ?? slab.denCode,
      fromStage: slab.movementStage,
      toStage: 15,
      eventLabel: `Slab removed from ${quote.quoteCode} during audited edit`,
      performedBy,
      notes: `Edit reason: ${reason}`,
    })),
  );
}

function stageForQuote(quote: Quote): 15 | 16 | 17 {
  if (quote.stage === -1) return 15;
  return quote.stage === 1 ? 16 : 17;
}

async function claimAddedSlabs({ organizationId, quote, performedBy, reason }: EditContext, added: Slab[], lines: EditLines) {
  if (added.length === 0) return;
  const targetStage = stageForQuote(quote);
  const requestedBySlabId = new Map(
    lines.flatMap((item) => (item.slabId != null ? [[item.slabId, item] as const] : [])),
  );
  const claimedIds = await claimReservedSlabRowsBatch({
    organizationId,
    quoteId: quote.id,
    nextStage: targetStage,
    items: added.map((slab) => ({ slab, retailPrice: requestedBySlabId.get(slab.id)!.amount })),
  });
  const missed = added.find((slab) => !claimedIds.has(slab.id));
  if (missed) throw new Error(`Could not reserve slab ${missed.qbrSlabId} during quote edit.`);
  await recordSlabMemosBatch(
    organizationId,
    added.map((slab) => ({
      slabId: slab.id,
      slabRef: slab.qbrSlabId,
      fromDen: slab.denCode,
      toDen: slab.denCode,
      fromStage: 15,
      toStage: targetStage,
      eventLabel: `Slab added to ${quote.quoteCode} during audited edit`,
      performedBy,
      notes: `Edit reason: ${reason}`,
    })),
  );
}

function readClient(input: EditInput) {
  return {
    clientName: input.clientName.trim(),
    clientEmail: trimmedOrNull(input.clientEmail),
    clientPhone: trimmedOrNull(input.clientPhone),
  };
}

function readShipTo(input: EditInput) {
  return {
    shipToName: trimmedOrNull(input.shipToName),
    shipToCompany: trimmedOrNull(input.shipToCompany),
    shipToEmail: trimmedOrNull(input.shipToEmail),
    shipToPhone: trimmedOrNull(input.shipToPhone),
    shipToAddress: trimmedOrNull(input.shipToAddress),
  };
}

type ShipTo = ReturnType<typeof readShipTo>;

/** Saves the Ship To contact when it is complete enough to reuse; returns its id. */
async function saveShipToContact(organizationId: number, clientId: number, shipTo: ShipTo): Promise<number | null> {
  const { shipToName: name, shipToCompany: company, shipToEmail: email, shipToPhone: phone, shipToAddress: address } = shipTo;
  if (!name || !company || !email || !phone) return null;
  const [existing] = await db
    .select({ id: shipToContactsTable.id })
    .from(shipToContactsTable)
    .where(and(
      eq(shipToContactsTable.organizationId, organizationId),
      eq(shipToContactsTable.clientId, clientId),
      eq(shipToContactsTable.name, name),
      eq(shipToContactsTable.email, email),
    ))
    .limit(1);
  if (existing) {
    await db.update(shipToContactsTable)
      .set({ company, phone, address, status: 1 })
      .where(and(eq(shipToContactsTable.id, existing.id), eq(shipToContactsTable.organizationId, organizationId)));
    return existing.id;
  }
  const [created] = await db.insert(shipToContactsTable)
    .values({ organizationId, clientId, name, company, email, phone, address, status: 1 })
    .returning({ id: shipToContactsTable.id });
  return created?.id ?? null;
}

/** Rewrites the quote lines: slabs take odd line numbers, everything else even. */
async function replaceQuoteLines({ organizationId, quote }: EditContext, lines: EditLines) {
  await db.delete(quoteLineItemsTable).where(and(
    eq(quoteLineItemsTable.organizationId, organizationId),
    eq(quoteLineItemsTable.quoteId, quote.id),
  ));
  let nextInventoryLine = 1;
  let nextMetadataLine = 2;
  const inserted: LineItem[] = [];
  for (const item of lines) {
    const lineNumber = item.lineType === "inventory" ? nextInventoryLine : nextMetadataLine;
    if (item.lineType === "inventory") nextInventoryLine += 2;
    else nextMetadataLine += 2;
    const [created] = await db.insert(quoteLineItemsTable).values({
      organizationId,
      quoteId: quote.id,
      lineNumber,
      lineType: item.lineType,
      slabId: item.slabId,
      description: item.description,
      amount: item.amount,
    }).returning();
    if (created) inserted.push(created);
  }
  return inserted;
}

/** Totals for the new lines; an invoice also re-applies its frozen tax and fee rates. */
function priceEdit(items: LineItem[], invoice: Invoice) {
  const sum = (amounts: number[]) => roundMoney(amounts.reduce((total, amount) => total + amount, 0));
  const subtotal = sum(items.filter((item) => item.amount > 0).map((item) => item.amount));
  const discountAmount = sum(items.filter((item) => item.amount < 0).map((item) => Math.abs(item.amount)));
  const pricing = invoice
    ? computeQuotePricing({
        subtotal,
        discountMode: "amount",
        discountValue: discountAmount,
        salesTaxRatePercent: invoice.salesTaxRatePercent,
        paymentProcessingFeePercent: invoice.processingFeeRatePercent,
      })
    : null;
  return {
    pricing,
    subtotal,
    discountTotal: pricing?.discountAmount ?? discountAmount,
    totalAmount: pricing?.totalAmount ?? Math.max(0, roundMoney(subtotal - discountAmount)),
  };
}

function buildInvoiceLines(
  organizationId: number,
  invoiceId: number,
  items: LineItem[],
  slabById: Map<number, Slab>,
  pricing: Pricing,
): InvoiceLine[] {
  const lines: InvoiceLine[] = items.map((item) => {
    const slab = item.slabId == null ? undefined : slabById.get(item.slabId);
    return {
      organizationId,
      invoiceId,
      sourceQuoteLineItemId: item.id,
      lineNumber: item.lineNumber,
      lineType: item.lineType,
      slabId: item.slabId,
      slabQbrId: slab?.qbrSlabId ?? null,
      slabSqFt: slab?.sqFt ?? null,
      description: item.description,
      amount: item.amount,
    };
  });
  let nextExtraLine = Math.max(0, ...lines.map((item) => item.lineNumber)) + 2;
  if (nextExtraLine % 2 !== 0) nextExtraLine += 1;
  const charges = [
    { description: `Sales Tax (${pricing.salesTaxRatePercent}%)`, amount: pricing.salesTaxAmount },
    { description: `Payment Processing Fee (${pricing.paymentProcessingFeePercent}%)`, amount: pricing.processingFeeAmount },
  ];
  for (const charge of charges.filter((entry) => entry.amount > 0)) {
    lines.push({
      organizationId,
      invoiceId,
      lineNumber: nextExtraLine,
      lineType: "sales_metadata",
      slabId: null,
      slabQbrId: null,
      slabSqFt: null,
      ...charge,
    });
    nextExtraLine += 2;
  }
  return lines;
}

async function rewriteInvoice(
  organizationId: number,
  invoice: NonNullable<Invoice>,
  lines: InvoiceLine[],
  parties: Partial<typeof salesInvoicesTable.$inferInsert>,
  pricing: Pricing,
) {
  await db.delete(salesInvoiceItemsTable).where(and(
    eq(salesInvoiceItemsTable.organizationId, organizationId),
    eq(salesInvoiceItemsTable.invoiceId, invoice.id),
  ));
  await db.insert(salesInvoiceItemsTable).values(lines);
  await db.update(salesInvoicesTable).set({
    ...parties,
    subtotal: pricing.subtotal,
    discountTotal: pricing.discountAmount,
    salesTaxRatePercent: pricing.salesTaxRatePercent,
    salesTaxAmount: pricing.salesTaxAmount,
    processingFeeRatePercent: pricing.paymentProcessingFeePercent,
    processingFeeAmount: pricing.processingFeeAmount,
    cashTotal: pricing.cashTotal,
    totalAmount: pricing.totalAmount,
    depositAmount: roundMoney(pricing.totalAmount * (invoice.depositPercent / 100)),
    pricingSnapshotVersion: invoice.pricingSnapshotVersion + 1,
  }).where(and(
    eq(salesInvoicesTable.id, invoice.id),
    eq(salesInvoicesTable.organizationId, organizationId),
  ));
}

type AuditedLine = { lineType: string; slabId: number | null; description: string; amount: number };

/** One side (before or after) of the audit history entry. */
function auditState(
  client: ReturnType<typeof readClient> | { clientName: string; clientEmail: string | null; clientPhone: string | null },
  shipTo: ShipTo,
  items: AuditedLine[],
  invoice: { invoiceCode: string; subtotal: number; discountTotal: number; totalAmount: number } | null,
) {
  return {
    client: { name: client.clientName, email: client.clientEmail, phone: client.clientPhone },
    shipTo: {
      name: shipTo.shipToName,
      company: shipTo.shipToCompany,
      email: shipTo.shipToEmail,
      phone: shipTo.shipToPhone,
      address: shipTo.shipToAddress,
    },
    items: items.map(({ lineType, slabId, description, amount }) => ({ lineType, slabId, description, amount })),
    invoice,
  };
}

function invoiceTotals(invoice: NonNullable<Invoice>) {
  const { invoiceCode, subtotal, discountTotal, totalAmount } = invoice;
  return { invoiceCode, subtotal, discountTotal, totalAmount };
}

/** Saves the new client, Ship To, lines, totals and invoice; returns the audit "after" state. */
async function saveEditedRecords(
  context: EditContext,
  input: EditInput,
  lines: EditLines,
  invoice: Invoice,
  slabById: Map<number, Slab>,
) {
  const { organizationId, quote } = context;
  const clientId = await upsertQuoteClientRecord(organizationId, {
    clientName: input.clientName,
    clientEmail: input.clientEmail,
    clientPhone: input.clientPhone,
  });
  const client = readClient(input);
  const shipTo = readShipTo(input);
  const shipToContactId = await saveShipToContact(organizationId, clientId, shipTo);
  const parties = { clientId, ...client, shipToContactId, ...shipTo };
  const inserted = await replaceQuoteLines(context, lines);
  const { pricing, subtotal, discountTotal, totalAmount } = priceEdit(inserted, invoice);

  await db.update(salesQuotesTable).set({ ...parties, subtotal, discountTotal, totalAmount }).where(and(
    eq(salesQuotesTable.id, quote.id),
    eq(salesQuotesTable.organizationId, organizationId),
  ));
  if (invoice && pricing) {
    const invoiceLines = buildInvoiceLines(organizationId, invoice.id, inserted, slabById, pricing);
    await rewriteInvoice(organizationId, invoice, invoiceLines, parties, pricing);
  }
  const totals = invoice
    ? { invoiceCode: invoice.invoiceCode, subtotal: pricing?.subtotal ?? subtotal, discountTotal, totalAmount }
    : null;
  return auditState(client, shipTo, inserted, totals);
}

export async function applyQuoteEdit(
  req: Request,
  organizationId: number,
  quoteId: number,
  input: EditInput,
): Promise<QuoteEditResult> {
  const found = await loadEditableQuote(req, organizationId, quoteId);
  if (!found.ok) return found;
  const { quote } = found;
  const billing = await loadUnpaidInvoice(organizationId, quote);
  if (!billing.ok) return billing;
  const parsed = parseEditLines(input.items);
  if (!parsed.ok) return parsed;

  const context: EditContext = {
    organizationId,
    quote,
    performedBy: req.tenant!.userCode,
    reason: input.reason.trim(),
  };
  const oldItems = await db
    .select()
    .from(quoteLineItemsTable)
    .where(and(
      eq(quoteLineItemsTable.organizationId, organizationId),
      eq(quoteLineItemsTable.quoteId, quote.id),
    ));
  const slabs = await planSlabChanges(context, oldItems, parsed.slabIds);
  if (!slabs.ok) return slabs;
  const beforeState = auditState(quote, quote, oldItems, billing.invoice ? invoiceTotals(billing.invoice) : null);

  await releaseRemovedSlabs(context, slabs.removed);
  await claimAddedSlabs(context, slabs.added, parsed.lines);
  const afterState = await saveEditedRecords(context, input, parsed.lines, billing.invoice, slabs.slabById);

  await db.insert(quoteEditEventsTable).values({
    organizationId,
    quoteId: quote.id,
    actorUserId: req.user?.id ?? context.performedBy,
    actorUserCode: context.performedBy,
    reason: context.reason,
    beforeState,
    afterState,
  });
  return { ok: true, quoteId: quote.id };
}
