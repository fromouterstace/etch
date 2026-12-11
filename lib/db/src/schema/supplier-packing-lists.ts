import { serial, integer, text, doublePrecision, timestamp, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";
import { supplierInvoicesTable } from "./birthstones";
import { bundlesTable, slabsTable } from "./inventory";
import { organizationsTable } from "./organizations";
import { procurementSchema } from "./schemas";

export type SupplierPackingListLine = {
  materialOrderCode: string;
  materialDescription: string;
  bundleCount: number;
  slabCount: number;
  supplierBundleCodes: string[];
};

export const supplierPackingListsTable = procurementSchema.table("supplier_packing_lists", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .default(1)
    .references(() => organizationsTable.id),
  supplierInvoiceId: integer("supplier_invoice_id")
    .notNull()
    .unique()
    .references(() => supplierInvoicesTable.id),
  packingListNumber: text("packing_list_number"),
  documentObjectPath: text("document_object_path").notNull(),
  documentFileName: text("document_file_name").notNull(),
  documentMimeType: text("document_mime_type").notNull(),
  documentSize: integer("document_size").notNull(),
  totalBundleCount: integer("total_bundle_count").notNull(),
  totalSlabCount: integer("total_slab_count").notNull(),
  summary: text("summary").notNull(),
  lineItems: jsonb("line_items").$type<SupplierPackingListLine[]>().notNull(),
  ingestedBy: text("ingested_by").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type SupplierPackingListRow = typeof supplierPackingListsTable.$inferSelect;

export const supplierPackingListItemsTable = procurementSchema.table(
  "supplier_packing_list_items",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    supplierPackingListId: integer("supplier_packing_list_id")
      .notNull()
      .references(() => supplierPackingListsTable.id),
    rowNumber: integer("row_number").notNull(),
    supplierSlabNumber: text("supplier_slab_number"),
    materialOrderCode: text("material_order_code").notNull(),
    supplierBundleCode: text("supplier_bundle_code").notNull(),
    supplierBlockCode: text("supplier_block_code"),
    productDescription: text("product_description").notNull(),
    slabWidth: doublePrecision("slab_width"),
    slabHeight: doublePrecision("slab_height"),
    slabCm: doublePrecision("slab_cm"),
    slabSqft: doublePrecision("slab_sqft"),
    slabSqm: doublePrecision("slab_sqm"),
    slabQuantity: integer("slab_quantity"),
    slabNetKg: doublePrecision("slab_net_kg"),
    slabGrossKg: doublePrecision("slab_gross_kg"),
    bundleId: integer("bundle_id").notNull().references(() => bundlesTable.id),
    bundleQbrId: text("bundle_qbr_id").notNull(),
    slabId: integer("slab_id").notNull().references(() => slabsTable.id),
    slabQbrId: text("slab_qbr_id").notNull(),
    performedBy: text("performed_by").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("supplier_packing_list_items_row_unique").on(table.supplierPackingListId, table.rowNumber),
    uniqueIndex("supplier_packing_list_items_slab_unique").on(table.slabId),
    index("supplier_packing_list_items_bundle_idx").on(table.bundleId),
  ],
);

export type SupplierPackingListItemRow = typeof supplierPackingListItemsTable.$inferSelect;
