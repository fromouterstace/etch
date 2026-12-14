import { foreignKey, index, serial, integer, text, doublePrecision, timestamp, unique, uniqueIndex } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { salesSchema } from "./schemas";
import { clientsTable, shipToContactsTable } from "./clients";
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
    shipToContactId: integer("ship_to_contact_id").references(() => shipToContactsTable.id),
    shipToName: text("ship_to_name"),
    shipToCompany: text("ship_to_company"),
    shipToEmail: text("ship_to_email"),
    shipToPhone: text("ship_to_phone"),
    shipToAddress: text("ship_to_address"),
    employeeInitials: text("employee_initials").notNull(),
    salesRepUserId: text("sales_rep_user_id").notNull(),
    stage: integer("stage").notNull().default(-1), // -1..5
    subtotal: doublePrecision("subtotal").notNull().default(0),
    discountTotal: doublePrecision("discount_total").notNull().default(0),
    depositPercent: doublePrecision("deposit_percent").notNull().default(50),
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
    unique("sales_quotes_org_id_uq").on(table.organizationId, table.id),
    index("sales_quotes_org_status_created_idx").on(
      table.organizationId,
      table.status,
      table.createdAt,
    ),
    index("sales_quotes_org_rep_idx").on(table.organizationId, table.salesRepUserId),
    foreignKey({
      columns: [table.organizationId, table.clientId],
      foreignColumns: [clientsTable.organizationId, clientsTable.id],
      name: "sales_quotes_org_client_fk",
    }),
    foreignKey({
      columns: [table.organizationId, table.shipToContactId],
      foreignColumns: [shipToContactsTable.organizationId, shipToContactsTable.id],
      name: "sales_quotes_org_ship_to_fk",
    }),
  ],
);

export const quoteLineItemsTable = salesSchema.table(
  "quote_line_items",
  {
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
  },
  (table) => [
    index("quote_line_items_org_quote_idx").on(table.organizationId, table.quoteId),
    foreignKey({
      columns: [table.organizationId, table.quoteId],
      foreignColumns: [salesQuotesTable.organizationId, salesQuotesTable.id],
      name: "quote_line_items_org_quote_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.slabId],
      foreignColumns: [slabsTable.organizationId, slabsTable.id],
      name: "quote_line_items_org_slab_fk",
    }),
  ],
);

export type SalesQuoteRow = typeof salesQuotesTable.$inferSelect;
export type QuoteLineItemRow = typeof quoteLineItemsTable.$inferSelect;
