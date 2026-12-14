import { and, eq, inArray } from "drizzle-orm";
import {
  clientsTable,
  db,
  salesInvoiceItemsTable,
  salesInvoicesTable,
  salesQuotesTable,
  slabsTable,
  type SalesQuoteRow,
} from "@workspace/db";

export type FrozenInvoicePricing = {
  subtotal: number;
  discountAmount: number;
  salesTaxRatePercent: number;
  salesTaxAmount: number;
  paymentProcessingFeePercent: number;
  processingFeeAmount: number;
  cashTotal: number;
  totalAmount: number;
};

export type FrozenInvoiceLine = {
  lineNumber: number;
  lineType: string;
  slabId: number | null;
  description: string;
  amount: number;
  sourceQuoteLineItemId?: number | null;
};

export async function ensureQuoteClientLink(quote: SalesQuoteRow): Promise<number | null> {
  if (quote.clientId != null) return quote.clientId;
  const name = quote.clientName.trim().replace(/\s+/g, " ");
  if (!name || name.toLowerCase() === "pending contact") return null;

  const nameKey = name.normalize("NFKC").toLowerCase();
  const [client] = await db
    .insert(clientsTable)
    .values({
      organizationId: quote.organizationId,
      nameKey,
      name,
      email: quote.clientEmail,
      phone: quote.clientPhone,
      status: 1,
    })
    .onConflictDoUpdate({
      target: [clientsTable.organizationId, clientsTable.nameKey],
      set: { status: 1, updatedAt: new Date() },
    })
    .returning({ id: clientsTable.id });
  if (!client) return null;

  await db
    .update(salesQuotesTable)
    .set({ clientId: client.id })
    .where(
      and(
        eq(salesQuotesTable.id, quote.id),
        eq(salesQuotesTable.organizationId, quote.organizationId),
      ),
    );
  return client.id;
}

export type CreateSalesInvoiceSnapshotInput = {
  quote: SalesQuoteRow;
  clientId: number;
  invoiceCode: string;
  pricing: FrozenInvoicePricing;
  depositPercent?: number;
  refundWindowHours: number | null;
  refundWindowConfigured: boolean;
  issuedAt?: Date;
  pricingSnapshotVersion?: number;
  lines: FrozenInvoiceLine[];
  preloadedSlabs?: Array<{ id: number; qbrSlabId: string; sqFt: number | null }>;
};

export async function createSalesInvoiceSnapshotWithItems(input: CreateSalesInvoiceSnapshotInput) {
  const existing = await db
    .select({ id: salesInvoicesTable.id })
    .from(salesInvoicesTable)
    .where(
      and(
        eq(salesInvoicesTable.organizationId, input.quote.organizationId),
        eq(salesInvoicesTable.sourceQuoteId, input.quote.id),
      ),
    )
    .limit(1);
  if (existing.length) throw new Error("This quote already has a sales invoice.");

  const slabIds = [...new Set(input.lines.map((line) => line.slabId).filter((id): id is number => id != null))];
  const preloadedMap = new Map((input.preloadedSlabs ?? []).map((slab) => [slab.id, slab]));
  const missingSlabIds = slabIds.filter((id) => !preloadedMap.has(id));
  const fetchedSlabs =
    missingSlabIds.length > 0
      ? await db
          .select({ id: slabsTable.id, qbrSlabId: slabsTable.qbrSlabId, sqFt: slabsTable.sqFt })
          .from(slabsTable)
          .where(
            and(
              eq(slabsTable.organizationId, input.quote.organizationId),
              inArray(slabsTable.id, missingSlabIds),
            ),
          )
      : [];
  const slabMap = new Map<number, { id: number; qbrSlabId: string; sqFt: number | null }>(preloadedMap);
  for (const slab of fetchedSlabs) {
    slabMap.set(slab.id, slab);
  }

  const rawDeposit = input.depositPercent ?? input.quote.depositPercent ?? 50;
  const depositPercent = Number.isFinite(rawDeposit) ? Math.min(100, Math.max(0, rawDeposit)) : 50;
  const depositAmount = Math.round(input.pricing.totalAmount * (depositPercent / 100) * 100) / 100;

  return db.transaction(async (tx) => {
    const [invoice] = await tx
      .insert(salesInvoicesTable)
      .values({
        organizationId: input.quote.organizationId,
        sourceQuoteId: input.quote.id,
        clientId: input.clientId,
        invoiceCode: input.invoiceCode,
        quoteCode: input.quote.quoteCode,
        clientName: input.quote.clientName,
        clientEmail: input.quote.clientEmail,
        clientPhone: input.quote.clientPhone,
        shipToContactId: input.quote.shipToContactId ?? null,
        shipToName: input.quote.shipToName ?? null,
        shipToCompany: input.quote.shipToCompany ?? null,
        shipToEmail: input.quote.shipToEmail ?? null,
        shipToPhone: input.quote.shipToPhone ?? null,
        shipToAddress: input.quote.shipToAddress ?? null,
        employeeInitials: input.quote.employeeInitials,
        salesRepUserId: input.quote.salesRepUserId,
        status: "issued",
        subtotal: input.pricing.subtotal,
        discountTotal: input.pricing.discountAmount,
        salesTaxRatePercent: input.pricing.salesTaxRatePercent,
        salesTaxAmount: input.pricing.salesTaxAmount,
        processingFeeRatePercent: input.pricing.paymentProcessingFeePercent,
        processingFeeAmount: input.pricing.processingFeeAmount,
        refundWindowHours: input.refundWindowHours,
        refundWindowConfigured: input.refundWindowConfigured,
        cashTotal: input.pricing.cashTotal,
        depositPercent,
        depositAmount,
        totalAmount: input.pricing.totalAmount,
        pricingSnapshotVersion: input.pricingSnapshotVersion ?? 1,
        issuedAt: input.issuedAt ?? new Date(),
      })
      .returning();
    if (!invoice) throw new Error("Sales invoice insert returned no row.");

    const items =
      input.lines.length > 0
        ? await tx
            .insert(salesInvoiceItemsTable)
            .values(
              input.lines.map((line) => {
                const slab = line.slabId == null ? undefined : slabMap.get(line.slabId);
                return {
                  organizationId: input.quote.organizationId,
                  invoiceId: invoice.id,
                  sourceQuoteLineItemId: line.sourceQuoteLineItemId ?? null,
                  lineNumber: line.lineNumber,
                  lineType: line.lineType,
                  slabId: line.slabId,
                  slabQbrId: slab?.qbrSlabId ?? null,
                  slabSqFt: slab?.sqFt ?? null,
                  description: line.description,
                  amount: line.amount,
                };
              }),
            )
            .returning()
        : [];
    return { invoice, items };
  });
}

export async function createSalesInvoiceSnapshot(input: CreateSalesInvoiceSnapshotInput) {
  const { invoice } = await createSalesInvoiceSnapshotWithItems(input);
  return invoice;
}
