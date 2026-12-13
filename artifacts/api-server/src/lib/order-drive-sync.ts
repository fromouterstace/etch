import { and, eq } from "drizzle-orm";
import { db, organizationsTable, tenantFilesTable } from "@workspace/db";
import { ObjectStorageService } from "./objectStorage";
import { stripImageMetadata } from "./image-metadata";
import { syncFileToGoogleDrive } from "./google-drive";
import { recordTenantStorageUsage, storageKeyFromObjectPath } from "./tenant-files";

const objectStorage = new ObjectStorageService();

async function readFileBytes(objectPath: string): Promise<{ bytes: Buffer; file: Awaited<ReturnType<ObjectStorageService["getObjectEntityFile"]>> }> {
  const file = await objectStorage.getObjectEntityFile(objectPath);
  const [bytes] = await file.download();
  return { bytes, file };
}

/**
 * Downloads an uploaded image from private Object Storage, strips EXIF/XMP/IPTC/text
 * metadata losslessly, and overwrites the stored object when metadata was removed.
 */
export async function stripStoredImageMetadata(input: {
  objectPath: string;
  contentType: string;
}): Promise<{ bytes: Buffer; sizeBytes: number; stripped: boolean }> {
  const { bytes, file } = await readFileBytes(input.objectPath);
  const { bytes: clean, stripped } = stripImageMetadata(bytes, input.contentType);
  if (stripped) {
    await file.save(clean, {
      contentType: input.contentType,
      resumable: false,
    });
  }
  return { bytes: clean, sizeBytes: clean.length, stripped };
}

/**
 * Automatically syncs a finalized tenant file to Google Drive under the canonical
 * etch folder structure: etch-tenants/tenant_<id>_<slug>/orders/<order_id>/<category>/<fileName>.
 * Non-fatal: logs and returns null if Drive is disconnected or unreachable.
 */
export async function autoSyncOrderFileToDrive(input: {
  organizationId: number;
  objectPath: string;
  originalName: string;
  mimeType: string;
  orderCode: string | null | undefined;
  category: "bundle_photos" | "documents";
  bytes?: Buffer;
  logger?: { warn: (obj: Record<string, unknown>, msg: string) => void };
}): Promise<{ fileId: string; webViewLink: string | null } | null> {
  if (process.env.NODE_ENV === "test") return null;
  const normalizedOrderCode = input.orderCode?.trim();
  if (!normalizedOrderCode) return null;

  try {
    const [org] = await db
      .select({ slug: organizationsTable.slug })
      .from(organizationsTable)
      .where(eq(organizationsTable.id, input.organizationId))
      .limit(1);
    const bytes = input.bytes ?? (await readFileBytes(input.objectPath)).bytes;
    const synced = await syncFileToGoogleDrive({
      organizationId: input.organizationId,
      orgSlug: org?.slug ?? `org-${input.organizationId}`,
      originalName: input.originalName,
      mimeType: input.mimeType,
      bytes,
      subfolders: ["orders", normalizedOrderCode, input.category],
    });

    const storageKey = storageKeyFromObjectPath(input.objectPath);
    await db
      .update(tenantFilesTable)
      .set({
        googleDriveFileId: synced.fileId,
        googleDriveWebUrl: synced.webViewLink,
        googleDriveSyncedAt: new Date(),
      })
      .where(and(eq(tenantFilesTable.organizationId, input.organizationId), eq(tenantFilesTable.storageKey, storageKey)));

    await recordTenantStorageUsage(input.organizationId, {
      egressBytesDelta: bytes.length,
      processingUnitsDelta: 1,
      requestsDelta: 1,
    });
    return synced;
  } catch (err) {
    input.logger?.warn(
      { err, organizationId: input.organizationId, orderCode: normalizedOrderCode, originalName: input.originalName },
      "Auto Google Drive sync skipped or failed",
    );
    return null;
  }
}
