import { date, doublePrecision, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const salesGoalsTable = pgTable(
  "sales_goals",
  {
    id: serial("id").primaryKey(),
    salesRepUserId: text("sales_rep_user_id").notNull(),
    month: date("month", { mode: "string" }).notNull(),
    amount: doublePrecision("amount").notNull(),
    setBy: text("set_by").notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [uniqueIndex("sales_goals_rep_month_unique").on(table.salesRepUserId, table.month)],
);

export type SalesGoalRow = typeof salesGoalsTable.$inferSelect;
