import { boolean, check, integer, numeric, serial, text, timestamp } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { tenantsSchema } from "./schemas";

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

export const PLAN_TIERS = ["trial", "starter", "pro", "enterprise"] as const;
export type PlanTier = (typeof PLAN_TIERS)[number];

export const organizationsTable = tenantsSchema.table("organizations", {
  id: serial("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  logoUrl: text("logo_url"),
  websiteUrl: text("website_url"),
  showroomPriceVisibility: text("showroom_price_visibility").notNull().default("quote_only"),
  googleTagId: text("google_tag_id"),
  ownerEmailDomain: text("owner_email_domain"),
  onboardingComplete: boolean("onboarding_complete").notNull().default(true),
  employeeCount: integer("employee_count"),
  companyAddress: text("company_address"),
  phoneNumber: text("phone_number"),
  timeZone: text("time_zone").notNull().default("America/Chicago"),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  planTier: text("plan_tier").notNull().default("trial"), // trial | starter | pro | enterprise
  trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
  storageBucket: text("storage_bucket"), // NULL = shared default bucket (tenants/{org_id}/...); set for dedicated enterprise bucket
  equipmentWearCostPerSqft: numeric("equipment_wear_cost_per_sqft", { precision: 10, scale: 4 }).notNull().default("0.3300"),
  employmentCostPerSqft: numeric("employment_cost_per_sqft", { precision: 10, scale: 4 }).notNull().default("0.3300"),
  status: text("status").notNull().default("active"), // active | suspended
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
}, (table) => [
  check(
    "organizations_showroom_price_visibility_chk",
    sql`${table.showroomPriceVisibility} IN ('public', 'hidden', 'quote_only')`,
  ),
]);

export type OrganizationRow = typeof organizationsTable.$inferSelect;
