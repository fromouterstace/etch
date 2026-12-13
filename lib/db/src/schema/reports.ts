import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  serial,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/pg-core";
import { usersTable } from "./auth";
import { organizationsTable } from "./organizations";
import { reportsSchema } from "./schemas";

export const SAVED_REPORT_TYPES = [
  "inventory_summary",
  "sales_pipeline",
  "finalized_sales",
  "supplier_performance",
  "movement_audit",
  "executive",
] as const;

export type SavedReportType = (typeof SAVED_REPORT_TYPES)[number];

export const savedReportsTable = reportsSchema.table(
  "saved_reports",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    createdByUserId: varchar("created_by_user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    reportType: text("report_type").$type<SavedReportType>().notNull(),
    description: text("description"),
    filtersJson: jsonb("filters_json").$type<Record<string, unknown>>().notNull().default({}),
    isShared: boolean("is_shared").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index("saved_reports_org_type_idx").on(table.organizationId, table.reportType),
    check("saved_reports_name_check", sql`length(trim(${table.name})) BETWEEN 2 AND 120`),
    check(
      "saved_reports_type_check",
      sql`${table.reportType} IN ('inventory_summary', 'sales_pipeline', 'finalized_sales', 'supplier_performance', 'movement_audit', 'executive')`,
    ),
  ],
);

export type SavedReportRow = typeof savedReportsTable.$inferSelect;
export type NewSavedReportRow = typeof savedReportsTable.$inferInsert;
