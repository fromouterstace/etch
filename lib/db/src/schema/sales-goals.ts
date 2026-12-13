import { date, doublePrecision, integer, jsonb, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { salesSchema } from "./schemas";

export type SalesGoalKpiKey =
  | "closed_revenue"
  | "quoted_revenue"
  | "invoiced_revenue"
  | "win_percentage"
  | "quotes_count"
  | "invoices_count"
  | "won_count"
  | "average_deal_size"
  | "pipeline_coverage";

export type SalesGoalKpiTargetRecord = {
  kpi: SalesGoalKpiKey;
  target: number;
  label?: string | null;
};

export const salesGoalsTable = salesSchema.table(
  "sales_goals",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    salesRepUserId: text("sales_rep_user_id").notNull(),
    month: date("month", { mode: "string" }).notNull(),
    amount: doublePrecision("amount").notNull(),
    kpiTargets: jsonb("kpi_targets").$type<SalesGoalKpiTargetRecord[]>().notNull().default([]),
    setBy: text("set_by").notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("sales_goals_org_rep_month_unique").on(
      table.organizationId,
      table.salesRepUserId,
      table.month,
    ),
  ],
);

export type SalesGoalRow = typeof salesGoalsTable.$inferSelect;
