import { serial, integer, text, timestamp, index } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { tenantsSchema } from "./schemas";

export const organizationInvitationsTable = tenantsSchema.table(
  "organization_invitations",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    email: text("email").notNull(),
    role: text("role").notNull().default("member"), // admin | manager | member
    team: text("team").notNull().default("SALES"), // SALES | WAREHOUSE | FINANCE | EXEC
    seatRole: text("seat_role").notNull().default("REP"), // DIR | LDR | REP
    tokenHash: text("token_hash").notNull().unique(),
    invitedByUserId: text("invited_by_user_id"),
    invitedByName: text("invited_by_name"),
    status: text("status").notNull().default("pending"), // pending | accepted | revoked
    expiresAt: timestamp("expires_at").notNull(),
    acceptedAt: timestamp("accepted_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("organization_invitations_org_status_idx").on(table.organizationId, table.status),
    index("organization_invitations_email_idx").on(table.email),
  ],
);

export type OrganizationInvitationRow = typeof organizationInvitationsTable.$inferSelect;
export type InsertOrganizationInvitation = typeof organizationInvitationsTable.$inferInsert;
