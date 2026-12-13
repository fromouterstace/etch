import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { Router, type IRouter } from "express";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import {
  db,
  organizationsTable,
  tenantFilesTable,
  tenantStorageUsageTable,
} from "@workspace/db";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { ObjectNotFoundError, ObjectStorageService } from "../lib/objectStorage";
import {
  buildDownloadSecurityHeaders,
  buildTenantStorageKey,
  currentUsageMonth,
  detectMimeTypeFromBytes,
  estimateMonthlyStorageCostCents,
  PLAN_STORAGE_QUOTA_BYTES,
  recordTenantStorageUsage,
} from "../lib/tenant-files";
import { syncFileToGoogleDrive } from "../lib/google-drive";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function readStreamToBuffer(body: ReadableStream<Uint8Array>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of Readable.fromWeb(body)) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

router.get("/files", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const month = currentUsageMonth();
    const [files, [usage], [org]] = await Promise.all([
      db
        .select()
        .from(tenantFilesTable)
        .where(and(eq(tenantFilesTable.organizationId, orgId), ne(tenantFilesTable.status, "deleted")))
        .orderBy(desc(tenantFilesTable.createdAt))
        .limit(200),
      db
        .select()
        .from(tenantStorageUsageTable)
        .where(and(eq(tenantStorageUsageTable.organizationId, orgId), eq(tenantStorageUsageTable.month, month)))
        .limit(1),
      db.select({ planTier: organizationsTable.planTier, storageBucket: organizationsTable.storageBucket }).from(organizationsTable).where(eq(organizationsTable.id, orgId)).limit(1),
    ]);
    const quotaBytes = PLAN_STORAGE_QUOTA_BYTES[org?.planTier ?? "trial"] ?? PLAN_STORAGE_QUOTA_BYTES.trial;
    const stats = {
      month,
      storageBytes: usage?.storageBytes ?? 0,
      egressBytes: usage?.egressBytes ?? 0,
      requests: usage?.requests ?? 0,
      processingUnits: usage?.processingUnits ?? 0,
      quotaBytes,
      storageBucket: org?.storageBucket ?? null,
    };
    res.json({
      files,
      usage: { ...stats, estimatedCostCents: estimateMonthlyStorageCostCents(stats) },
    });
  } catch (err) {
    next(err);
  }
});

async function trySignTenantUpload(
  orgId: number,
  fileId: string,
  bucketOverride: string | null,
): Promise<{ uploadUrl: string | null; bucketName: string | null }> {
  try {
    const signed = await objectStorageService.getTenantFileUploadURL(orgId, fileId, bucketOverride);
    return { uploadUrl: signed.uploadUrl, bucketName: signed.bucketName };
  } catch {
    return { uploadUrl: null, bucketName: bucketOverride };
  }
}

function parseUploadRequestBody(body: Record<string, unknown>) {
  const originalName = typeof body.originalName === "string" ? body.originalName.trim().slice(0, 240) : "upload";
  const expectedSizeBytes = typeof body.sizeBytes === "number" && body.sizeBytes > 0 ? Math.trunc(body.sizeBytes) : 0;
  return { originalName, expectedSizeBytes };
}

router.post("/files/request-upload", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const { originalName, expectedSizeBytes } = parseUploadRequestBody((req.body ?? {}) as Record<string, unknown>);

    const [[org], [totals]] = await Promise.all([
      db.select({ planTier: organizationsTable.planTier, storageBucket: organizationsTable.storageBucket }).from(organizationsTable).where(eq(organizationsTable.id, orgId)).limit(1),
      db
        .select({ totalBytes: sql<number>`COALESCE(SUM(${tenantFilesTable.sizeBytes}), 0)::bigint` })
        .from(tenantFilesTable)
        .where(and(eq(tenantFilesTable.organizationId, orgId), ne(tenantFilesTable.status, "deleted"))),
    ]);

    const quotaBytes = PLAN_STORAGE_QUOTA_BYTES[org?.planTier ?? "trial"] ?? PLAN_STORAGE_QUOTA_BYTES.trial;
    if (quotaBytes !== null && Number(totals?.totalBytes ?? 0) + expectedSizeBytes > quotaBytes) {
      res.status(402).json({
        code: "STORAGE_QUOTA_EXCEEDED",
        error: "Organization storage quota exceeded. Upgrade your plan or remove unused files.",
      });
      return;
    }

    const fileId = randomUUID();
    const storageKey = buildTenantStorageKey(orgId, fileId);
    const { uploadUrl, bucketName } = await trySignTenantUpload(orgId, fileId, org?.storageBucket ?? null);

    const [created] = await db
      .insert(tenantFilesTable)
      .values({
        id: fileId,
        organizationId: orgId,
        storageKey,
        storageBucket: bucketName,
        originalName,
        sizeBytes: expectedSizeBytes,
        uploadedBy: req.user?.id ?? null,
        status: "pending",
      })
      .returning();

    await recordTenantStorageUsage(orgId, { requestsDelta: 1 });
    res.status(201).json({ file: created, uploadUrl });
  } catch (err) {
    next(err);
  }
});

router.post("/files/:id/finalize", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const fileId = req.params.id ?? "";
    if (!UUID_RE.test(fileId)) {
      res.status(400).json({ error: "Invalid file ID." });
      return;
    }
    const [fileRow] = await db
      .select()
      .from(tenantFilesTable)
      .where(and(eq(tenantFilesTable.id, fileId), eq(tenantFilesTable.organizationId, orgId)))
      .limit(1);
    if (!fileRow || fileRow.status === "deleted") {
      res.status(404).json({ error: "File not found." });
      return;
    }

    const objectFile = await objectStorageService.getTenantFileObject(fileRow.storageKey, fileRow.storageBucket);
    const downloadRes = await objectStorageService.downloadObject(objectFile);
    if (!downloadRes.ok || !downloadRes.body) {
      res.status(502).json({ error: "Could not read uploaded file bytes from storage." });
      return;
    }
    const bytes = await readStreamToBuffer(downloadRes.body as ReadableStream<Uint8Array>);
    const detectedMime = detectMimeTypeFromBytes(bytes);
    const checksum = createHash("sha256").update(bytes).digest("hex");

    const [updated] = await db
      .update(tenantFilesTable)
      .set({ mimeType: detectedMime, sizeBytes: bytes.length, checksum, status: "ready" })
      .where(and(eq(tenantFilesTable.id, fileId), eq(tenantFilesTable.organizationId, orgId)))
      .returning();

    await recordTenantStorageUsage(orgId, {
      storageBytesDelta: bytes.length,
      requestsDelta: 1,
      processingUnitsDelta: 1,
    });
    res.json({ file: updated });
  } catch (err) {
    if (err instanceof ObjectNotFoundError) {
      res.status(404).json({ error: "Uploaded object not found in storage." });
      return;
    }
    next(err);
  }
});

router.get("/files/:id/download", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const fileId = req.params.id ?? "";
    if (!UUID_RE.test(fileId)) {
      res.status(400).json({ error: "Invalid file ID." });
      return;
    }
    const [fileRow] = await db
      .select()
      .from(tenantFilesTable)
      .where(and(eq(tenantFilesTable.id, fileId), eq(tenantFilesTable.organizationId, orgId)))
      .limit(1);
    if (!fileRow || fileRow.status === "deleted") {
      res.status(404).json({ error: "File not found." });
      return;
    }
    const objectFile = await objectStorageService.getTenantFileObject(fileRow.storageKey, fileRow.storageBucket);
    const downloadRes = await objectStorageService.downloadObject(objectFile);
    if (!downloadRes.ok || !downloadRes.body) {
      res.status(502).json({ error: "Failed to stream file from object storage." });
      return;
    }
    const bytes = await readStreamToBuffer(downloadRes.body as ReadableStream<Uint8Array>);
    const headers = buildDownloadSecurityHeaders(fileRow.mimeType, fileRow.originalName);
    for (const [key, value] of Object.entries(headers)) {
      res.setHeader(key, value);
    }
    res.setHeader("Content-Length", String(bytes.length));
    await recordTenantStorageUsage(orgId, { egressBytesDelta: bytes.length, requestsDelta: 1 });
    res.send(bytes);
  } catch (err) {
    if (err instanceof ObjectNotFoundError) {
      res.status(404).json({ error: "File object not found in storage." });
      return;
    }
    next(err);
  }
});

router.post("/files/:id/sync-drive", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const fileId = req.params.id ?? "";
    if (!UUID_RE.test(fileId)) {
      res.status(400).json({ error: "Invalid file ID." });
      return;
    }
    const [[fileRow], [org]] = await Promise.all([
      db.select().from(tenantFilesTable).where(and(eq(tenantFilesTable.id, fileId), eq(tenantFilesTable.organizationId, orgId))).limit(1),
      db.select({ slug: organizationsTable.slug }).from(organizationsTable).where(eq(organizationsTable.id, orgId)).limit(1),
    ]);
    if (!fileRow || fileRow.status === "deleted") {
      res.status(404).json({ error: "File not found." });
      return;
    }
    const objectFile = await objectStorageService.getTenantFileObject(fileRow.storageKey, fileRow.storageBucket);
    const downloadRes = await objectStorageService.downloadObject(objectFile);
    if (!downloadRes.ok || !downloadRes.body) {
      res.status(502).json({ error: "Could not read file bytes for Google Drive sync." });
      return;
    }
    const bytes = await readStreamToBuffer(downloadRes.body as ReadableStream<Uint8Array>);
    const synced = await syncFileToGoogleDrive({
      organizationId: orgId,
      orgSlug: org?.slug ?? `org-${orgId}`,
      originalName: fileRow.originalName ?? fileRow.id,
      mimeType: fileRow.mimeType ?? "application/octet-stream",
      bytes,
    });
    const [updated] = await db
      .update(tenantFilesTable)
      .set({
        googleDriveFileId: synced.fileId,
        googleDriveWebUrl: synced.webViewLink,
        googleDriveSyncedAt: new Date(),
      })
      .where(and(eq(tenantFilesTable.id, fileId), eq(tenantFilesTable.organizationId, orgId)))
      .returning();

    await recordTenantStorageUsage(orgId, { egressBytesDelta: bytes.length, processingUnitsDelta: 1, requestsDelta: 1 });
    res.json({ file: updated });
  } catch (err) {
    next(err);
  }
});

router.delete("/files/:id", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const fileId = req.params.id ?? "";
    if (!UUID_RE.test(fileId)) {
      res.status(400).json({ error: "Invalid file ID." });
      return;
    }
    const [existing] = await db
      .select()
      .from(tenantFilesTable)
      .where(and(eq(tenantFilesTable.id, fileId), eq(tenantFilesTable.organizationId, orgId)))
      .limit(1);
    if (!existing || existing.status === "deleted") {
      res.status(404).json({ error: "File not found." });
      return;
    }
    const [deleted] = await db
      .update(tenantFilesTable)
      .set({ status: "deleted", deletedAt: new Date() })
      .where(and(eq(tenantFilesTable.id, fileId), eq(tenantFilesTable.organizationId, orgId)))
      .returning();
    await recordTenantStorageUsage(orgId, { storageBytesDelta: -existing.sizeBytes, requestsDelta: 1 });
    res.json({ file: deleted });
  } catch (err) {
    next(err);
  }
});

export default router;
