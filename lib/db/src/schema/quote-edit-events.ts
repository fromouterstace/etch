import {
  foreignKey,
  index,
  integer,
  jsonb,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { salesSchema } from "./schemas";
import { salesQuotesTable } from "./quotes";

export const quoteEditEventsTable = salesSchema.table(
  "quote_edit_events",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    quoteId: integer("quote_id").notNull(),
    actorUserId: text("actor_user_id").notNull(),
    actorUserCode: text("actor_user_code").notNull(),
    reason: text("reason").notNull(),
    beforeState: jsonb("before_state").$type<Record<string, unknown>>().notNull(),
    afterState: jsonb("after_state").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("quote_edit_events_org_quote_created_idx").on(
      table.organizationId,
      table.quoteId,
      table.createdAt,
    ),
    foreignKey({
      columns: [table.organizationId, table.quoteId],
      foreignColumns: [salesQuotesTable.organizationId, salesQuotesTable.id],
      name: "quote_edit_events_org_quote_fk",
    }).onDelete("restrict"),
  ],
);

export type QuoteEditEventRow = typeof quoteEditEventsTable.$inferSelect;
