import { sql } from "drizzle-orm";
import {
  check,
  doublePrecision,
  foreignKey,
  integer,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { tcfSchema } from "./schemas";

export const stoneSuppliersTable = tcfSchema.table(
  "stone_suppliers",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    stoneSupplierId: text("stone_supplier_id").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    country: text("country"),
    contactName: text("contact_name"),
    contactEmail: text("contact_email"),
    contactPhone: text("contact_phone"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("stone_suppliers_org_code_uidx").on(table.organizationId, table.stoneSupplierId),
    check("stone_suppliers_code_format_chk", sql`${table.stoneSupplierId} ~ '^[A-Z0-9]{3}$'`),
  ],
);

export const stoneClassesTable = tcfSchema.table(
  "stone_classes",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    stoneClassId: text("stone_class_id").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("stone_classes_org_code_uidx").on(table.organizationId, table.stoneClassId),
    check("stone_classes_code_format_chk", sql`${table.stoneClassId} ~ '^[A-Z0-9]{3}$'`),
  ],
);

export const stoneSpeciesTable = tcfSchema.table(
  "stone_species",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    stoneSpeciesId: text("stone_species_id").notNull(),
    stoneClassId: text("stone_class_id").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("stone_species_org_code_uidx").on(table.organizationId, table.stoneSpeciesId),
    uniqueIndex("stone_species_org_class_code_uidx").on(
      table.organizationId,
      table.stoneClassId,
      table.stoneSpeciesId,
    ),
    foreignKey({
      columns: [table.organizationId, table.stoneClassId],
      foreignColumns: [stoneClassesTable.organizationId, stoneClassesTable.stoneClassId],
      name: "stone_species_org_class_fk",
    }),
    check("stone_species_code_format_chk", sql`${table.stoneSpeciesId} ~ '^[A-Z0-9]{3}$'`),
  ],
);

export const stonesTable = tcfSchema.table(
  "stones",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    stoneId: text("stone_id").notNull(),
    stoneClassId: text("stone_class_id").notNull(),
    stoneSpeciesId: text("stone_species_id").notNull(),
    name: text("name").notNull(),
    category: text("category").notNull().default(""),
    description: text("description").notNull().default(""),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("stones_org_stone_id_uidx").on(table.organizationId, table.stoneId),
    uniqueIndex("stones_org_class_species_uidx").on(
      table.organizationId,
      table.stoneClassId,
      table.stoneSpeciesId,
    ),
    foreignKey({
      columns: [table.organizationId, table.stoneClassId],
      foreignColumns: [stoneClassesTable.organizationId, stoneClassesTable.stoneClassId],
      name: "stones_org_class_fk",
    }),
    foreignKey({
      columns: [table.organizationId, table.stoneSpeciesId],
      foreignColumns: [stoneSpeciesTable.organizationId, stoneSpeciesTable.stoneSpeciesId],
      name: "stones_org_species_fk",
    }),
    check("stones_stone_id_format_chk", sql`${table.stoneId} ~ '^[A-Z0-9]{6}$'`),
    check(
      "stones_stone_id_composition_chk",
      sql`${table.stoneId} = ${table.stoneClassId} || ${table.stoneSpeciesId}`,
    ),
  ],
);

export const stoneFinishesTable = tcfSchema.table(
  "stone_finishes",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    stoneFinishId: text("stone_finish_id").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("stone_finishes_org_code_uidx").on(table.organizationId, table.stoneFinishId),
    check("stone_finishes_code_format_chk", sql`${table.stoneFinishId} ~ '^[A-Z0-9]{3}$'`),
  ],
);

export const materialCodesTable = tcfSchema.table(
  "material_codes",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    materialCode: text("material_code").notNull(),
    stoneClassId: text("stone_class_id").notNull(),
    stoneSpeciesId: text("stone_species_id").notNull(),
    stoneFinishId: text("stone_finish_id").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("material_codes_org_code_uidx").on(table.organizationId, table.materialCode),
    uniqueIndex("material_codes_org_code_parts_uidx").on(
      table.organizationId,
      table.stoneClassId,
      table.stoneSpeciesId,
      table.stoneFinishId,
    ),
    foreignKey({
      columns: [table.organizationId, table.stoneClassId, table.stoneSpeciesId],
      foreignColumns: [
        stoneSpeciesTable.organizationId,
        stoneSpeciesTable.stoneClassId,
        stoneSpeciesTable.stoneSpeciesId,
      ],
      name: "material_codes_org_species_class_fk",
    }),
    foreignKey({
      columns: [table.organizationId, table.stoneFinishId],
      foreignColumns: [stoneFinishesTable.organizationId, stoneFinishesTable.stoneFinishId],
      name: "material_codes_org_finish_fk",
    }),
    check("material_codes_code_format_chk", sql`${table.materialCode} ~ '^[A-Z0-9]{9}$'`),
  ],
);

export const materialOrderCodesTable = tcfSchema.table(
  "material_order_codes",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    materialOrderCode: text("material_order_code").notNull(),
    stoneSupplierId: text("stone_supplier_id").notNull(),
    materialCode: text("material_code").notNull(),
    defaultPricePerSqFt: doublePrecision("default_price_per_sq_ft"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("material_order_codes_org_code_uidx").on(
      table.organizationId,
      table.materialOrderCode,
    ),
    uniqueIndex("material_order_codes_org_parts_uidx").on(
      table.organizationId,
      table.stoneSupplierId,
      table.materialCode,
    ),
    foreignKey({
      columns: [table.organizationId, table.stoneSupplierId],
      foreignColumns: [stoneSuppliersTable.organizationId, stoneSuppliersTable.stoneSupplierId],
      name: "material_order_codes_org_supplier_fk",
    }),
    foreignKey({
      columns: [table.organizationId, table.materialCode],
      foreignColumns: [materialCodesTable.organizationId, materialCodesTable.materialCode],
      name: "material_order_codes_org_material_fk",
    }),
    check(
      "material_order_codes_code_format_chk",
      sql`${table.materialOrderCode} ~ '^[A-Z0-9]{12}$'`,
    ),
  ],
);

export type StoneSupplierRow = typeof stoneSuppliersTable.$inferSelect;
export type StoneClassRow = typeof stoneClassesTable.$inferSelect;
export type StoneSpeciesRow = typeof stoneSpeciesTable.$inferSelect;
export type StoneRow = typeof stonesTable.$inferSelect;
export type StoneFinishRow = typeof stoneFinishesTable.$inferSelect;
export type MaterialCodeRow = typeof materialCodesTable.$inferSelect;
export type MaterialOrderCodeRow = typeof materialOrderCodesTable.$inferSelect;
