import { serial, integer, text, doublePrecision, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { birthstonesTable, supplierInvoicesTable } from "./birthstones";
import { organizationsTable } from "./organizations";
import { ordersTable } from "./procurement";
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

export const materialOrdersTable = containersTable;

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
    birthstoneId: integer("birthstone_id")
      .notNull()
      .references(() => birthstonesTable.id),
    slabSeq: integer("slab_seq").notNull(),
    qbrSlabId: text("qbr_slab_id").notNull(),
    qbrRightRef: text("qbr_right_ref").notNull(),
    lengthIn: doublePrecision("length_in").notNull().default(120),
    widthIn: doublePrecision("width_in").notNull().default(74),
    sqFt: doublePrecision("sq_ft").notNull().default(61.67),
    slabNo: text("slab_no"),
    slabWidth: doublePrecision("slab_width"),
    slabHeight: doublePrecision("slab_height"),
    slabCm: doublePrecision("slab_cm"),
    slabSqft: doublePrecision("slab_sqft"),
    slabSqm: doublePrecision("slab_sqm"),
    slabQuantity: integer("slab_quantity"),
    bundleCode: text("bundle_code"),
    slabNetKg: doublePrecision("slab_net_kg"),
    slabGrossKg: doublePrecision("slab_gross_kg"),
    blockCode: text("block_code"),
    slabCostBasis: doublePrecision("slab_cost_basis"),
    slabSetRetailPrice: doublePrecision("slab_set_retail_price"),
    salesQuotePrice: doublePrecision("sales_quote_price"),
    whId: integer("wh_id").notNull().default(0),
    whLocationId: integer("wh_location_id"),
    whSlot: integer("wh_slot"),
    denCode: text("den_code").notNull().default("0.0.0"),
    originalDenCode: text("original_den_code"),
    movementStage: integer("movement_stage").notNull().default(-2),
    activeQuoteId: integer("active_quote_id"),
    status: integer("status").notNull().default(1),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("slabs_org_qbr_uidx").on(table.organizationId, table.qbrSlabId),
  ],
);

export type ContainerRow = typeof containersTable.$inferSelect;
export type BundleRow = typeof bundlesTable.$inferSelect;
export type SlabRow = typeof slabsTable.$inferSelect;
