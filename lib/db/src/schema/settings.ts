import { pgTable, serial, text, doublePrecision, boolean, timestamp } from "drizzle-orm/pg-core";

export const appSettingsTable = pgTable("app_settings", {
  id: serial("id").primaryKey(),
  key: text("key").notNull().unique().default("default"),
  salesTaxRatePercent: doublePrecision("sales_tax_rate_percent").notNull().default(8.25),
  paymentProcessingFeePercent: doublePrecision("payment_processing_fee_percent").notNull().default(3.0),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type AppSettingsRow = typeof appSettingsTable.$inferSelect;

export const paymentProviderConfigsTable = pgTable("payment_provider_configs", {
  id: serial("id").primaryKey(),
  organizationKey: text("organization_key").notNull().unique().default("default"),
  provider: text("provider").notNull().default("manual_cash"),
  mode: text("mode").notNull().default("sandbox"),
  displayName: text("display_name"),
  accountId: text("account_id"),
  encryptedCredentials: text("encrypted_credentials"),
  credentialHint: text("credential_hint"),
  enabled: boolean("enabled").notNull().default(true),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type PaymentProviderConfigRow = typeof paymentProviderConfigsTable.$inferSelect;
