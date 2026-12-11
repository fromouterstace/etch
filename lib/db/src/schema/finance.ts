import { doublePrecision, integer, serial, timestamp } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { slabsTable } from "./inventory";
import { supplierInvoiceItemsTable } from "./procurement";
import { financeSchema } from "./schemas";

export const slabCostLedgerTable = financeSchema.table("slab_cost_ledger", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .default(1)
    .references(() => organizationsTable.id),
  slabId: integer("slab_id")
    .notNull()
    .unique()
    .references(() => slabsTable.id, { onDelete: "cascade" }),
  supplierInvoiceItemId: integer("supplier_invoice_item_id").references(() => supplierInvoiceItemsTable.id),
  unitCostPerSqft: doublePrecision("unit_cost_per_sqft"),
  costBasis: doublePrecision("cost_basis"),
  setRetailPrice: doublePrecision("set_retail_price"),
  realizedRevenue: doublePrecision("realized_revenue"),
  netRevenue: doublePrecision("net_revenue"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type SlabCostLedgerRow = typeof slabCostLedgerTable.$inferSelect;
export type NewSlabCostLedgerRow = typeof slabCostLedgerTable.$inferInsert;
