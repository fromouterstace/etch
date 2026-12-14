import { index, serial, integer, text, boolean, timestamp } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { operationsSchema } from "./schemas";

export const movementMemosTable = operationsSchema.table(
  "movement_memos",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    entityType: text("entity_type").notNull(), // container | bundle | slab | procurement_plan
    entityId: integer("entity_id").notNull(),
    entityRef: text("entity_ref").notNull(),
    version: integer("version").notNull().default(1),
    fromDen: text("from_den").notNull(),
    toDen: text("to_den").notNull(),
    fromStage: integer("from_stage").notNull(),
    toStage: integer("to_stage").notNull(),
    eventLabel: text("event_label").notNull(),
    performedBy: text("performed_by").notNull(),
    managerApprovedBy: text("manager_approved_by"),
    isRollback: boolean("is_rollback").notNull().default(false),
    qaConfirmed: boolean("qa_confirmed").notNull().default(true),
    notes: text("notes"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("movement_memos_org_entity_idx").on(table.organizationId, table.entityType, table.entityId),
    index("movement_memos_org_created_idx").on(table.organizationId, table.createdAt),
  ],
);

export type MovementMemoRow = typeof movementMemosTable.$inferSelect;
