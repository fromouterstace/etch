import {
  boolean,
  index,
  integer,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";
import { usersTable } from "./auth";
import { systemUsersTable } from "./governance";
import { organizationsTable, type OrganizationRole } from "./organizations";
import { tenantsSchema } from "./schemas";

export const organizationMembershipsTable = tenantsSchema.table(
  "organization_memberships",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    userId: varchar("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    systemUserId: integer("system_user_id").references(() => systemUsersTable.id, {
      onDelete: "set null",
    }),
    role: text("role").$type<OrganizationRole>().notNull().default("member"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("org_memberships_org_user_unique").on(table.organizationId, table.userId),
    index("org_memberships_user_active_idx").on(table.userId, table.isActive),
  ],
);

export type OrganizationMembershipRow = typeof organizationMembershipsTable.$inferSelect;
