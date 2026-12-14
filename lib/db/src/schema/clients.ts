import { foreignKey, index, serial, integer, text, timestamp, jsonb, unique, uniqueIndex } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { communitySchema } from "./schemas";

export const CLIENT_TAGS = [
  "architect",
  "fabricator",
  "home owner",
  "designer",
  "contractor",
  "realtor",
] as const;

export type ClientTag = (typeof CLIENT_TAGS)[number];

export const clientsTable = communitySchema.table(
  "clients",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    nameKey: text("name_key").notNull(),
    name: text("name").notNull(),
    email: text("email"),
    phone: text("phone"),
    tags: jsonb("tags").$type<ClientTag[]>().notNull().default([]),
    status: integer("status").notNull().default(1),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull().$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("clients_org_name_key_unique").on(table.organizationId, table.nameKey),
    unique("clients_org_id_uq").on(table.organizationId, table.id),
  ],
);

export type ClientRow = typeof clientsTable.$inferSelect;

export const shipToContactsTable = communitySchema.table(
  "ship_to_contacts",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    clientId: integer("client_id").references(() => clientsTable.id),
    name: text("name").notNull(),
    company: text("company").notNull(),
    email: text("email").notNull(),
    phone: text("phone").notNull(),
    address: text("address"),
    status: integer("status").notNull().default(1),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull().$onUpdate(() => new Date()),
  },
  (table) => [
    unique("ship_to_contacts_org_id_uq").on(table.organizationId, table.id),
    index("ship_to_contacts_org_client_idx").on(table.organizationId, table.clientId),
    foreignKey({
      columns: [table.organizationId, table.clientId],
      foreignColumns: [clientsTable.organizationId, clientsTable.id],
      name: "ship_to_contacts_org_client_fk",
    }),
  ],
);

export type ShipToContactRow = typeof shipToContactsTable.$inferSelect;
export type NewShipToContactRow = typeof shipToContactsTable.$inferInsert;
