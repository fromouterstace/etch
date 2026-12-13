import { serial, integer, text, doublePrecision, boolean, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { paymentsSchema, tenantsSchema } from "./schemas";

export const appSettingsTable = tenantsSchema.table(
  "app_settings",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    key: text("key").notNull().default("default"),
    salesTaxRatePercent: doublePrecision("sales_tax_rate_percent").notNull().default(8.25),
    paymentProcessingFeePercent: doublePrecision("payment_processing_fee_percent").notNull().default(3.0),
    refundWindowHours: integer("refund_window_hours"),
    refundWindowConfigured: boolean("refund_window_configured").notNull().default(false),
    updatedBy: text("updated_by"),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [uniqueIndex("app_settings_org_key_unique").on(table.organizationId, table.key)],
);

export type AppSettingsRow = typeof appSettingsTable.$inferSelect;

export const paymentProviderConfigsTable = paymentsSchema.table("payment_provider_configs", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id")
    .notNull()
    .default(1)
    .references(() => organizationsTable.id),
  organizationKey: text("organization_key").notNull().unique().default("tcf"),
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

export const emailProviderConfigsTable = tenantsSchema.table(
  "email_provider_configs",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    organizationKey: text("organization_key").notNull().default("tcf").unique(),
    provider: text("provider").notNull().default("workspace_gmail"), // workspace_gmail | resend | postmark
    fromName: text("from_name"),
    fromEmail: text("from_email"),
    replyToEmail: text("reply_to_email"),
    encryptedCredentials: text("encrypted_credentials"),
    credentialHint: text("credential_hint"),
    enabled: boolean("enabled").notNull().default(true),
    updatedBy: text("updated_by"),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [uniqueIndex("email_provider_configs_org_id_uidx").on(table.organizationId)],
);

export type EmailProviderConfigRow = typeof emailProviderConfigsTable.$inferSelect;
