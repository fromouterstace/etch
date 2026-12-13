import { index, integer, serial, text, timestamp } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { tenantsSchema } from "./schemas";

export const USAGE_METRICS = [
  "ai_invoice_ingest",
  "ai_packing_list_ingest",
  "ai_bundle_audit",
  "ai_onboarding_audit",
] as const;

export type UsageMetric = (typeof USAGE_METRICS)[number];

export const organizationUsageEventsTable = tenantsSchema.table(
  "organization_usage_events",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    metric: text("metric").notNull(), // ai_invoice_ingest | ai_packing_list_ingest | ai_bundle_audit
    units: integer("units").notNull().default(1),
    reference: text("reference"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("org_usage_events_org_metric_created_idx").on(
      table.organizationId,
      table.metric,
      table.createdAt,
    ),
  ],
);

export type OrganizationUsageEventRow = typeof organizationUsageEventsTable.$inferSelect;
