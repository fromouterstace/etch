import { pgTable, serial, integer, text, boolean, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";

export const organizationFacilitiesTable = pgTable(
  "organization_facilities",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    whId: integer("wh_id").notNull(), // 1 = staging/port warehouse, 2 = showroom/main yard
    code: text("code").notNull(), // e.g. "HOU", "TCF"
    name: text("name").notNull(), // e.g. "Houston Port Warehouse", "TCF Dallas Showroom"
    zoneCount: integer("zone_count").notNull().default(10),
    baysPerZone: integer("bays_per_zone").notNull().default(10),
    isShowroom: boolean("is_showroom").notNull().default(false),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("organization_facilities_org_wh_uidx").on(table.organizationId, table.whId),
  ],
);

export type OrganizationFacilityRow = typeof organizationFacilitiesTable.$inferSelect;
export type InsertOrganizationFacility = typeof organizationFacilitiesTable.$inferInsert;
