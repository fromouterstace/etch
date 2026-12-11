import { pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

export const DEFAULT_ORG_SLUG = "tcf";

export const ORGANIZATION_ROLES = [
  "owner",
  "admin",
  "sales_director",
  "sales_rep",
  "warehouse_lead",
  "operations",
  "member",
] as const;

export type OrganizationRole = (typeof ORGANIZATION_ROLES)[number];

export const organizationsTable = pgTable("organizations", {
  id: serial("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  logoUrl: text("logo_url"),
  websiteUrl: text("website_url"),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  status: text("status").notNull().default("active"), // active | suspended
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});

export type OrganizationRow = typeof organizationsTable.$inferSelect;
