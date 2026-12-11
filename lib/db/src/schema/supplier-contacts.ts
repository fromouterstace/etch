import { boolean, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { suppliersTable } from "./birthstones";
import { organizationsTable } from "./organizations";

export const supplierContactsTable = pgTable("supplier_contacts", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id").references(() => organizationsTable.id),
  supplierId: integer("supplier_id")
    .notNull()
    .references(() => suppliersTable.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  title: text("title"),
  email: text("email"),
  phone: text("phone"),
  isPrimary: boolean("is_primary").notNull().default(false),
  status: integer("status").notNull().default(1),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type SupplierContactRow = typeof supplierContactsTable.$inferSelect;
export type NewSupplierContactRow = typeof supplierContactsTable.$inferInsert;
