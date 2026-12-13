import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organizationsTable } from "./organizations";
import { tenantsSchema } from "./schemas";

export const TENANT_FILE_STATUSES = ["pending", "scanned", "ready", "deleted"] as const;
export type TenantFileStatus = (typeof TENANT_FILE_STATUSES)[number];

/**
 * Canonical per-tenant file registry (`tenants.files`).
 * Physical objects live in object storage under `tenants/{organization_id}/{id}`
 * (or a dedicated enterprise bucket via `tenants.organizations.storage_bucket`),
 * with optional Google Drive mirror metadata.
 */
export const tenantFilesTable = tenantsSchema.table(
  "files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    storageKey: text("storage_key").notNull(), // tenants/{organization_id}/{id}
    storageBucket: text("storage_bucket"),
    originalName: text("original_name"),
    mimeType: text("mime_type"), // detected from magic bytes, never trusted from browser
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull().default(0),
    checksum: text("checksum"), // SHA-256 hex
    uploadedBy: text("uploaded_by"),
    status: text("status").$type<TenantFileStatus>().notNull().default("pending"), // pending | scanned | ready | deleted
    googleDriveFileId: text("google_drive_file_id"),
    googleDriveWebUrl: text("google_drive_web_url"),
    googleDriveSyncedAt: timestamp("google_drive_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("tenant_files_org_storage_key_uidx").on(table.organizationId, table.storageKey),
    index("tenant_files_org_status_created_idx").on(table.organizationId, table.status, table.createdAt),
    check("tenant_files_status_chk", sql`${table.status} IN ('pending', 'scanned', 'ready', 'deleted')`),
    check("tenant_files_size_nonneg_chk", sql`${table.sizeBytes} >= 0`),
  ],
);

/**
 * Monthly per-tenant storage & egress usage ledger (`tenants.tenant_storage_usage`)
 * for cost attribution in the Master Admin console.
 */
export const tenantStorageUsageTable = tenantsSchema.table(
  "tenant_storage_usage",
  {
    id: serial("id").primaryKey(),
    organizationId: integer("organization_id")
      .notNull()
      .references(() => organizationsTable.id),
    month: text("month").notNull(), // YYYY-MM
    storageBytes: bigint("storage_bytes", { mode: "number" }).notNull().default(0),
    egressBytes: bigint("egress_bytes", { mode: "number" }).notNull().default(0),
    requests: integer("requests").notNull().default(0),
    processingUnits: integer("processing_units").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("tenant_storage_usage_org_month_uidx").on(table.organizationId, table.month),
    check(
      "tenant_storage_usage_nonneg_chk",
      sql`${table.storageBytes} >= 0 AND ${table.egressBytes} >= 0 AND ${table.requests} >= 0 AND ${table.processingUnits} >= 0`,
    ),
  ],
);

export type TenantFileRow = typeof tenantFilesTable.$inferSelect;
export type TenantStorageUsageRow = typeof tenantStorageUsageTable.$inferSelect;
