import { check, doublePrecision, index, integer, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { organizationsTable } from "./organizations";
import { salesQuotesTable } from "./quotes";
import { salesInvoicesTable } from "./sales-invoices";
import { paymentsSchema } from "./schemas";

export const paymentTransactionsTable = paymentsSchema.table(
  "payment_transactions",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    salesQuoteId: integer("sales_quote_id").references(() => salesQuotesTable.id),
    salesInvoiceId: integer("sales_invoice_id").references(() => salesInvoicesTable.id),
    provider: text("provider").notNull(),
    paymentMethod: text("payment_method").notNull(),
    status: text("status").notNull().default("pending"),
    amount: doublePrecision("amount").notNull(),
    currency: text("currency").notNull().default("USD"),
    externalReference: text("external_reference"),
    recordedBy: text("recorded_by"),
    paidAt: timestamp("paid_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    check(
      "payment_transactions_quote_or_invoice_chk",
      sql`${table.salesQuoteId} IS NOT NULL OR ${table.salesInvoiceId} IS NOT NULL`,
    ),
    check(
      "payment_transactions_status_chk",
      sql`${table.status} IN ('pending', 'paid', 'refunded', 'voided', 'failed')`,
    ),
    uniqueIndex("payment_transactions_org_provider_external_ref_uidx")
      .on(table.organizationId, table.provider, table.externalReference)
      .where(sql`${table.externalReference} IS NOT NULL`),
    index("payment_transactions_org_invoice_idx").on(table.organizationId, table.salesInvoiceId),
    index("payment_transactions_org_quote_idx").on(table.organizationId, table.salesQuoteId),
  ],
);

export type PaymentTransactionRow = typeof paymentTransactionsTable.$inferSelect;
export type NewPaymentTransactionRow = typeof paymentTransactionsTable.$inferInsert;
