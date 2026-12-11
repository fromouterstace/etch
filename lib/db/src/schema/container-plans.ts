import {
  date,
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { birthstonesTable, suppliersTable } from "./birthstones";

/**
 * Legacy draft-plan tables retained to avoid dropping existing development
 * data during schema sync. Current Procurement routes use procurement.ts.
 */
export const containerPlansTable = pgTable("container_plans", {
  id: serial("id").primaryKey(),
  supplierId: integer("supplier_id")
    .notNull()
    .references(() => suppliersTable.id),
  plannedContainerNumber: text("planned_container_number"),
  etaDate: date("eta_date", { mode: "string" }),
  notes: text("notes"),
  status: text("status").notNull().default("draft"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const containerPlanLinesTable = pgTable("container_plan_lines", {
  id: serial("id").primaryKey(),
  containerPlanId: integer("container_plan_id")
    .notNull()
    .references(() => containerPlansTable.id, { onDelete: "cascade" }),
  birthstoneId: integer("birthstone_id")
    .notNull()
    .references(() => birthstonesTable.id),
  bundleCount: integer("bundle_count").notNull(),
  slabsPerBundle: integer("slabs_per_bundle").notNull(),
  sqFtPerSlab: doublePrecision("sq_ft_per_slab").notNull(),
  defaultPricePerSqFt: doublePrecision("default_price_per_sq_ft").notNull(),
});

export type ContainerPlanRow = typeof containerPlansTable.$inferSelect;
export type ContainerPlanLineRow = typeof containerPlanLinesTable.$inferSelect;
