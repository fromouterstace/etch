import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  numeric,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { supplierInvoicesTable } from "./birthstones";
import { organizationsTable } from "./organizations";
import { bundlesTable, remnantsTable, slabsTable } from "./inventory";
import { supplierInvoiceItemsTable } from "./procurement";
import { salesInvoicesTable } from "./sales-invoices";
import { financeSchema } from "./schemas";
import { supplierPackingListItemsTable } from "./supplier-packing-lists";
import { stoneFinishesTable, stoneSpeciesTable } from "./tcf-catalog";

export const LANDED_COST_TYPES = ["freight", "duties", "handling", "customs", "other"] as const;
export type LandedCostType = (typeof LANDED_COST_TYPES)[number];

export const COST_LAYER_TYPES = [
  "purchase",
  "freight",
  "duties",
  "handling",
  "customs",
  "other",
  "remnant_split",
  "correction",
] as const;
export type CostLayerType = (typeof COST_LAYER_TYPES)[number];

export const COGS_ENTRY_TYPES = ["sale", "job_consumption", "adjustment", "reversal"] as const;
export type CogsEntryType = (typeof COGS_ENTRY_TYPES)[number];

export const PRICING_VARIANCE_TYPES = ["purchase_price", "freight", "yield_waste", "pricing"] as const;
export type PricingVarianceType = (typeof PRICING_VARIANCE_TYPES)[number];

export const VARIANCE_BASELINE_SOURCES = [
  "standard_cost",
  "po_price",
  "quote_price",
  "expected_yield",
] as const;
export type VarianceBaselineSource = (typeof VARIANCE_BASELINE_SOURCES)[number];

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

export const landedCostAllocationsTable = financeSchema.table(
  "landed_cost_allocations",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    supplierInvoiceId: integer("supplier_invoice_id").references(() => supplierInvoicesTable.id),
    bundleId: integer("bundle_id").references(() => bundlesTable.id),
    costType: text("cost_type").$type<LandedCostType>().notNull(),
    totalAmountCents: bigint("total_amount_cents", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("USD"),
    allocationMethod: text("allocation_method").notNull().default("by_sqft"),
    totalSqftBasis: numeric("total_sqft_basis", { precision: 12, scale: 4 }).notNull(),
    reference: text("reference"),
    notes: text("notes"),
    recordedBy: text("recorded_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("landed_cost_allocations_org_id_uq").on(table.organizationId, table.id),
    index("landed_cost_allocations_org_created_idx").on(table.organizationId, table.createdAt),
    foreignKey({
      columns: [table.organizationId, table.supplierInvoiceId],
      foreignColumns: [supplierInvoicesTable.organizationId, supplierInvoicesTable.id],
      name: "landed_cost_allocations_org_supplier_inv_fk",
    }),
    foreignKey({
      columns: [table.organizationId, table.bundleId],
      foreignColumns: [bundlesTable.organizationId, bundlesTable.id],
      name: "landed_cost_allocations_org_bundle_fk",
    }),
    check("landed_cost_allocations_type_chk", sql`${table.costType} IN ('freight', 'duties', 'handling', 'customs', 'other')`),
    check("landed_cost_allocations_amount_chk", sql`${table.totalAmountCents} > 0 AND ${table.totalSqftBasis} > 0`),
  ],
);

export const costLayersTable = financeSchema.table(
  "cost_layers",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    slabId: integer("slab_id")
      .notNull()
      .references(() => slabsTable.id, { onDelete: "cascade" }),
    landedCostAllocationId: integer("landed_cost_allocation_id").references(() => landedCostAllocationsTable.id),
    layerType: text("layer_type").$type<CostLayerType>().notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("USD"),
    sqftBasis: numeric("sqft_basis", { precision: 10, scale: 4 }).notNull(),
    notes: text("notes"),
    recordedBy: text("recorded_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("cost_layers_org_slab_created_idx").on(table.organizationId, table.slabId, table.createdAt),
    foreignKey({
      columns: [table.organizationId, table.slabId],
      foreignColumns: [slabsTable.organizationId, slabsTable.id],
      name: "cost_layers_org_slab_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.landedCostAllocationId],
      foreignColumns: [landedCostAllocationsTable.organizationId, landedCostAllocationsTable.id],
      name: "cost_layers_org_landed_alloc_fk",
    }),
    check(
      "cost_layers_type_chk",
      sql`${table.layerType} IN ('purchase', 'freight', 'duties', 'handling', 'customs', 'other', 'remnant_split', 'correction')`,
    ),
    check("cost_layers_sqft_positive_chk", sql`${table.sqftBasis} > 0`),
  ],
);

export const cogsEntriesTable = financeSchema.table(
  "cogs_entries",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    slabId: integer("slab_id")
      .notNull()
      .references(() => slabsTable.id),
    salesInvoiceId: integer("sales_invoice_id").references(() => salesInvoicesTable.id),
    remnantId: integer("remnant_id").references(() => remnantsTable.id),
    entryType: text("entry_type").$type<CogsEntryType>().notNull().default("sale"),
    consumedSqft: numeric("consumed_sqft", { precision: 10, scale: 4 }).notNull(),
    costCents: bigint("cost_cents", { mode: "number" }).notNull(),
    revenueCents: bigint("revenue_cents", { mode: "number" }).notNull().default(0),
    grossMarginCents: bigint("gross_margin_cents", { mode: "number" }).notNull().default(0),
    currency: text("currency").notNull().default("USD"),
    notes: text("notes"),
    recordedBy: text("recorded_by").notNull(),
    recognizedAt: timestamp("recognized_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("cogs_entries_org_recognized_idx").on(table.organizationId, table.recognizedAt),
    foreignKey({
      columns: [table.organizationId, table.slabId],
      foreignColumns: [slabsTable.organizationId, slabsTable.id],
      name: "cogs_entries_org_slab_fk",
    }),
    foreignKey({
      columns: [table.organizationId, table.salesInvoiceId],
      foreignColumns: [salesInvoicesTable.organizationId, salesInvoicesTable.id],
      name: "cogs_entries_org_sales_inv_fk",
    }),
    foreignKey({
      columns: [table.organizationId, table.remnantId],
      foreignColumns: [remnantsTable.organizationId, remnantsTable.id],
      name: "cogs_entries_org_remnant_fk",
    }),
    check("cogs_entries_type_chk", sql`${table.entryType} IN ('sale', 'job_consumption', 'adjustment', 'reversal')`),
    check("cogs_entries_sqft_positive_chk", sql`${table.consumedSqft} > 0`),
  ],
);

export const pricingVariancesTable = financeSchema.table(
  "pricing_variances",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    slabId: integer("slab_id").references(() => slabsTable.id),
    salesInvoiceId: integer("sales_invoice_id").references(() => salesInvoicesTable.id),
    varianceType: text("variance_type").$type<PricingVarianceType>().notNull(),
    baselineSource: text("baseline_source").$type<VarianceBaselineSource>().notNull(),
    expectedCents: bigint("expected_cents", { mode: "number" }).notNull(),
    actualCents: bigint("actual_cents", { mode: "number" }).notNull(),
    varianceCents: bigint("variance_cents", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("USD"),
    notes: text("notes"),
    recordedBy: text("recorded_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("pricing_variances_org_type_created_idx").on(table.organizationId, table.varianceType, table.createdAt),
    foreignKey({
      columns: [table.organizationId, table.slabId],
      foreignColumns: [slabsTable.organizationId, slabsTable.id],
      name: "pricing_variances_org_slab_fk",
    }),
    foreignKey({
      columns: [table.organizationId, table.salesInvoiceId],
      foreignColumns: [salesInvoicesTable.organizationId, salesInvoicesTable.id],
      name: "pricing_variances_org_sales_inv_fk",
    }),
    check("pricing_variances_type_chk", sql`${table.varianceType} IN ('purchase_price', 'freight', 'yield_waste', 'pricing')`),
    check(
      "pricing_variances_baseline_chk",
      sql`${table.baselineSource} IN ('standard_cost', 'po_price', 'quote_price', 'expected_yield')`,
    ),
  ],
);

export const SLAB_COST_ALLOCATION_TYPES = [
  "purchase",
  "freight",
  "duty",
  "fees",
  "brokerage",
  "delivery",
] as const;
export type SlabCostAllocationType = (typeof SLAB_COST_ALLOCATION_TYPES)[number];

export const SLAB_COST_ALLOCATION_BASES = ["direct", "area_m2", "weight_kg", "value"] as const;
export type SlabCostAllocationBasis = (typeof SLAB_COST_ALLOCATION_BASES)[number];

export const INVENTORY_RECEIPT_CONDITIONS = ["ok", "damaged", "missing"] as const;
export type InventoryReceiptCondition = (typeof INVENTORY_RECEIPT_CONDITIONS)[number];

export const INVENTORY_ISSUE_TYPES = ["sale", "job", "scrap", "adjustment"] as const;
export type InventoryIssueType = (typeof INVENTORY_ISSUE_TYPES)[number];

export const standardCostsTable = financeSchema.table(
  "standard_costs",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    stoneSpeciesId: integer("stone_species_id")
      .notNull()
      .references(() => stoneSpeciesTable.id),
    finishId: integer("finish_id").references(() => stoneFinishesTable.id),
    thicknessCm: numeric("thickness_cm", { precision: 4, scale: 1 }),
    costPerM2: numeric("cost_per_m2", { precision: 10, scale: 4 }).notNull(),
    costPerSqft: numeric("cost_per_sqft", { precision: 10, scale: 4 }),
    currency: text("currency").notNull().default("USD"),
    effectiveFrom: date("effective_from").notNull(),
    effectiveTo: date("effective_to"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("standard_costs_org_species_idx").on(
      table.organizationId,
      table.stoneSpeciesId,
      table.finishId,
      table.effectiveFrom,
    ),
    check("standard_costs_effective_range_chk", sql`${table.effectiveTo} IS NULL OR ${table.effectiveTo} >= ${table.effectiveFrom}`),
  ],
);

export const costAllocationsTable = financeSchema.table(
  "cost_allocations",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    slabId: integer("slab_id")
      .notNull()
      .references(() => slabsTable.id, { onDelete: "cascade" }),
    packingListItemId: integer("packing_list_item_id").references(() => supplierPackingListItemsTable.id),
    costType: text("cost_type").$type<SlabCostAllocationType>().notNull(),
    sourceTable: text("source_table").notNull(),
    sourceId: integer("source_id"),
    allocationBasis: text("allocation_basis").$type<SlabCostAllocationBasis>().notNull(),
    amount: numeric("amount", { precision: 12, scale: 4 }).notNull(),
    currency: text("currency").notNull().default("USD"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("cost_allocations_org_slab_type_idx").on(table.organizationId, table.slabId, table.costType),
    foreignKey({
      columns: [table.organizationId, table.slabId],
      foreignColumns: [slabsTable.organizationId, slabsTable.id],
      name: "cost_allocations_org_slab_fk",
    }).onDelete("cascade"),
    check("cost_allocations_type_chk", sql`${table.costType} IN ('purchase', 'freight', 'duty', 'fees', 'brokerage', 'delivery')`),
    check("cost_allocations_basis_chk", sql`${table.allocationBasis} IN ('direct', 'area_m2', 'weight_kg', 'value')`),
  ],
);

export const inventoryReceiptsTable = financeSchema.table(
  "inventory_receipts",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    slabId: integer("slab_id")
      .notNull()
      .references(() => slabsTable.id, { onDelete: "cascade" }),
    packingListItemId: integer("packing_list_item_id").references(() => supplierPackingListItemsTable.id),
    receivedDate: date("received_date").notNull(),
    condition: text("condition").$type<InventoryReceiptCondition>().notNull().default("ok"),
    receivedAreaM2: numeric("received_area_m2", { precision: 10, scale: 4 }),
    location: text("location"),
    notes: text("notes"),
    recordedBy: text("recorded_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("inventory_receipts_org_slab_idx").on(table.organizationId, table.slabId, table.receivedDate),
    foreignKey({
      columns: [table.organizationId, table.slabId],
      foreignColumns: [slabsTable.organizationId, slabsTable.id],
      name: "inventory_receipts_org_slab_fk",
    }).onDelete("cascade"),
    check("inventory_receipts_condition_chk", sql`${table.condition} IN ('ok', 'damaged', 'missing')`),
  ],
);

export const inventoryIssuesTable = financeSchema.table(
  "inventory_issues",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    slabId: integer("slab_id")
      .notNull()
      .references(() => slabsTable.id),
    packingListItemId: integer("packing_list_item_id").references(() => supplierPackingListItemsTable.id),
    salesInvoiceId: integer("sales_invoice_id").references(() => salesInvoicesTable.id),
    issueDate: date("issue_date").notNull(),
    issueType: text("issue_type").$type<InventoryIssueType>().notNull(),
    salesOrderRef: text("sales_order_ref"),
    areaM2: numeric("area_m2", { precision: 10, scale: 4 }).notNull(),
    costRelieved: numeric("cost_relieved", { precision: 12, scale: 4 }).notNull(),
    notes: text("notes"),
    recordedBy: text("recorded_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("inventory_issues_org_slab_date_idx").on(table.organizationId, table.slabId, table.issueDate),
    foreignKey({
      columns: [table.organizationId, table.slabId],
      foreignColumns: [slabsTable.organizationId, slabsTable.id],
      name: "inventory_issues_org_slab_fk",
    }),
    check("inventory_issues_type_chk", sql`${table.issueType} IN ('sale', 'job', 'scrap', 'adjustment')`),
  ],
);

export type LandedCostAllocationRow = typeof landedCostAllocationsTable.$inferSelect;
export type CostLayerRow = typeof costLayersTable.$inferSelect;
export type CogsEntryRow = typeof cogsEntriesTable.$inferSelect;
export type PricingVarianceRow = typeof pricingVariancesTable.$inferSelect;
export type StandardCostRow = typeof standardCostsTable.$inferSelect;
export type CostAllocationRow = typeof costAllocationsTable.$inferSelect;
export type InventoryReceiptRow = typeof inventoryReceiptsTable.$inferSelect;
export type InventoryIssueRow = typeof inventoryIssuesTable.$inferSelect;
