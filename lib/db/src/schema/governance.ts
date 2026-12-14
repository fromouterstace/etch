import { index, serial, integer, text, timestamp, uniqueIndex, boolean } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { tenantsSchema, usersSchema } from "./schemas";

export const systemUsersTable = usersSchema.table(
  "system_users",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    userCode: text("user_code").notNull(), // (TEAM)_(INITIALS)_(ROLE)
    fullName: text("full_name").notNull(),
    firstName: text("first_name"),
    middleName: text("middle_name"),
    lastName: text("last_name"),
    email: text("email"),
    phoneNumber: text("phone_number"),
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
  (table) => [
    uniqueIndex("system_users_org_code_unique").on(table.organizationId, table.userCode),
    uniqueIndex("system_users_org_email_unique").on(table.organizationId, table.email),
  ],
);

export const deletionRequestsTable = tenantsSchema.table(
  "deletion_requests",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    entityType: text("entity_type").notNull(), // container | bundle | slab | quote
    entityId: integer("entity_id").notNull(),
    entityRef: text("entity_ref").notNull(),
    requestedBy: text("requested_by").notNull(),
    reason: text("reason").notNull(),
    financeAdminApprovedBy: text("finance_admin_approved_by"),
    ownerApprovedBy: text("owner_approved_by"),
    status: text("status").notNull().default("pending_keys"), // pending_keys | completed | rejected
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("deletion_requests_org_status_idx").on(table.organizationId, table.status),
  ],
);

export type SystemUserRow = typeof systemUsersTable.$inferSelect;
export type DeletionRequestRow = typeof deletionRequestsTable.$inferSelect;
