import {
  boolean,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { organizationsTable } from "./organizations";
import { clientsTable, shipToContactsTable } from "./clients";
import { salesSchema } from "./schemas";
import { salesQuotesTable, quoteLineItemsTable } from "./quotes";
import { slabsTable } from "./inventory";

export const salesInvoicesTable = salesSchema.table(
  "sales_invoices",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    sourceQuoteId: integer("source_quote_id")
      .notNull()
      .references(() => salesQuotesTable.id, { onDelete: "restrict" }),
    clientId: integer("client_id").references(() => clientsTable.id),
    invoiceCode: text("invoice_code").notNull(),
    quoteCode: text("quote_code").notNull(),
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
    status: text("status").notNull().default("issued"),
    currency: text("currency").notNull().default("USD"),
    subtotal: doublePrecision("subtotal").notNull().default(0),
    discountTotal: doublePrecision("discount_total").notNull().default(0),
    salesTaxRatePercent: doublePrecision("sales_tax_rate_percent").notNull().default(0),
    salesTaxAmount: doublePrecision("sales_tax_amount").notNull().default(0),
    processingFeeRatePercent: doublePrecision("processing_fee_rate_percent").notNull().default(0),
    processingFeeAmount: doublePrecision("processing_fee_amount").notNull().default(0),
    refundWindowHours: integer("refund_window_hours"),
    refundWindowConfigured: boolean("refund_window_configured").notNull().default(false),
    cashTotal: doublePrecision("cash_total").notNull().default(0),
    depositPercent: doublePrecision("deposit_percent").notNull().default(50),
    depositAmount: doublePrecision("deposit_amount").notNull().default(0),
    totalAmount: doublePrecision("total_amount").notNull().default(0),
    pricingSnapshotVersion: integer("pricing_snapshot_version").notNull().default(1),
    paymentUrl: text("payment_url"),
    paymentProviderName: text("payment_provider_name"),
    issuedAt: timestamp("issued_at").defaultNow().notNull(),
    paidAt: timestamp("paid_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    check(
      "sales_invoices_status_chk",
      sql`${table.status} IN ('issued', 'partially_paid', 'paid', 'refunded', 'voided', 'cancelled', 'closed')`,
    ),
    uniqueIndex("sales_invoices_org_code_uidx").on(table.organizationId, table.invoiceCode),
    uniqueIndex("sales_invoices_org_source_quote_uidx").on(table.organizationId, table.sourceQuoteId),
    unique("sales_invoices_org_id_uq").on(table.organizationId, table.id),
    foreignKey({
      columns: [table.organizationId, table.sourceQuoteId],
      foreignColumns: [salesQuotesTable.organizationId, salesQuotesTable.id],
      name: "sales_invoices_org_source_quote_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.organizationId, table.clientId],
      foreignColumns: [clientsTable.organizationId, clientsTable.id],
      name: "sales_invoices_org_client_fk",
    }),
    foreignKey({
      columns: [table.organizationId, table.shipToContactId],
      foreignColumns: [shipToContactsTable.organizationId, shipToContactsTable.id],
      name: "sales_invoices_org_ship_to_fk",
    }),
  ],
);

export const salesInvoiceItemsTable = salesSchema.table(
  "sales_invoice_items",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    invoiceId: integer("invoice_id")
      .notNull()
      .references(() => salesInvoicesTable.id, { onDelete: "cascade" }),
    sourceQuoteLineItemId: integer("source_quote_line_item_id").references(
      () => quoteLineItemsTable.id,
      { onDelete: "set null" },
    ),
    lineNumber: integer("line_number").notNull(),
    lineType: text("line_type").notNull(),
    slabId: integer("slab_id").references(() => slabsTable.id),
    slabQbrId: text("slab_qbr_id"),
    slabSqFt: doublePrecision("slab_sq_ft"),
    description: text("description").notNull(),
    amount: doublePrecision("amount").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("sales_invoice_items_org_invoice_line_uidx").on(
      table.organizationId,
      table.invoiceId,
      table.lineNumber,
    ),
    index("sales_invoice_items_org_invoice_idx").on(table.organizationId, table.invoiceId),
    foreignKey({
      columns: [table.organizationId, table.invoiceId],
      foreignColumns: [salesInvoicesTable.organizationId, salesInvoicesTable.id],
      name: "sales_invoice_items_org_invoice_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.slabId],
      foreignColumns: [slabsTable.organizationId, slabsTable.id],
      name: "sales_invoice_items_org_slab_fk",
    }),
  ],
);

export type SalesInvoiceRow = typeof salesInvoicesTable.$inferSelect;
export type NewSalesInvoiceRow = typeof salesInvoicesTable.$inferInsert;
export type SalesInvoiceItemRow = typeof salesInvoiceItemsTable.$inferSelect;
