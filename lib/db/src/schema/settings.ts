import { sql } from "drizzle-orm";
import { check, index, serial, integer, text, doublePrecision, boolean, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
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

export const AI_EXECUTION_PURPOSES = [
  "invoice_ingest",
  "packing_list_ingest",
  "bundle_confirm",
  "shipment_document",
  "onboarding_audit",
  "onboarding_assistant",
  "seo_audit",
] as const;
export type AiExecutionPurpose = (typeof AI_EXECUTION_PURPOSES)[number];

export const aiProviderConfigsTable = tenantsSchema.table(
  "ai_provider_configs",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    provider: text("provider").notNull().default("anthropic"),
    useOwnKey: boolean("use_own_key").notNull().default(false),
    encryptedCredentials: text("encrypted_credentials"),
    credentialHint: text("credential_hint"),
    customBaseUrl: text("custom_base_url"),
    zeroDataRetention: boolean("zero_data_retention").notNull().default(false),
    maxConcurrentRequests: integer("max_concurrent_requests").notNull().default(3),
    maxRequestsPerMinute: integer("max_requests_per_minute").notNull().default(20),
    updatedBy: text("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("ai_provider_configs_org_id_uidx").on(table.organizationId),
    check("ai_provider_configs_limits_chk", sql`${table.maxConcurrentRequests} >= 1 AND ${table.maxRequestsPerMinute} >= 1`),
  ],
);

export const aiExecutionLogsTable = tenantsSchema.table(
  "ai_execution_logs",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    actorId: text("actor_id"),
    purpose: text("purpose").$type<AiExecutionPurpose>().notNull(),
    model: text("model").notNull(),
    usedTenantKey: boolean("used_tenant_key").notNull().default(false),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    latencyMs: integer("latency_ms").notNull().default(0),
    requestSha256: text("request_sha256").notNull(),
    status: text("status").notNull().default("ok"),
    errorCode: text("error_code"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("ai_execution_logs_org_created_idx").on(table.organizationId, table.createdAt),
    check("ai_execution_logs_status_chk", sql`${table.status} IN ('ok', 'rate_limited', 'error')`),
  ],
);

export type AiProviderConfigRow = typeof aiProviderConfigsTable.$inferSelect;
export type AiExecutionLogRow = typeof aiExecutionLogsTable.$inferSelect;
