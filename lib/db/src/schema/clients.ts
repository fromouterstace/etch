import { pgTable, serial, integer, text, timestamp, jsonb } from "drizzle-orm/pg-core";

export const CLIENT_TAGS = [
  "architect",
  "fabricator",
  "home owner",
  "designer",
  "contractor",
  "realtor",
] as const;

export type ClientTag = (typeof CLIENT_TAGS)[number];

export const clientsTable = pgTable("clients", {
  id: serial("id").primaryKey(),
  nameKey: text("name_key").notNull().unique(),
  name: text("name").notNull(),
  email: text("email"),
  phone: text("phone"),
  tags: jsonb("tags").$type<ClientTag[]>().notNull().default([]),
  status: integer("status").notNull().default(1),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull().$onUpdate(() => new Date()),
});

export type ClientRow = typeof clientsTable.$inferSelect;
