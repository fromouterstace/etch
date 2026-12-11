import { boolean, integer, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { organizationFacilitiesTable } from "./facilities";
import { warehouseSchema } from "./schemas";

export const warehouseDensTable = warehouseSchema.table(
  "dens",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    facilityId: integer("facility_id").references(() => organizationFacilitiesTable.id, {
      onDelete: "cascade",
    }),
    whId: integer("wh_id").notNull(),
    denCode: text("den_code").notNull(),
    zoneNumber: integer("zone_number").notNull().default(0),
    bayNumber: integer("bay_number").notNull().default(0),
    denType: text("den_type").notNull().default("physical_bay"),
    stage: integer("stage"),
    label: text("label").notNull(),
    isPublicShowroom: boolean("is_public_showroom").notNull().default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [uniqueIndex("warehouse_dens_org_code_uidx").on(table.organizationId, table.denCode)],
);

export type WarehouseDenRow = typeof warehouseDensTable.$inferSelect;
export type NewWarehouseDenRow = typeof warehouseDensTable.$inferInsert;
