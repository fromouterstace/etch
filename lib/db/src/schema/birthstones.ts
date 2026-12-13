import { pgTable, serial, integer, text, doublePrecision, timestamp, unique, uniqueIndex } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { procurementSchema } from "./schemas";

export const suppliersTable = pgTable(
  "suppliers",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    supplierCode: text("supplier_code").notNull(),
    name: text("name").notNull(),
    country: text("country"),
    contactName: text("contact_name"),
    contactEmail: text("contact_email"),
    contactPhone: text("contact_phone"),
    notes: text("notes"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("suppliers_org_code_uidx").on(table.organizationId, table.supplierCode),
    unique("suppliers_org_code_uq").on(table.organizationId, table.supplierCode),
    unique("suppliers_org_id_uq").on(table.organizationId, table.id),
  ],
);

export type SupplierRow = typeof suppliersTable.$inferSelect;
export type NewSupplierRow = typeof suppliersTable.$inferInsert;

export const supplierInvoicesTable = procurementSchema.table(
  "supplier_invoices",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    orderId: integer("order_id"),
    supplierId: integer("supplier_id").references(() => suppliersTable.id),
    orderCode: text("order_code"),
    supplierCode: text("supplier_code").notNull(),
    supplierName: text("supplier_name").notNull(),
    vendorInvoiceNumber: text("vendor_invoice_number").notNull(),
    containerNumber: text("container_number").notNull(),
    denCode: text("den_code").notNull().default("0.0.1"),
    movementStage: integer("movement_stage").notNull().default(-1),
    documentObjectPath: text("document_object_path"),
    documentFileName: text("document_file_name"),
    documentMimeType: text("document_mime_type"),
    documentSize: integer("document_size"),
    invoiceDate: text("invoice_date"),
    etaDate: text("eta_date"),
    currency: text("currency").notNull().default("USD"),
    totalAmount: doublePrecision("total_amount"),
    ingestedBy: text("ingested_by").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [unique("supplier_invoices_org_id_uq").on(table.organizationId, table.id)],
);

export type SupplierInvoiceRow = typeof supplierInvoicesTable.$inferSelect;

export const birthstonesTable = pgTable(
  "birthstones",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    supplierId: text("supplier_id").notNull(),
    supplierName: text("supplier_name").notNull(),
    stoneClassId: text("stone_class_id").notNull(),
    stoneClassName: text("stone_class_name").notNull(),
    stoneSpeciesId: text("stone_species_id").notNull(),
    stoneSpeciesName: text("stone_species_name").notNull(),
    stoneFinishId: text("stone_finish_id").notNull(),
    stoneFinishName: text("stone_finish_name").notNull(),
    birthstoneCode: text("birthstone_code").notNull(),
    defaultPricePerSqFt: doublePrecision("default_price_per_sq_ft").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("birthstones_org_code_uidx").on(table.organizationId, table.birthstoneCode),
    unique("birthstones_org_id_uq").on(table.organizationId, table.id),
  ],
);

export type BirthstoneRow = typeof birthstonesTable.$inferSelect;
export type NewBirthstoneRow = typeof birthstonesTable.$inferInsert;
