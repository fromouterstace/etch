import { doublePrecision, foreignKey, index, integer, serial, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { slabsTable } from "./inventory";
import { supplierInvoiceItemsTable } from "./procurement";
import { financeSchema } from "./schemas";

export const slabCostLedgerTable = financeSchema.table(
  "slab_cost_ledger",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    slabId: integer("slab_id")
      .notNull()
      .references(() => slabsTable.id, { onDelete: "cascade" }),
    supplierInvoiceItemId: integer("supplier_invoice_item_id").references(() => supplierInvoiceItemsTable.id),
    unitCostPerSqft: doublePrecision("unit_cost_per_sqft"),
    costBasis: doublePrecision("cost_basis"),
    setRetailPrice: doublePrecision("set_retail_price"),
    realizedRevenue: doublePrecision("realized_revenue"),
    netRevenue: doublePrecision("net_revenue"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("slab_cost_ledger_slab_id_key").on(table.slabId),
    index("slab_cost_ledger_org_slab_idx").on(table.organizationId, table.slabId),
    foreignKey({
      columns: [table.organizationId, table.slabId],
      foreignColumns: [slabsTable.organizationId, slabsTable.id],
      name: "slab_cost_ledger_org_slab_fk",
    }).onDelete("cascade"),
  ],
);

export type SlabCostLedgerRow = typeof slabCostLedgerTable.$inferSelect;
export type NewSlabCostLedgerRow = typeof slabCostLedgerTable.$inferInsert;
