import { sql } from "drizzle-orm";
import { index, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { tenantsSchema, usersSchema } from "./schemas";

export const userActivityEventsTable = usersSchema.table(
  "user_activity_events",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    activityDate: text("activity_date").notNull(), // YYYY-MM-DD (UTC)
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("user_activity_org_user_day_uidx").on(
      table.organizationId,
      table.userId,
      table.activityDate,
    ),
    index("user_activity_day_org_idx").on(table.activityDate, table.organizationId),
  ],
);

export type UserActivityEventRow = typeof userActivityEventsTable.$inferSelect;

export const superAdminSeoAuditsTable = pgTable(
  "super_admin_seo_audits",
  {
    id: serial("id").primaryKey(),
    targetUrl: text("target_url").notNull(),
    seoScore: integer("seo_score").notNull(),
    aeoScore: integer("aeo_score").notNull(),
    geoScore: integer("geo_score").notNull(),
    checksJson: jsonb("checks_json").notNull(),
    recommendationsJson: jsonb("recommendations_json").notNull(),
    claudeSummary: text("claude_summary"),
    auditedAt: timestamp("audited_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("super_admin_seo_audits_audited_idx").on(table.auditedAt),
  ],
);

export type SuperAdminSeoAuditRow = typeof superAdminSeoAuditsTable.$inferSelect;

export const tenantSeoAuditsTable = tenantsSchema.table(
  "tenant_seo_audits",
  {
    id: integer("id")
      .primaryKey()
      .default(sql`nextval('public.super_admin_seo_audits_id_seq'::regclass)`),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    targetUrl: text("target_url").notNull(),
    seoScore: integer("seo_score").notNull(),
    aeoScore: integer("aeo_score").notNull(),
    geoScore: integer("geo_score").notNull(),
    checksJson: jsonb("checks_json").notNull(),
    recommendationsJson: jsonb("recommendations_json").notNull(),
    claudeSummary: text("claude_summary"),
    auditedAt: timestamp("audited_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("tenant_seo_audits_org_audited_idx").on(table.organizationId, table.auditedAt),
  ],
);

export type TenantSeoAuditRow = typeof tenantSeoAuditsTable.$inferSelect;
