import {
  date,
  doublePrecision,
  foreignKey,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { birthstonesTable, suppliersTable } from "./birthstones";
import { organizationsTable } from "./organizations";

export const procurementPlansTable = pgTable(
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

export const procurementPlanLinesTable = pgTable("procurement_plan_lines", {
  id: serial("id").primaryKey(),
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

export type ProcurementPlanRow = typeof procurementPlansTable.$inferSelect;
export type ProcurementPlanLineRow = typeof procurementPlanLinesTable.$inferSelect;
