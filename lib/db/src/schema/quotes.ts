import { serial, integer, text, doublePrecision, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { salesSchema } from "./schemas";
import { clientsTable } from "./clients";
import { slabsTable } from "./inventory";

export const salesQuotesTable = salesSchema.table(
  "sales_quotes",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    quoteCode: text("quote_code").notNull(),
    clientId: integer("client_id").references(() => clientsTable.id),
    invoiceCode: text("invoice_code"),
    transactionId: text("transaction_id"),
    paymentUrl: text("payment_url"),
    paymentProviderName: text("payment_provider_name"),
    clientName: text("client_name").notNull(),
    clientEmail: text("client_email"),
    clientPhone: text("client_phone"),
    employeeInitials: text("employee_initials").notNull(),
    salesRepUserId: text("sales_rep_user_id").notNull(),
    stage: integer("stage").notNull().default(-1), // -1..5
    subtotal: doublePrecision("subtotal").notNull().default(0),
    discountTotal: doublePrecision("discount_total").notNull().default(0),
    totalAmount: doublePrecision("total_amount").notNull().default(0),
    status: integer("status").notNull().default(1),
    quotedAt: timestamp("quoted_at"),
    invoicedAt: timestamp("invoiced_at"),
    cancelledAt: timestamp("cancelled_at"),
    paidAt: timestamp("paid_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("sales_quotes_org_code_uidx").on(table.organizationId, table.quoteCode),
  ],
);

export const quoteLineItemsTable = salesSchema.table("quote_line_items", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .default(1)
    .references(() => organizationsTable.id),
  quoteId: integer("quote_id")
    .notNull()
    .references(() => salesQuotesTable.id, { onDelete: "cascade" }),
  lineNumber: integer("line_number").notNull(), // ODD = inventory, EVEN = sales_metadata
  lineType: text("line_type").notNull(), // inventory | sales_metadata
  slabId: integer("slab_id").references(() => slabsTable.id),
  description: text("description").notNull(),
  amount: doublePrecision("amount").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type SalesQuoteRow = typeof salesQuotesTable.$inferSelect;
export type QuoteLineItemRow = typeof quoteLineItemsTable.$inferSelect;
