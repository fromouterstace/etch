import {
  date,
  doublePrecision,
  foreignKey,
  integer,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { birthstonesTable, supplierInvoicesTable, suppliersTable } from "./birthstones";
import { organizationsTable } from "./organizations";
import { procurementSchema } from "./schemas";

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
    foreignKey({
      columns: [table.organizationId, table.supplierCode],
      foreignColumns: [suppliersTable.organizationId, suppliersTable.supplierCode],
      name: "procurement_plans_org_supplier_fk",
    }),
  ],
);

export const procurementPlanLinesTable = procurementSchema.table("procurement_plan_lines", {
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
});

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
    materialOrderRowId: integer("material_order_row_id"),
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
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("supplier_invoice_items_inv_line_uidx").on(table.supplierInvoiceId, table.lineNumber),
  ],
);

export type ProcurementPlanRow = typeof procurementPlansTable.$inferSelect;
export type ProcurementPlanLineRow = typeof procurementPlanLinesTable.$inferSelect;
export type OrderRow = typeof ordersTable.$inferSelect;
export type NewOrderRow = typeof ordersTable.$inferInsert;
export type SupplierInvoiceItemRow = typeof supplierInvoiceItemsTable.$inferSelect;
export type NewSupplierInvoiceItemRow = typeof supplierInvoiceItemsTable.$inferInsert;
