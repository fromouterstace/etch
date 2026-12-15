import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  numeric,
  serial,
  integer,
  text,
  doublePrecision,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { birthstonesTable, supplierInvoicesTable } from "./birthstones";
import { organizationsTable } from "./organizations";
import { materialOrdersTable, ordersTable, physicalContainersTable } from "./procurement";
import { salesQuotesTable } from "./quotes";
import { inventorySchema, procurementSchema } from "./schemas";

export const containersTable = procurementSchema.table(
  "containers",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    orderId: integer("order_id").references(() => ordersTable.id),
    containerNumber: text("container_number").notNull(),
    vendorInvoiceNumber: text("vendor_invoice_number").notNull(),
    supplierInvoiceId: integer("supplier_invoice_id").references(() => supplierInvoicesTable.id),
    birthstoneId: integer("birthstone_id")
      .notNull()
      .references(() => birthstonesTable.id),
    qbrContainerId: text("qbr_container_id").notNull(),
    whId: integer("wh_id").notNull().default(0),
    denCode: text("den_code").notNull().default("0.0.0"),
    movementStage: integer("movement_stage").notNull().default(-2),
    etaDate: text("eta_date"),
    status: integer("status").notNull().default(1),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("containers_org_number_uidx").on(table.organizationId, table.containerNumber),
    unique("containers_org_id_uq").on(table.organizationId, table.id),
  ],
);

export const bundlesTable = inventorySchema.table(
  "bundles",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    orderId: integer("order_id").references(() => ordersTable.id),
    containerId: integer("container_id")
      .notNull()
      .references(() => containersTable.id),
    materialOrderRowId: integer("material_order_row_id").references(() => materialOrdersTable.id),
    physicalContainerRowId: integer("physical_container_row_id").references(() => physicalContainersTable.id),
    bundleSeq: integer("bundle_seq").notNull(),
    qbrBundleId: text("qbr_bundle_id").notNull(),
    qbrLeftRef: text("qbr_left_ref").notNull(),
    supplierBundleCode: text("supplier_bundle_code"),
    supplierBlockCode: text("supplier_block_code"),
    externalImageUrl: text("external_image_url"),
    whId: integer("wh_id").notNull().default(0),
    whLocationId: integer("wh_location_id"),
    whSlot: integer("wh_slot"),
    denCode: text("den_code").notNull().default("0.0.0"),
    movementStage: integer("movement_stage").notNull().default(-2),
    status: integer("status").notNull().default(1),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("bundles_org_qbr_uidx").on(table.organizationId, table.qbrBundleId),
    unique("bundles_org_id_uq").on(table.organizationId, table.id),
    index("bundles_org_container_idx").on(table.organizationId, table.containerId),
    foreignKey({
      columns: [table.organizationId, table.containerId],
      foreignColumns: [containersTable.organizationId, containersTable.id],
      name: "bundles_org_container_fk",
    }),
    foreignKey({
      columns: [table.organizationId, table.materialOrderRowId],
      foreignColumns: [materialOrdersTable.organizationId, materialOrdersTable.id],
      name: "bundles_org_material_order_fk",
    }),
    foreignKey({
      columns: [table.organizationId, table.physicalContainerRowId],
      foreignColumns: [physicalContainersTable.organizationId, physicalContainersTable.id],
      name: "bundles_org_physical_container_fk",
    }),
    check(
      "bundles_wh_den_parity_chk",
      sql`CASE
        WHEN split_part(${table.denCode}, '.', 1) ~ '^[0-9]+$'
        THEN ${table.whId} = split_part(${table.denCode}, '.', 1)::integer
        ELSE false
      END`,
    ),
    check("bundles_status_chk", sql`${table.status} IN (-1, 1)`),
  ],
);

export const slabsTable = inventorySchema.table(
  "slabs",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    packingListItemId: integer("packing_list_item_id"),
    bundleId: integer("bundle_id")
      .notNull()
      .references(() => bundlesTable.id),
    containerId: integer("container_id")
      .notNull()
      .references(() => containersTable.id),
    materialOrderRowId: integer("material_order_row_id").references(() => materialOrdersTable.id),
    physicalContainerRowId: integer("physical_container_row_id").references(() => physicalContainersTable.id),
    birthstoneId: integer("birthstone_id")
      .notNull()
      .references(() => birthstonesTable.id),
    slabSeq: integer("slab_seq").notNull(),
    qbrSlabId: text("qbr_slab_id").notNull(),
    qbrRightRef: text("qbr_right_ref").notNull(),
    lengthIn: doublePrecision("length_in")
      .notNull()
      .generatedAlwaysAs(sql`COALESCE(slab_width, 120)`),
    widthIn: doublePrecision("width_in")
      .notNull()
      .generatedAlwaysAs(sql`COALESCE(slab_height, 74)`),
    sqFt: doublePrecision("sq_ft")
      .notNull()
      .generatedAlwaysAs(sql`COALESCE(slab_sqft, 61.67)`),
    slabNo: text("slab_no"),
    slabWidth: doublePrecision("slab_width").notNull(),
    slabHeight: doublePrecision("slab_height").notNull(),
    slabCm: doublePrecision("slab_cm"),
    slabSqft: doublePrecision("slab_sqft").notNull(),
    slabSqm: doublePrecision("slab_sqm"),
    slabQuantity: integer("slab_quantity"),
    slabNetKg: doublePrecision("slab_net_kg"),
    slabGrossKg: doublePrecision("slab_gross_kg"),
    slabCostBasis: doublePrecision("slab_cost_basis"),
    slabSetRetailPrice: doublePrecision("slab_set_retail_price"),
    salesQuotePrice: doublePrecision("sales_quote_price").generatedAlwaysAs(
      sql`slab_set_retail_price`,
    ),
    whId: integer("wh_id").notNull().default(0),
    whLocationId: integer("wh_location_id"),
    whSlot: integer("wh_slot"),
    denCode: text("den_code").notNull().default("0.0.0"),
    originalDenCode: text("original_den_code"),
    externalImageUrl: text("external_image_url"),
    movementStage: integer("movement_stage").notNull().default(-2),
    activeQuoteId: integer("active_quote_id").references(() => salesQuotesTable.id),
    status: integer("status").notNull().default(1),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("slabs_org_qbr_uidx").on(table.organizationId, table.qbrSlabId),
    unique("slabs_org_id_uq").on(table.organizationId, table.id),
    index("slabs_org_bundle_idx").on(table.organizationId, table.bundleId),
    index("slabs_org_den_code_idx").on(table.organizationId, table.denCode),
    index("slabs_org_active_quote_idx")
      .on(table.organizationId, table.activeQuoteId)
      .where(sql`${table.activeQuoteId} IS NOT NULL`),
    index("slabs_org_status_wh_stage_idx").on(
      table.organizationId,
      table.status,
      table.whId,
      table.movementStage,
    ),
    index("slabs_org_container_idx").on(table.organizationId, table.containerId),
    index("slabs_org_material_order_idx").on(table.organizationId, table.materialOrderRowId),
    foreignKey({
      columns: [table.organizationId, table.bundleId],
      foreignColumns: [bundlesTable.organizationId, bundlesTable.id],
      name: "slabs_org_bundle_fk",
    }),
    foreignKey({
      columns: [table.organizationId, table.containerId],
      foreignColumns: [containersTable.organizationId, containersTable.id],
      name: "slabs_org_container_fk",
    }),
    foreignKey({
      columns: [table.organizationId, table.activeQuoteId],
      foreignColumns: [salesQuotesTable.organizationId, salesQuotesTable.id],
      name: "slabs_org_active_quote_fk",
    }),
    check(
      "slabs_wh_den_parity_chk",
      sql`CASE
        WHEN split_part(${table.denCode}, '.', 1) ~ '^[0-9]+$'
        THEN ${table.whId} = split_part(${table.denCode}, '.', 1)::integer
        ELSE false
      END`,
    ),
    check("slabs_status_chk", sql`${table.status} IN (-1, 1)`),
  ],
);

export const remnantsTable = inventorySchema.table(
  "remnants",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    parentSlabId: integer("parent_slab_id")
      .notNull()
      .references(() => slabsTable.id),
    remnantCode: text("remnant_code").notNull(),
    originalSlabSqft: numeric("original_slab_sqft", { precision: 10, scale: 4 }).notNull(),
    consumedSqft: numeric("consumed_sqft", { precision: 10, scale: 4 }).notNull(),
    remnantSqft: numeric("remnant_sqft", { precision: 10, scale: 4 }).notNull(),
    allocatedCostCents: bigint("allocated_cost_cents", { mode: "number" }).notNull(),
    consumedCostCents: bigint("consumed_cost_cents", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("USD"),
    denCode: text("den_code").notNull(),
    status: integer("status").notNull().default(1),
    notes: text("notes"),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("remnants_org_id_uq").on(table.organizationId, table.id),
    uniqueIndex("remnants_org_code_uidx").on(table.organizationId, table.remnantCode),
    index("remnants_org_parent_slab_idx").on(table.organizationId, table.parentSlabId),
    foreignKey({
      columns: [table.organizationId, table.parentSlabId],
      foreignColumns: [slabsTable.organizationId, slabsTable.id],
      name: "remnants_org_parent_slab_fk",
    }),
    check("remnants_sqft_positive_chk", sql`${table.originalSlabSqft} > 0 AND ${table.remnantSqft} > 0 AND ${table.consumedSqft} >= 0`),
    check("remnants_cost_nonnegative_chk", sql`${table.allocatedCostCents} >= 0 AND ${table.consumedCostCents} >= 0`),
    check("remnants_status_chk", sql`${table.status} IN (-1, 1)`),
  ],
);

export type ContainerRow = typeof containersTable.$inferSelect;
export type BundleRow = typeof bundlesTable.$inferSelect;
export type SlabRow = typeof slabsTable.$inferSelect;
export type RemnantRow = typeof remnantsTable.$inferSelect;
export type NewRemnantRow = typeof remnantsTable.$inferInsert;
