import {
  foreignKey,
  index,
  integer,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { bundlesTable } from "./inventory";
import { organizationsTable } from "./organizations";
import { inventorySchema } from "./schemas";

export const bundlePhotosTable = inventorySchema.table(
  "bundle_photos",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id, { onDelete: "cascade" }),
    bundleId: integer("bundle_id")
      .notNull()
      .references(() => bundlesTable.id, { onDelete: "cascade" }),
    objectPath: text("object_path").notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    size: integer("size").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("bundle_photos_org_bundle_idx").on(table.organizationId, table.bundleId),
    uniqueIndex("bundle_photos_org_path_uidx").on(table.organizationId, table.objectPath),
    foreignKey({
      columns: [table.organizationId, table.bundleId],
      foreignColumns: [bundlesTable.organizationId, bundlesTable.id],
      name: "bundle_photos_org_bundle_fk",
    }).onDelete("cascade"),
  ],
);

export type BundlePhotoRow = typeof bundlePhotosTable.$inferSelect;
export type NewBundlePhotoRow = typeof bundlePhotosTable.$inferInsert;
