import { sql } from "drizzle-orm";
import {
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { supplierInvoicesTable } from "./birthstones";
import { bundlesTable, slabsTable } from "./inventory";
import { organizationsTable } from "./organizations";
import { supplierInvoiceItemsTable } from "./procurement";
import { procurementSchema } from "./schemas";
import { stoneClassesTable, stoneFinishesTable, stoneSpeciesTable } from "./tcf-catalog";

export type SupplierPackingListLine = {
  materialOrderCode: string;
  materialDescription: string;
  bundleCount: number;
  slabCount: number;
  supplierBundleCodes: string[];
};

export const supplierPackingListsTable = procurementSchema.table(
  "supplier_packing_lists",
  {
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
    listType: text("list_type").notNull().default("FINAL"),
    invoiceNumber: text("invoice_number"),
    documentDate: date("document_date"),
    purchaseOrder: text("purchase_order"),
    containerNumber: text("container_number"),
    vesselName: text("vessel_name"),
    voyageNumber: text("voyage_number"),
    etd: date("etd"),
    eta: date("eta"),
    exporterName: text("exporter_name"),
    importerName: text("importer_name"),
    importerAddress: text("importer_address"),
    importerCity: text("importer_city"),
    importerState: text("importer_state"),
    importerPostalCode: text("importer_postal_code"),
    importerCountry: text("importer_country"),
    portOfDischarge: text("port_of_discharge"),
    formCode: text("form_code"),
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
  },
  (table) => [
    unique("supplier_packing_lists_org_id_uq").on(table.organizationId, table.id),
    check("supplier_packing_lists_list_type_chk", sql`${table.listType} IN ('PRE', 'FINAL')`),
  ],
);

export type SupplierPackingListRow = typeof supplierPackingListsTable.$inferSelect;

export const supplierPackingListBundlesTable = procurementSchema.table(
  "supplier_packing_list_bundles",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    supplierPackingListId: integer("supplier_packing_list_id")
      .notNull()
      .references(() => supplierPackingListsTable.id, { onDelete: "cascade" }),
    supplierInvoiceItemId: integer("supplier_invoice_item_id").references(() => supplierInvoiceItemsTable.id),
    bundleId: integer("bundle_id").references(() => bundlesTable.id),
    bundleNumber: text("bundle_number").notNull(),
    blockNumber: text("block_number"),
    stoneSpeciesId: integer("stone_species_id").references(() => stoneSpeciesTable.id),
    stoneClassId: integer("stone_class_id").references(() => stoneClassesTable.id),
    finishId: integer("finish_id").references(() => stoneFinishesTable.id),
    grade: text("grade"),
    thicknessCm: numeric("thickness_cm", { precision: 4, scale: 1 }),
    rawDescription: text("raw_description"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("supplier_packing_list_bundles_org_pl_bundle_uq").on(
      table.organizationId,
      table.supplierPackingListId,
      table.bundleNumber,
    ),
    unique("supplier_packing_list_bundles_org_id_uq").on(table.organizationId, table.id),
    index("supplier_packing_list_bundles_org_pl_idx").on(table.organizationId, table.supplierPackingListId),
    foreignKey({
      columns: [table.organizationId, table.supplierPackingListId],
      foreignColumns: [supplierPackingListsTable.organizationId, supplierPackingListsTable.id],
      name: "supplier_packing_list_bundles_org_pl_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.bundleId],
      foreignColumns: [bundlesTable.organizationId, bundlesTable.id],
      name: "supplier_packing_list_bundles_org_bundle_fk",
    }),
  ],
);

export type SupplierPackingListBundleRow = typeof supplierPackingListBundlesTable.$inferSelect;
export type NewSupplierPackingListBundleRow = typeof supplierPackingListBundlesTable.$inferInsert;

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
    packingListBundleId: integer("packing_list_bundle_id").references(() => supplierPackingListBundlesTable.id),
    rowNumber: integer("row_number").notNull(),
    supplierSlabNumber: text("supplier_slab_number"),
    materialOrderCode: text("material_order_code").notNull(),
    supplierBundleCode: text("supplier_bundle_code").notNull(),
    supplierBlockCode: text("supplier_block_code"),
    productDescription: text("product_description").notNull(),
    lengthM: numeric("length_m", { precision: 6, scale: 2 }),
    heightM: numeric("height_m", { precision: 6, scale: 2 }),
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
    unique("supplier_packing_list_items_org_id_uq").on(table.organizationId, table.id),
    index("supplier_packing_list_items_bundle_idx").on(table.bundleId),
  ],
);

export type SupplierPackingListItemRow = typeof supplierPackingListItemsTable.$inferSelect;
