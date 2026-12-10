import { pgTable, serial, text, doublePrecision, timestamp } from "drizzle-orm/pg-core";

export const suppliersTable = pgTable("suppliers", {
  id: serial("id").primaryKey(),
  supplierCode: text("supplier_code").notNull().unique(),
  name: text("name").notNull(),
  country: text("country"),
  contactName: text("contact_name"),
  contactEmail: text("contact_email"),
  contactPhone: text("contact_phone"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type SupplierRow = typeof suppliersTable.$inferSelect;
export type NewSupplierRow = typeof suppliersTable.$inferInsert;

export const birthstonesTable = pgTable("birthstones", {
  id: serial("id").primaryKey(),
  supplierId: text("supplier_id").notNull(),
  supplierName: text("supplier_name").notNull(),
  stoneClassId: text("stone_class_id").notNull(),
  stoneClassName: text("stone_class_name").notNull(),
  stoneSpeciesId: text("stone_species_id").notNull(),
  stoneSpeciesName: text("stone_species_name").notNull(),
  stoneFinishId: text("stone_finish_id").notNull(),
  stoneFinishName: text("stone_finish_name").notNull(),
  birthstoneCode: text("birthstone_code").notNull().unique(),
  defaultPricePerSqFt: doublePrecision("default_price_per_sq_ft").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type BirthstoneRow = typeof birthstonesTable.$inferSelect;
export type NewBirthstoneRow = typeof birthstonesTable.$inferInsert;
