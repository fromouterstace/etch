import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  foreignKey,
  integer,
  numeric,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { tcfSchema } from "./schemas";

// Tenant-scoped supplier directory (private per organization)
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

// Global deduplicated reference catalog (shared across all organizations; zero duplicates)
export const stoneClassesTable = tcfSchema.table(
  "stone_classes",
  {
    id: serial("id").primaryKey(),
    stoneClassId: text("stone_class_id").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    densityKgPerM3: numeric("density_kg_per_m3", { precision: 8, scale: 2 }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("stone_classes_code_uidx").on(table.stoneClassId),
    check("stone_classes_code_format_chk", sql`${table.stoneClassId} ~ '^[A-Z0-9]{3}$'`),
  ],
);

export const stoneSpeciesTable = tcfSchema.table(
  "stone_species",
  {
    id: serial("id").primaryKey(),
    stoneSpeciesId: text("stone_species_id").notNull(),
    stoneClassId: text("stone_class_id").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("stone_species_code_uidx").on(table.stoneSpeciesId),
    foreignKey({
      columns: [table.stoneClassId],
      foreignColumns: [stoneClassesTable.stoneClassId],
      name: "stone_species_class_fk",
    }),
    check("stone_species_code_format_chk", sql`${table.stoneSpeciesId} ~ '^[A-Z0-9]{3}$'`),
  ],
);

export const stonesTable = tcfSchema.table(
  "stones",
  {
    id: serial("id").primaryKey(),
    stoneId: text("stone_id").notNull(),
    stoneClassId: text("stone_class_id").notNull(),
    stoneSpeciesId: text("stone_species_id").notNull(),
    name: text("name").notNull(),
    category: text("category").notNull().default(""),
    description: text("description").notNull().default(""),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("stones_stone_id_uidx").on(table.stoneId),
    uniqueIndex("stones_class_species_uidx").on(table.stoneClassId, table.stoneSpeciesId),
    foreignKey({
      columns: [table.stoneClassId],
      foreignColumns: [stoneClassesTable.stoneClassId],
      name: "stones_class_fk",
    }),
    foreignKey({
      columns: [table.stoneSpeciesId],
      foreignColumns: [stoneSpeciesTable.stoneSpeciesId],
      name: "stones_species_fk",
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
    stoneFinishId: text("stone_finish_id").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("stone_finishes_code_uidx").on(table.stoneFinishId),
    check("stone_finishes_code_format_chk", sql`${table.stoneFinishId} ~ '^[A-Z0-9]{3}$'`),
  ],
);

export const materialCodesTable = tcfSchema.table(
  "material_codes",
  {
    id: serial("id").primaryKey(),
    materialCode: text("material_code").notNull(),
    stoneClassId: text("stone_class_id").notNull(),
    stoneSpeciesId: text("stone_species_id").notNull(),
    stoneFinishId: text("stone_finish_id").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("material_codes_code_uidx").on(table.materialCode),
    uniqueIndex("material_codes_parts_uidx").on(
      table.stoneClassId,
      table.stoneSpeciesId,
      table.stoneFinishId,
    ),
    foreignKey({
      columns: [table.stoneClassId, table.stoneSpeciesId],
      foreignColumns: [stonesTable.stoneClassId, stonesTable.stoneSpeciesId],
      name: "material_codes_stone_fk",
    }),
    foreignKey({
      columns: [table.stoneFinishId],
      foreignColumns: [stoneFinishesTable.stoneFinishId],
      name: "material_codes_finish_fk",
    }),
    check("material_codes_code_format_chk", sql`${table.materialCode} ~ '^[A-Z0-9]{9}$'`),
  ],
);

// Tenant-scoped supplier/material pricing & order codes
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
      columns: [table.materialCode],
      foreignColumns: [materialCodesTable.materialCode],
      name: "material_order_codes_material_fk",
    }),
    check(
      "material_order_codes_code_format_chk",
      sql`${table.materialOrderCode} ~ '^[A-Z0-9]{12}$'`,
    ),
  ],
);

export const USER_ROLE_SCOPES = ["tenant", "platform"] as const;
export type UserRoleScope = (typeof USER_ROLE_SCOPES)[number];

// Global deduplicated role catalog (10 tenant roles + 2 platform-internal roles: MAD, SAD)
export const userRolesTable = tcfSchema.table(
  "user_roles",
  {
    id: serial("id").primaryKey(),
    roleCode: text("role_code").notNull(),
    name: text("name").notNull(),
    scope: text("scope").$type<UserRoleScope>().notNull().default("tenant"),
    description: text("description").notNull().default(""),
    isPlatformInternal: boolean("is_platform_internal").notNull().default(false),
    isInvitable: boolean("is_invitable").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("user_roles_code_uidx").on(table.roleCode),
    uniqueIndex("user_roles_name_uidx").on(table.name),
    check("user_roles_code_format_chk", sql`${table.roleCode} ~ '^[A-Z0-9]{3}$'`),
    check("user_roles_scope_chk", sql`${table.scope} IN ('tenant', 'platform')`),
  ],
);

// Global deduplicated unit conversion factors (hard rule: 4 significant digits; 1959 International Yard & Pound Agreement)
export const conversionFactorsTable = tcfSchema.table(
  "conversion_factors",
  {
    id: serial("id").primaryKey(),
    factorCode: text("factor_code").notNull(),
    fromUnit: text("from_unit").notNull(),
    toUnit: text("to_unit").notNull(),
    dimension: text("dimension").notNull(),
    significantDigits: integer("significant_digits").notNull().default(4),
    factorValue: numeric("factor_value", { precision: 12, scale: 4 }).notNull(),
    exactFactorValue: numeric("exact_factor_value", { precision: 18, scale: 8 }).notNull(),
    sourceStandard: text("source_standard")
      .notNull()
      .default("1959 International Yard and Pound Agreement"),
    notes: text("notes").notNull().default(""),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("conversion_factors_code_uidx").on(table.factorCode),
    uniqueIndex("conversion_factors_units_uidx").on(table.fromUnit, table.toUnit),
    check("conversion_factors_positive_chk", sql`${table.factorValue} > 0 AND ${table.exactFactorValue} > 0`),
    check("conversion_factors_sig_digits_chk", sql`${table.significantDigits} = 4`),
  ],
);

// Global deduplicated QBR Foundational Standards metadata tables (drift prevention)
export const qbrBirthstoneTokensTable = tcfSchema.table(
  "qbr_birthstone_tokens",
  {
    id: serial("id").primaryKey(),
    tokenCode: text("token_code").notNull(),
    identifierName: text("identifier_name").notNull(),
    identifies: text("identifies").notNull(),
    charLength: integer("char_length").notNull().default(3),
    regexPattern: text("regex_pattern").notNull().default("^[A-Z0-9]{3}$"),
    examples: text("examples").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("qbr_birthstone_tokens_code_uidx").on(table.tokenCode),
    uniqueIndex("qbr_birthstone_tokens_ident_uidx").on(table.identifierName),
    check("qbr_birthstone_tokens_len_chk", sql`${table.charLength} = 3`),
  ],
);

export const qbrBirthstoneCompositionsTable = tcfSchema.table(
  "qbr_birthstone_compositions",
  {
    id: serial("id").primaryKey(),
    identifierName: text("identifier_name").notNull(),
    formedBy: text("formed_by").notNull(),
    charLength: integer("char_length").notNull(),
    regexPattern: text("regex_pattern").notNull(),
    example: text("example").notNull(),
    readsAs: text("reads_as").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("qbr_birthstone_compositions_ident_uidx").on(table.identifierName),
    check("qbr_birthstone_compositions_len_chk", sql`${table.charLength} IN (6, 9, 12)`),
  ],
);

export const qbrSegmentsTable = tcfSchema.table(
  "qbr_segments",
  {
    id: serial("id").primaryKey(),
    segmentCode: text("segment_code").notNull(),
    meaning: text("meaning").notNull(),
    rules: text("rules").notNull(),
    regexPattern: text("regex_pattern").notNull(),
    example: text("example").notNull(),
    isBirthstone: boolean("is_birthstone").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [uniqueIndex("qbr_segments_code_uidx").on(table.segmentCode)],
);

export const qbrIdentifiersTable = tcfSchema.table(
  "qbr_identifiers",
  {
    id: serial("id").primaryKey(),
    identifierName: text("identifier_name").notNull(),
    form: text("form").notNull(),
    example: text("example").notNull(),
    regexPattern: text("regex_pattern").notNull(),
    isImmutable: boolean("is_immutable").notNull().default(true),
    description: text("description").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [uniqueIndex("qbr_identifiers_name_uidx").on(table.identifierName)],
);

export const productJourneyTable = tcfSchema.table(
  "product_journey",
  {
    id: serial("id").primaryKey(),
    stage: integer("stage").notNull(),
    sitePrefix: integer("site_prefix").notNull(),
    zoneLabel: text("zone_label").notNull(),
    denPattern: text("den_pattern").notNull(),
    movementMemoEvent: text("movement_memo_event").notNull(),
    salesStage: integer("sales_stage"),
    salesEvent: text("sales_event"),
    operationsNotes: text("operations_notes").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("product_journey_stage_uidx").on(table.stage),
    uniqueIndex("product_journey_den_pattern_uidx").on(table.denPattern),
    check("product_journey_stage_range_chk", sql`${table.stage} BETWEEN -2 AND 20`),
    check("product_journey_site_prefix_chk", sql`${table.sitePrefix} BETWEEN 0 AND 3`),
  ],
);

export type StoneSupplierRow = typeof stoneSuppliersTable.$inferSelect;
export type StoneClassRow = typeof stoneClassesTable.$inferSelect;
export type StoneSpeciesRow = typeof stoneSpeciesTable.$inferSelect;
export type StoneRow = typeof stonesTable.$inferSelect;
export type StoneFinishRow = typeof stoneFinishesTable.$inferSelect;
export type MaterialCodeRow = typeof materialCodesTable.$inferSelect;
export type MaterialOrderCodeRow = typeof materialOrderCodesTable.$inferSelect;
export type UserRoleRow = typeof userRolesTable.$inferSelect;
export type ConversionFactorRow = typeof conversionFactorsTable.$inferSelect;
export type QbrBirthstoneTokenRow = typeof qbrBirthstoneTokensTable.$inferSelect;
export type QbrBirthstoneCompositionRow = typeof qbrBirthstoneCompositionsTable.$inferSelect;
export type QbrSegmentRow = typeof qbrSegmentsTable.$inferSelect;
export type QbrIdentifierRow = typeof qbrIdentifiersTable.$inferSelect;
export type ProductJourneyRow = typeof productJourneyTable.$inferSelect;
