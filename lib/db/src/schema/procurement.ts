import {
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  numeric,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { birthstonesTable, supplierInvoicesTable, suppliersTable } from "./birthstones";
import { organizationsTable } from "./organizations";
import { procurementSchema } from "./schemas";
import { materialOrderCodesTable, stoneClassesTable, stoneFinishesTable, stoneSpeciesTable } from "./tcf-catalog";

export const procurementPlansTable = procurementSchema.table(
  "procurement_plans",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    orderOrdinal: integer("order_ordinal"),
    supplierCode: text("supplier_code").notNull(),
    supplierName: text("supplier_name").notNull(),
    plannedContainerNumber: text("planned_container_number"),
    etaDate: date("eta_date", { mode: "string" }),
    notes: text("notes"),
    status: text("status").notNull().default("draft"),
    denCode: text("den_code").notNull().default("0.0.0"),
    movementStage: integer("movement_stage").notNull().default(-2),
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    unique("procurement_plans_org_id_uq").on(table.organizationId, table.id),
    foreignKey({
      columns: [table.organizationId, table.supplierCode],
      foreignColumns: [suppliersTable.organizationId, suppliersTable.supplierCode],
      name: "procurement_plans_org_supplier_fk",
    }),
  ],
);

export const procurementPlanLinesTable = procurementSchema.table(
  "procurement_plan_lines",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    planId: integer("plan_id")
      .notNull()
      .references(() => procurementPlansTable.id),
    lineNumber: integer("line_number").notNull(),
    birthstoneId: integer("birthstone_id")
      .notNull()
      .references(() => birthstonesTable.id),
    bundleCount: integer("bundle_count").notNull(),
    slabsPerBundle: integer("slabs_per_bundle").notNull(),
    sqFtPerSlab: doublePrecision("sq_ft_per_slab").notNull(),
    pricePerSqFt: doublePrecision("price_per_sq_ft").notNull(),
  },
  (table) => [
    index("procurement_plan_lines_org_plan_idx").on(table.organizationId, table.planId),
    foreignKey({
      columns: [table.organizationId, table.planId],
      foreignColumns: [procurementPlansTable.organizationId, procurementPlansTable.id],
      name: "procurement_plan_lines_org_plan_fk",
    }),
  ],
);

export const ordersTable = procurementSchema.table(
  "orders",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    orderCode: text("order_code").notNull(),
    supplierId: integer("supplier_id").references(() => suppliersTable.id),
    supplierCode: text("supplier_code").notNull(),
    supplierName: text("supplier_name").notNull(),
    containerNumber: text("container_number").notNull(),
    procurementPlanId: integer("procurement_plan_id").references(() => procurementPlansTable.id),
    denCode: text("den_code").notNull().default("0.0.1"),
    movementStage: integer("movement_stage").notNull().default(-1),
    etaDate: text("eta_date"),
    status: integer("status").notNull().default(1),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("procurement_orders_org_code_uidx").on(table.organizationId, table.orderCode),
    unique("procurement_orders_org_id_uq").on(table.organizationId, table.id),
  ],
);

export const physicalContainersTable = procurementSchema.table(
  "physical_containers",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    orderRowId: integer("order_row_id").references(() => ordersTable.id),
    supplierInvoiceId: integer("supplier_invoice_id").references(() => supplierInvoicesTable.id),
    containerId: text("container_id").notNull(),
    vendorInvoiceNumber: text("vendor_invoice_number").notNull().default(""),
    etaDate: text("eta_date"),
    denCode: text("den_code").notNull().default("0.0.0"),
    movementStage: integer("movement_stage").notNull().default(-2),
    status: integer("status").notNull().default(1),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("physical_containers_org_container_uidx").on(
      table.organizationId,
      table.containerId,
    ),
    unique("physical_containers_org_id_uq").on(table.organizationId, table.id),
    foreignKey({
      columns: [table.organizationId, table.orderRowId],
      foreignColumns: [ordersTable.organizationId, ordersTable.id],
      name: "physical_containers_org_order_fk",
    }),
    check("physical_containers_id_format_chk", sql`${table.containerId} ~ '^[A-Z]{4}[0-9]{7}$'`),
    check("physical_containers_status_chk", sql`${table.status} IN (-1, 1)`),
  ],
);

export const materialOrdersTable = procurementSchema.table(
  "material_orders",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    orderRowId: integer("order_row_id").references(() => ordersTable.id),
    physicalContainerRowId: integer("physical_container_row_id")
      .references(() => physicalContainersTable.id),
    supplierInvoiceId: integer("supplier_invoice_id").references(() => supplierInvoicesTable.id),
    materialOrderId: text("material_order_id").notNull(),
    materialOrderCode: text("material_order_code").notNull(),
    bundleCount: integer("bundle_count").notNull().default(0),
    slabCount: integer("slab_count").notNull().default(0),
    status: integer("status").notNull().default(1),
    legacyContainerRowId: integer("legacy_container_row_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("material_orders_org_business_id_uidx").on(
      table.organizationId,
      table.materialOrderId,
    ),
    uniqueIndex("material_orders_org_legacy_row_uidx").on(
      table.organizationId,
      table.legacyContainerRowId,
    ),
    unique("material_orders_org_id_uq").on(table.organizationId, table.id),
    foreignKey({
      columns: [table.organizationId, table.physicalContainerRowId],
      foreignColumns: [physicalContainersTable.organizationId, physicalContainersTable.id],
      name: "material_orders_org_physical_container_fk",
    }),
    foreignKey({
      columns: [table.organizationId, table.materialOrderCode],
      foreignColumns: [
        materialOrderCodesTable.organizationId,
        materialOrderCodesTable.materialOrderCode,
      ],
      name: "material_orders_org_material_order_code_fk",
    }),
    check("material_orders_id_format_chk", sql`${table.materialOrderId} ~ '^[0-9]+\\.[0-9]+\\.[A-Z0-9]{12}$'`),
    check("material_orders_counts_chk", sql`${table.bundleCount} >= 0 AND ${table.slabCount} >= 0`),
    check("material_orders_status_chk", sql`${table.status} IN (-1, 1)`),
  ],
);

export const supplierInvoiceItemsTable = procurementSchema.table(
  "supplier_invoice_items",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    supplierInvoiceId: integer("supplier_invoice_id")
      .notNull()
      .references(() => supplierInvoicesTable.id, { onDelete: "cascade" }),
    materialOrderRowId: integer("material_order_row_id").references(() => materialOrdersTable.id),
    legacyMaterialOrderRowId: integer("legacy_material_order_row_id"),
    birthstoneId: integer("birthstone_id")
      .notNull()
      .references(() => birthstonesTable.id),
    lineNumber: integer("line_number").notNull(),
    materialOrderId: text("material_order_id").notNull(),
    productDescription: text("product_description").notNull(),
    bundleCount: integer("bundle_count").notNull(),
    slabCount: integer("slab_count").notNull(),
    invoicedSqm: doublePrecision("invoiced_sqm"),
    invoicedSqft: doublePrecision("invoiced_sqft").notNull(),
    unitPricePerSqm: doublePrecision("unit_price_per_sqm"),
    unitPricePerSqft: doublePrecision("unit_price_per_sqft").notNull(),
    lineTotal: doublePrecision("line_total").notNull(),
    purchaseOrder: text("purchase_order"),
    stoneSpeciesId: integer("stone_species_id").references(() => stoneSpeciesTable.id),
    stoneClassId: integer("stone_class_id").references(() => stoneClassesTable.id),
    finishId: integer("finish_id").references(() => stoneFinishesTable.id),
    grade: text("grade"),
    thicknessCm: numeric("thickness_cm", { precision: 4, scale: 1 }),
    discountPercent: numeric("discount_percent", { precision: 5, scale: 2 }).notNull().default("0"),
    discountAmount: numeric("discount_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    rawDescription: text("raw_description"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("supplier_invoice_items_inv_line_uidx").on(table.supplierInvoiceId, table.lineNumber),
    unique("supplier_invoice_items_org_id_uq").on(table.organizationId, table.id),
    index("supplier_invoice_items_org_inv_idx").on(table.organizationId, table.supplierInvoiceId),
    foreignKey({
      columns: [table.organizationId, table.supplierInvoiceId],
      foreignColumns: [supplierInvoicesTable.organizationId, supplierInvoicesTable.id],
      name: "supplier_invoice_items_org_inv_fk",
    }).onDelete("cascade"),
  ],
);

export type ProcurementPlanRow = typeof procurementPlansTable.$inferSelect;
export type ProcurementPlanLineRow = typeof procurementPlanLinesTable.$inferSelect;
export type OrderRow = typeof ordersTable.$inferSelect;
export type NewOrderRow = typeof ordersTable.$inferInsert;
export type SupplierInvoiceItemRow = typeof supplierInvoiceItemsTable.$inferSelect;
export type NewSupplierInvoiceItemRow = typeof supplierInvoiceItemsTable.$inferInsert;
