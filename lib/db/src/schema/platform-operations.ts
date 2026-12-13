import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { usersTable } from "./auth";
import { tenantsSchema } from "./schemas";

export const platformFeatureFlagsTable = pgTable(
  "platform_feature_flags",
  {
    id: serial("id").primaryKey(),
    flagKey: text("flag_key").notNull(),
    scopeType: text("scope_type").notNull(),
    scopeKey: text("scope_key").notNull(),
    userId: varchar("user_id").references(() => usersTable.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(true),
    killSwitch: boolean("kill_switch").notNull().default(false),
    rolloutPercent: integer("rollout_percent").notNull().default(100),
    description: text("description"),
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("platform_feature_flag_key_scope_unique").on(table.flagKey, table.scopeKey),
    index("platform_feature_flags_scope_idx").on(table.scopeType, table.userId),
    check("platform_feature_flags_key_check", sql`length(trim(${table.flagKey})) between 2 and 100`),
    check("platform_feature_flags_scope_check", sql`
      (${table.scopeType} = 'global' AND ${table.scopeKey} = 'global' AND ${table.userId} IS NULL)
      OR (${table.scopeType} = 'user' AND ${table.userId} IS NOT NULL)
    `),
    check("platform_feature_flags_rollout_check", sql`${table.rolloutPercent} BETWEEN 0 AND 100`),
  ],
);

export const tenantFeatureFlagOverridesTable = tenantsSchema.table(
  "tenant_feature_flag_overrides",
  {
    id: integer("id")
      .primaryKey()
      .default(sql`nextval('public.platform_feature_flags_id_seq'::regclass)`),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    flagKey: text("flag_key").notNull(),
    scopeKey: text("scope_key").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    killSwitch: boolean("kill_switch").notNull().default(false),
    rolloutPercent: integer("rollout_percent").notNull().default(100),
    description: text("description"),
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("tenant_feature_flag_org_key_unique").on(table.organizationId, table.flagKey),
    index("tenant_feature_flag_overrides_org_idx").on(table.organizationId, table.flagKey),
    check("tenant_feature_flag_overrides_key_check", sql`length(trim(${table.flagKey})) between 2 and 100`),
    check("tenant_feature_flag_overrides_rollout_check", sql`${table.rolloutPercent} BETWEEN 0 AND 100`),
  ],
);

export const platformQuotaOverridesTable = pgTable(
  "platform_quota_overrides",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id").notNull().unique()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    maxSeats: integer("max_seats"),
    maxActiveSlabs: integer("max_active_slabs"),
    maxMonthlyAiIngests: integer("max_monthly_ai_ingests"),
    requestsPerMinute: integer("requests_per_minute"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("platform_quota_overrides_nonnegative_check", sql`
      (${table.maxSeats} IS NULL OR ${table.maxSeats} >= 0)
      AND (${table.maxActiveSlabs} IS NULL OR ${table.maxActiveSlabs} >= 0)
      AND (${table.maxMonthlyAiIngests} IS NULL OR ${table.maxMonthlyAiIngests} >= 0)
      AND (${table.requestsPerMinute} IS NULL OR ${table.requestsPerMinute} > 0)
    `),
    index("platform_quota_overrides_expiry_idx").on(table.expiresAt),
  ],
);

export const platformAnnouncementsTable = pgTable(
  "platform_announcements",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
    message: text("message").notNull(),
    severity: text("severity").notNull().default("info"),
    active: boolean("active").notNull().default(true),
    startsAt: timestamp("starts_at", { withTimezone: true }).defaultNow().notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("platform_announcements_severity_check", sql`${table.severity} IN ('info', 'warning', 'critical')`),
    check("platform_announcements_title_check", sql`length(trim(${table.title})) BETWEEN 2 AND 120`),
    check("platform_announcements_message_check", sql`length(trim(${table.message})) BETWEEN 2 AND 2000`),
    check("platform_announcements_dates_check", sql`${table.endsAt} IS NULL OR ${table.endsAt} > ${table.startsAt}`),
    index("platform_announcements_active_idx").on(table.active, table.startsAt, table.endsAt),
  ],
);

export const platformJobRunsTable = pgTable(
  "platform_job_runs",
  {
    id: serial("id").primaryKey(),
    jobKey: text("job_key").notNull(),
    status: text("status").notNull(),
    safeRetry: boolean("safe_retry").notNull().default(false),
    attempts: integer("attempts").notNull().default(1),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    initiatedBy: text("initiated_by"),
    retryOfId: integer("retry_of_id").references((): AnyPgColumn => platformJobRunsTable.id, { onDelete: "set null" }),
    details: jsonb("details").notNull().default({}),
    errorSummary: text("error_summary"),
  },
  (table) => [
    check("platform_job_runs_status_check", sql`${table.status} IN ('running', 'succeeded', 'failed')`),
    check("platform_job_runs_attempts_check", sql`${table.attempts} > 0`),
    index("platform_job_runs_job_started_idx").on(table.jobKey, table.startedAt),
    index("platform_job_runs_status_started_idx").on(table.status, table.startedAt),
    uniqueIndex("platform_job_runs_one_running_job_idx").on(table.jobKey).where(sql`${table.status} = 'running'`),
  ],
);

export const platformApplicationErrorsTable = pgTable(
  "platform_application_errors",
  {
    id: serial("id").primaryKey(),
    requestId: text("request_id").notNull(),
    method: text("method").notNull(),
    route: text("route").notNull(),
    statusCode: integer("status_code").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("platform_application_errors_status_check", sql`${table.statusCode} BETWEEN 500 AND 599`),
    index("platform_application_errors_created_idx").on(table.createdAt),
    index("platform_application_errors_route_created_idx").on(table.route, table.createdAt),
  ],
);

export const platformRateLimitWindowsTable = pgTable(
  "platform_rate_limit_windows",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id").notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    requestCount: integer("request_count").notNull().default(0),
  },
  (table) => [
    unique("platform_rate_limit_window_unique").on(table.organizationId, table.windowStart),
    check("platform_rate_limit_request_count_check", sql`${table.requestCount} >= 0`),
    index("platform_rate_limit_window_cleanup_idx").on(table.windowStart),
  ],
);
