import { pgTable, serial, integer, text, timestamp, jsonb } from "drizzle-orm/pg-core";
import { supplierInvoicesTable } from "./birthstones";

export type SupplierPackingListLine = {
  materialOrderCode: string;
  materialDescription: string;
  bundleCount: number;
  slabCount: number;
  supplierBundleCodes: string[];
};

export const supplierPackingListsTable = pgTable("supplier_packing_lists", {
  id: serial("id").primaryKey(),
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
