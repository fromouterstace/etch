import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { integer, jsonb, serial, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { usersTable } from "./auth";
import { tenantsSchema } from "./schemas";

export const ONBOARDING_ASSISTANT_STEPS = [
  "intro",
  "payments",
  "warehouse",
  "inventory",
  "review",
  "distribution",
  "showroom",
  "terms",
  "complete",
] as const;

export type OnboardingAssistantStep = (typeof ONBOARDING_ASSISTANT_STEPS)[number];

export type OnboardingAssistantInventoryItem = {
  stoneClassName: string;
  speciesName: string;
  finishName: string;
  slabCount: number;
  lengthIn: number;
  widthIn: number;
  salesQuotePrice: number | null;
  supplierName: string;
  notes: string;
  facilityWhId?: 1 | 2;
  bundleCode?: string;
  blockCode?: string;
  imageUrls?: string[];
  slabDetails?: Array<{
    slabNo?: string;
    blockCode?: string;
    bundleCode?: string;
    lengthIn: number;
    widthIn: number;
    imageUrl?: string | null;
  }>;
};

export type OnboardingAssistantDistributionSummary = {
  distributedSlabs: number;
  distributedBundles: number;
  bySite: Array<{ whId: 1 | 2; slabs: number; denCount: number }>;
};

export type OnboardingAssistantData = {
  firstName?: string;
  lastName?: string;
  email?: string;
  phoneNumber?: string;
  companyName?: string;
  companyAddress?: string;
  websiteUrl?: string;
  roleCode?: string;
  organizationSlug?: string;
  inventoryUrl?: string;
  inventoryConsent?: boolean;
  expectedSlabCount?: number | null;
  inventorySourceName?: string;
  inventorySummary?: string;
  inventoryItems?: OnboardingAssistantInventoryItem[];
  inventoryReviewed?: boolean;
  reviewApproved?: boolean;
  inventorySeededAt?: string;
  inventoryBatchContainerIds?: string[];
  inventoryBatchOrderIds?: number[];
  facilitySiteKeys?: string[];
  autoDistributedAt?: string | null;
  autoDistributionSummary?: OnboardingAssistantDistributionSummary;
  showroomPriceVisibility?: "public" | "hidden" | "quote_only";
  showroomUrl?: string;
  processorConnected?: boolean;
  processorLabel?: string;
  contactRequested?: boolean;
  preferredContactTime?: string;
  acceptedPolicies?: string[];
  policyAcceptedAt?: string | null;
  paused?: boolean;
};

export type OnboardingAssistantMessage = {
  id: string;
  role: "assistant" | "user";
  content: string;
  createdAt: string;
};

export const onboardingAssistantStatesTable = tenantsSchema.table(
  "onboarding_assistant_states",
  {
    id: serial("id").primaryKey(),
    userId: varchar("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    organizationId: integer("organization_id").references(() => organizationsTable.id, {
      onDelete: "cascade",
    }),
    currentStep: text("current_step").$type<OnboardingAssistantStep>().notNull().default("intro"),
    completedSteps: text("completed_steps").array().notNull().default([]),
    skippedSteps: text("skipped_steps").array().notNull().default([]),
    data: jsonb("data").$type<OnboardingAssistantData>().notNull().default({}),
    messages: jsonb("messages").$type<OnboardingAssistantMessage[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("onboarding_assistant_states_user_uidx").on(table.userId),
    uniqueIndex("onboarding_assistant_states_org_user_uidx").on(table.organizationId, table.userId),
  ],
);

export const insertOnboardingAssistantStateSchema = createInsertSchema(onboardingAssistantStatesTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertOnboardingAssistantState = z.infer<typeof insertOnboardingAssistantStateSchema>;
export type OnboardingAssistantStateRow = typeof onboardingAssistantStatesTable.$inferSelect;
