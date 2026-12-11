import { doublePrecision, integer, serial, text, timestamp } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { salesQuotesTable } from "./quotes";
import { paymentsSchema } from "./schemas";

export const paymentTransactionsTable = paymentsSchema.table("payment_transactions", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .default(1)
    .references(() => organizationsTable.id),
  salesQuoteId: integer("sales_quote_id")
    .notNull()
    .references(() => salesQuotesTable.id),
  provider: text("provider").notNull(),
  paymentMethod: text("payment_method").notNull(),
  status: text("status").notNull().default("pending"),
  amount: doublePrecision("amount").notNull(),
  currency: text("currency").notNull().default("USD"),
  externalReference: text("external_reference"),
  recordedBy: text("recorded_by"),
  paidAt: timestamp("paid_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type PaymentTransactionRow = typeof paymentTransactionsTable.$inferSelect;
export type NewPaymentTransactionRow = typeof paymentTransactionsTable.$inferInsert;
