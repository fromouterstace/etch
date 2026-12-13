import { isNull, sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";
import { usersTable } from "./auth";
import { organizationsTable } from "./organizations";
import { usersSchema } from "./schemas";

export const PLATFORM_ADMIN_ROLES = ["master_admin", "support", "read_only"] as const;
export type PlatformAdminRole = (typeof PLATFORM_ADMIN_ROLES)[number];
export const PLATFORM_ACCOUNT_STATUSES = ["active", "suspended", "banned", "deleted", "merged"] as const;
export type PlatformAccountStatus = (typeof PLATFORM_ACCOUNT_STATUSES)[number];

export const platformAdminRolesTable = usersSchema.table(
  "platform_admin_roles",
  {
    id: serial("id").primaryKey(),
    userId: varchar("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").$type<PlatformAdminRole>().notNull(),
    assignedBy: text("assigned_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("platform_admin_roles_user_unique").on(table.userId),
    unique("platform_admin_roles_email_unique").on(table.email),
    index("platform_admin_roles_role_idx").on(table.role),
    check("platform_admin_roles_role_check", sql`${table.role} in ('master_admin', 'support', 'read_only')`),
  ],
);

export const platformAdminAuditEventsTable = usersSchema.table(
  "platform_admin_audit_events",
  {
    id: serial("id").primaryKey(),
    actorId: varchar("actor_id").notNull(),
    actorEmail: text("actor_email").notNull(),
    actorRole: text("actor_role").notNull(),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id"),
    reason: text("reason").notNull(),
    changes: jsonb("changes").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("platform_admin_audit_created_idx").on(table.createdAt),
    index("platform_admin_audit_actor_idx").on(table.actorId, table.createdAt),
    index("platform_admin_audit_target_idx").on(table.targetType, table.targetId, table.createdAt),
    check("platform_admin_audit_events_reason_check", sql`length(trim(${table.reason})) >= 5`),
  ],
);

export const platformAdminAccountControlsTable = usersSchema.table(
  "platform_admin_account_controls",
  {
    userId: varchar("user_id")
      .primaryKey()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    status: text("status").$type<PlatformAccountStatus>().notNull().default("active"),
    statusReason: text("status_reason"),
    emailVerifiedOverrideAt: timestamp("email_verified_override_at", { withTimezone: true }),
    emailVerifiedOverrideBy: text("email_verified_override_by"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    recoverUntil: timestamp("recover_until", { withTimezone: true }),
    mergedIntoUserId: varchar("merged_into_user_id").references(() => usersTable.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("platform_admin_account_status_check", sql`${table.status} in ('active', 'suspended', 'banned', 'deleted', 'merged')`),
    check("platform_admin_account_merge_target_check", sql`${table.mergedIntoUserId} is null or ${table.status} = 'merged'`),
    check("platform_admin_account_recovery_window_check", sql`${table.recoverUntil} is null or (${table.deletedAt} is not null and ${table.recoverUntil} >= ${table.deletedAt})`),
    index("platform_admin_account_status_idx").on(table.status, table.updatedAt),
  ],
);

export const platformAdminAccountMergesTable = usersSchema.table(
  "platform_admin_account_merges",
  {
    id: serial("id").primaryKey(),
    sourceUserId: varchar("source_user_id").notNull(),
    sourceEmail: text("source_email").notNull(),
    targetUserId: varchar("target_user_id").notNull(),
    targetEmail: text("target_email").notNull(),
    performedBy: text("performed_by").notNull(),
    reason: text("reason").notNull(),
    membershipSnapshot: jsonb("membership_snapshot").$type<Array<{
      id: number;
      organizationId: number;
      systemUserId: number | null;
      role: string;
      isActive: boolean;
    }>>().notNull().default([]),
    mergedAt: timestamp("merged_at", { withTimezone: true }).defaultNow().notNull(),
    recoverUntil: timestamp("recover_until", { withTimezone: true }).notNull(),
    restoredAt: timestamp("restored_at", { withTimezone: true }),
  },
  (table) => [
    check("platform_admin_account_merge_not_self_check", sql`${table.sourceUserId} <> ${table.targetUserId}`),
    check("platform_admin_account_merge_reason_check", sql`length(trim(${table.reason})) >= 5`),
    index("platform_admin_account_merge_source_idx").on(table.sourceUserId, table.mergedAt),
    index("platform_admin_account_merge_target_idx").on(table.targetUserId, table.mergedAt),
  ],
);

export const platformAdminImpersonationSessionsTable = usersSchema.table(
  "platform_admin_impersonation_sessions",
  {
    id: serial("id").primaryKey(),
    actorUserId: varchar("actor_user_id").notNull(),
    actorEmail: text("actor_email").notNull(),
    actorRole: text("actor_role").$type<"master_admin" | "support">().notNull(),
    targetUserId: varchar("target_user_id").notNull(),
    targetOrganizationId: integer("target_organization_id").references(() => organizationsTable.id, { onDelete: "set null" }),
    reason: text("reason").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedReason: text("ended_reason"),
  },
  (table) => [
    check("platform_admin_impersonation_actor_role_check", sql`${table.actorRole} in ('master_admin', 'support')`),
    check("platform_admin_impersonation_reason_check", sql`length(trim(${table.reason})) >= 5`),
    index("platform_admin_impersonation_actor_idx").on(table.actorUserId, table.startedAt),
    index("platform_admin_impersonation_target_idx").on(table.targetUserId, table.startedAt),
    uniqueIndex("platform_admin_impersonation_one_active_actor_idx")
      .on(table.actorUserId)
      .where(isNull(table.endedAt)),
  ],
);
