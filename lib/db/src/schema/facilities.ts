import { serial, integer, text, boolean, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { warehouseSchema } from "./schemas";

export const organizationFacilitiesTable = warehouseSchema.table(
  "organization_facilities",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .default(1)
      .references(() => organizationsTable.id),
    whId: integer("wh_id").notNull(), // 1 = nonpublic warehouse (bundles + nested slabs), 2 = public retail storefront (slabs)
    siteKey: text("site_key").notNull().default("1"), // "1" or "1A"/"1B"/"1C"... for warehouses; "2" or "2A"/"2B"/"2C"... for storefronts
    sortOrder: integer("sort_order").notNull().default(0),
    code: text("code").notNull(), // e.g. "HOU", "TCF"
    name: text("name").notNull(), // e.g. "Houston Port Warehouse", "TCF Dallas Showroom"
    zoneCount: integer("zone_count").notNull().default(10),
    baysPerZone: integer("bays_per_zone").notNull().default(10),
    isShowroom: boolean("is_showroom").notNull().default(false),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("organization_facilities_org_site_key_uidx").on(table.organizationId, table.siteKey),
  ],
);

export type OrganizationFacilityRow = typeof organizationFacilitiesTable.$inferSelect;
export type InsertOrganizationFacility = typeof organizationFacilitiesTable.$inferInsert;
