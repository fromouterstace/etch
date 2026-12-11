import { pgTable, serial, text, doublePrecision, timestamp } from "drizzle-orm/pg-core";

export const appSettingsTable = pgTable("app_settings", {
  id: serial("id").primaryKey(),
  key: text("key").notNull().unique().default("default"),
  salesTaxRatePercent: doublePrecision("sales_tax_rate_percent").notNull().default(8.25),
  paymentProcessingFeePercent: doublePrecision("payment_processing_fee_percent").notNull().default(3.0),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type AppSettingsRow = typeof appSettingsTable.$inferSelect;
