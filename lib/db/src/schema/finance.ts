import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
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
import { stoneClassesTable, stoneFinishesTable, stoneSpeciesTable } from "./tcf-catalog";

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

export const VARIANCE_STATUSES = ["open", "explained", "approved"] as const;
export type VarianceStatus = (typeof VARIANCE_STATUSES)[number];

export const COST_SPLIT_TYPES = [
  "supplier_invoice",
  "duty",
  "customs",
  "brokerage",
  "ocean_freight",
  "drayage",
  "trucking",
  "delivery",
] as const;
export type CostSplitType = (typeof COST_SPLIT_TYPES)[number];

export const COST_SPLIT_METHODS = ["sqft", "weight"] as const;
export type CostSplitMethod = (typeof COST_SPLIT_METHODS)[number];

export const THREE_WAY_MATCH_STATUSES = [
  "matched",
  "quantity_mismatch",
  "price_mismatch",
  "missing_receipt",
  "missing_invoice",
] as const;
export type ThreeWayMatchStatus = (typeof THREE_WAY_MATCH_STATUSES)[number];

export const PAYABLE_STATUSES = ["pending", "ready_to_pay", "paid"] as const;
export type PayableStatus = (typeof PAYABLE_STATUSES)[number];

export const ACCOUNTING_SYNC_ENTITY_TYPES = [
  "customer_invoice",
  "customer_payment",
  "supplier_bill",
  "cogs_journal",
  "processing_fee",
] as const;
export type AccountingSyncEntityType = (typeof ACCOUNTING_SYNC_ENTITY_TYPES)[number];

export const ACCOUNTING_SYNC_STATUSES = ["pending", "synced", "error"] as const;
export type AccountingSyncStatus = (typeof ACCOUNTING_SYNC_STATUSES)[number];

export const pricingVariancesTable = financeSchema.table(
  "pricing_variances",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    slabId: integer("slab_id").references(() => slabsTable.id),
    salesInvoiceId: integer("sales_invoice_id").references(() => salesInvoicesTable.id),
    supplierInvoiceId: integer("supplier_invoice_id").references(() => supplierInvoicesTable.id),
    supplierInvoiceItemId: integer("supplier_invoice_item_id").references(() => supplierInvoiceItemsTable.id),
    varianceType: text("variance_type").$type<PricingVarianceType>().notNull(),
    baselineSource: text("baseline_source").$type<VarianceBaselineSource>().notNull(),
    expectedCents: bigint("expected_cents", { mode: "number" }).notNull(),
    actualCents: bigint("actual_cents", { mode: "number" }).notNull(),
    varianceCents: bigint("variance_cents", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("USD"),
    status: text("status").$type<VarianceStatus>().notNull().default("open"),
    resolutionNote: text("resolution_note"),
    resolvedBy: text("resolved_by"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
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
    check("pricing_variances_status_chk", sql`${table.status} IN ('open', 'explained', 'approved')`),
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

export const stoneClassDensityOverridesTable = financeSchema.table(
  "stone_class_density_overrides",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    stoneClassId: text("stone_class_id")
      .notNull()
      .references(() => stoneClassesTable.stoneClassId),
    densityKgPerM3: numeric("density_kg_per_m3", { precision: 8, scale: 2 }).notNull(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("stone_class_density_overrides_org_class_uidx").on(table.organizationId, table.stoneClassId),
    index("stone_class_density_overrides_org_idx").on(table.organizationId),
    check("stone_class_density_overrides_pos_chk", sql`${table.densityKgPerM3} > 0`),
  ],
);

export const costAllocationSettingsTable = financeSchema.table(
  "cost_allocation_settings",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    costType: text("cost_type").$type<CostSplitType>().notNull(),
    splitBy: text("split_by").$type<CostSplitMethod>().notNull(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cost_allocation_settings_org_type_uidx").on(table.organizationId, table.costType),
    index("cost_allocation_settings_org_idx").on(table.organizationId),
    check(
      "cost_allocation_settings_type_chk",
      sql`${table.costType} IN ('supplier_invoice', 'duty', 'customs', 'brokerage', 'ocean_freight', 'drayage', 'trucking', 'delivery')`,
    ),
    check("cost_allocation_settings_method_chk", sql`${table.splitBy} IN ('sqft', 'weight')`),
  ],
);

export const supplierInvoiceMatchesTable = financeSchema.table(
  "supplier_invoice_matches",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    supplierInvoiceId: integer("supplier_invoice_id")
      .notNull()
      .references(() => supplierInvoicesTable.id),
    matchStatus: text("match_status").$type<ThreeWayMatchStatus>().notNull().default("missing_receipt"),
    payableStatus: text("payable_status").$type<PayableStatus>().notNull().default("pending"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    paidAmountCents: bigint("paid_amount_cents", { mode: "number" }),
    overrideApprovedBy: text("override_approved_by"),
    overrideReason: text("override_reason"),
    overrideApprovedAt: timestamp("override_approved_at", { withTimezone: true }),
    poExpectedCents: bigint("po_expected_cents", { mode: "number" }).notNull().default(0),
    invoicedCents: bigint("invoiced_cents", { mode: "number" }).notNull().default(0),
    expectedSlabs: integer("expected_slabs").notNull().default(0),
    receivedSlabs: integer("received_slabs").notNull().default(0),
    expectedSqft: numeric("expected_sqft", { precision: 12, scale: 4 }).notNull().default("0"),
    receivedSqft: numeric("received_sqft", { precision: 12, scale: 4 }).notNull().default("0"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("supplier_invoice_matches_org_inv_uidx").on(table.organizationId, table.supplierInvoiceId),
    index("supplier_invoice_matches_org_status_idx").on(table.organizationId, table.payableStatus, table.matchStatus),
    check(
      "supplier_invoice_matches_match_chk",
      sql`${table.matchStatus} IN ('matched', 'quantity_mismatch', 'price_mismatch', 'missing_receipt', 'missing_invoice')`,
    ),
    check(
      "supplier_invoice_matches_payable_chk",
      sql`${table.payableStatus} IN ('pending', 'ready_to_pay', 'paid')`,
    ),
  ],
);

export const quickbooksConnectionsTable = financeSchema.table(
  "quickbooks_connections",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    realmId: text("realm_id").notNull(),
    environment: text("environment").$type<"sandbox" | "production">().notNull().default("sandbox"),
    encryptedTokens: text("encrypted_tokens").notNull(),
    connectedBy: text("connected_by").notNull(),
    connectedAt: timestamp("connected_at", { withTimezone: true }).defaultNow().notNull(),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastError: text("last_error"),
    isActive: boolean("is_active").notNull().default(true),
  },
  (table) => [
    uniqueIndex("quickbooks_connections_org_uidx").on(table.organizationId),
    check("quickbooks_connections_env_chk", sql`${table.environment} IN ('sandbox', 'production')`),
  ],
);

export const accountingSyncEventsTable = financeSchema.table(
  "accounting_sync_events",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    entityType: text("entity_type").$type<AccountingSyncEntityType>().notNull(),
    entityId: integer("entity_id").notNull(),
    entityRef: text("entity_ref").notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull().default(0),
    status: text("status").$type<AccountingSyncStatus>().notNull().default("pending"),
    externalId: text("external_id"),
    errorMessage: text("error_message"),
    attempts: integer("attempts").notNull().default(0),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("accounting_sync_events_org_status_idx").on(table.organizationId, table.status, table.createdAt),
    check(
      "accounting_sync_events_type_chk",
      sql`${table.entityType} IN ('customer_invoice', 'customer_payment', 'supplier_bill', 'cogs_journal', 'processing_fee')`,
    ),
    check("accounting_sync_events_status_chk", sql`${table.status} IN ('pending', 'synced', 'error')`),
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
export type StoneClassDensityOverrideRow = typeof stoneClassDensityOverridesTable.$inferSelect;
export type CostAllocationSettingRow = typeof costAllocationSettingsTable.$inferSelect;
export type SupplierInvoiceMatchRow = typeof supplierInvoiceMatchesTable.$inferSelect;
export type QuickbooksConnectionRow = typeof quickbooksConnectionsTable.$inferSelect;
export type AccountingSyncEventRow = typeof accountingSyncEventsTable.$inferSelect;
