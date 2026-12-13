import { pgTable, serial, integer, text, doublePrecision, numeric, date, timestamp, unique, uniqueIndex } from "drizzle-orm/pg-core";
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
    discountPercent: numeric("discount_percent", { precision: 5, scale: 2 }).notNull().default("0"),
    discountAmount: numeric("discount_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    discountReason: text("discount_reason"),
    placeOfIssue: text("place_of_issue"),
    sellerTaxId: text("seller_tax_id"),
    sellerAddress: text("seller_address"),
    buyerName: text("buyer_name"),
    buyerAddress: text("buyer_address"),
    consignee: text("consignee"),
    notifyParty: text("notify_party"),
    documentsTo: text("documents_to"),
    subtotal: numeric("subtotal", { precision: 14, scale: 2 }),
    totalFob: numeric("total_fob", { precision: 14, scale: 2 }),
    freight: numeric("freight", { precision: 14, scale: 2 }),
    insurance: numeric("insurance", { precision: 14, scale: 2 }),
    inlandFreight: numeric("inland_freight", { precision: 14, scale: 2 }),
    incoterm: text("incoterm"),
    incotermPlace: text("incoterm_place"),
    paymentAmount: numeric("payment_amount", { precision: 14, scale: 2 }),
    paymentDueDate: date("payment_due_date"),
    lcNumber: text("lc_number"),
    notaFiscalNumber: text("nota_fiscal_number"),
    bankName: text("bank_name"),
    bankAccountNumber: text("bank_account_number"),
    bankAba: text("bank_aba"),
    bankSwift: text("bank_swift"),
    totalCrates: integer("total_crates"),
    totalSlabs: integer("total_slabs"),
    totalAreaM2: numeric("total_area_m2", { precision: 12, scale: 4 }),
    totalVolumeM3: numeric("total_volume_m3", { precision: 10, scale: 3 }),
    netWeightKg: numeric("net_weight_kg", { precision: 12, scale: 2 }),
    grossWeightKg: numeric("gross_weight_kg", { precision: 12, scale: 2 }),
    packingOrigin: text("packing_origin"),
    transportMode: text("transport_mode"),
    countryOfOrigin: text("country_of_origin"),
    portOfLoading: text("port_of_loading"),
    portOfUnloading: text("port_of_unloading"),
    vesselName: text("vessel_name"),
    voyageNumber: text("voyage_number"),
    shipmentDate: date("shipment_date"),
    billOfLading: text("bill_of_lading"),
    bookingNumber: text("booking_number"),
    containerTareKg: integer("container_tare_kg"),
    sealNumber: text("seal_number"),
    terminal: text("terminal"),
    truckingCompany: text("trucking_company"),
    shippingAgency: text("shipping_agency"),
    woodLotNumber: text("wood_lot_number"),
    remarks: text("remarks"),
    preparedBy: text("prepared_by"),
    department: text("department"),
    formCode: text("form_code"),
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
