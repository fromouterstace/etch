import { pgTable, serial, text, doublePrecision, timestamp } from "drizzle-orm/pg-core";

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
