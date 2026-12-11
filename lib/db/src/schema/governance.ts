import { pgTable, serial, integer, text, timestamp, uniqueIndex, boolean } from "drizzle-orm/pg-core";

export const systemUsersTable = pgTable(
  "system_users",
  {
    id: serial("id").primaryKey(),
    userCode: text("user_code").notNull().unique(), // (TEAM)_(INITIALS)_(ROLE)
    fullName: text("full_name").notNull(),
    firstName: text("first_name"),
    middleName: text("middle_name"),
    lastName: text("last_name"),
    email: text("email"),
    team: text("team").notNull(),
    initials: text("initials").notNull(),
    role: text("role").notNull(),
    canApproveDeletionKey: text("can_approve_deletion_key").notNull().default("none"), // none | finance_admin | owner
    createdBy: text("created_by"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedBy: text("updated_by"),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
    isActive: boolean("is_active").notNull().default(true),
    deactivatedBy: text("deactivated_by"),
    deactivatedAt: timestamp("deactivated_at"),
  },
  (table) => [uniqueIndex("system_users_email_unique").on(table.email)],
);

export const deletionRequestsTable = pgTable("deletion_requests", {
  id: serial("id").primaryKey(),
  entityType: text("entity_type").notNull(), // container | bundle | slab | quote
  entityId: integer("entity_id").notNull(),
  entityRef: text("entity_ref").notNull(),
  requestedBy: text("requested_by").notNull(),
  reason: text("reason").notNull(),
  financeAdminApprovedBy: text("finance_admin_approved_by"),
  ownerApprovedBy: text("owner_approved_by"),
  status: text("status").notNull().default("pending_keys"), // pending_keys | completed | rejected
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type SystemUserRow = typeof systemUsersTable.$inferSelect;
export type DeletionRequestRow = typeof deletionRequestsTable.$inferSelect;
