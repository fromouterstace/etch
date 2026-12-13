import { sql } from "drizzle-orm";
import {
  check,
  index,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
  varchar,
} from "drizzle-orm/pg-core";
import { usersTable } from "./auth";

export const PLATFORM_ADMIN_ROLES = ["super_admin", "support", "read_only"] as const;
export type PlatformAdminRole = (typeof PLATFORM_ADMIN_ROLES)[number];

export const platformAdminRolesTable = pgTable(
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
    check("platform_admin_roles_role_check", sql`${table.role} in ('super_admin', 'support', 'read_only')`),
  ],
);

export const platformAdminAuditEventsTable = pgTable(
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
