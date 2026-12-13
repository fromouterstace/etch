import { boolean, foreignKey, index, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { suppliersTable } from "./birthstones";
import { organizationsTable } from "./organizations";

export const supplierContactsTable = pgTable(
  "supplier_contacts",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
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
  },
  (table) => [
    index("supplier_contacts_org_supplier_idx").on(table.organizationId, table.supplierId),
    foreignKey({
      columns: [table.organizationId, table.supplierId],
      foreignColumns: [suppliersTable.organizationId, suppliersTable.id],
      name: "supplier_contacts_org_supplier_fk",
    }).onDelete("cascade"),
  ],
);

export type SupplierContactRow = typeof supplierContactsTable.$inferSelect;
export type NewSupplierContactRow = typeof supplierContactsTable.$inferInsert;
