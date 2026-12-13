import { sql } from "drizzle-orm";
import {
  check,
  serial,
  integer,
  text,
  doublePrecision,
  timestamp,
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
    movementStage: integer("movement_stage").notNull().default(-2),
    activeQuoteId: integer("active_quote_id").references(() => salesQuotesTable.id),
    status: integer("status").notNull().default(1),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("slabs_org_qbr_uidx").on(table.organizationId, table.qbrSlabId),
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

export type ContainerRow = typeof containersTable.$inferSelect;
export type BundleRow = typeof bundlesTable.$inferSelect;
export type SlabRow = typeof slabsTable.$inferSelect;
