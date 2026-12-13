import { and, eq, ne, sql } from "drizzle-orm";
import { db, organizationsTable, tenantFilesTable, tenantStorageUsageTable } from "@workspace/db";

const BYTES_PER_GB = 1024 ** 3;

export const PLAN_STORAGE_QUOTA_BYTES: Record<string, number | null> = {
  trial: 1 * BYTES_PER_GB,       // 1 GB
  starter: 25 * BYTES_PER_GB,    // 25 GB
  pro: 250 * BYTES_PER_GB,       // 250 GB
  enterprise: null,              // Unlimited
};

/**
 * Standard cloud object-storage unit rates used for internal per-tenant cost attribution
 * in the Master Admin console (cents per unit).
 */
export const STORAGE_COST_RATES = {
  storageCentsPerGbMonth: 2.0,     // $0.020 / GB-month
  egressCentsPerGb: 12.0,          // $0.120 / GB downloaded
  requestCentsPer10k: 0.5,         // $0.005 / 10,000 requests
  processingCentsPerUnit: 0.1,     // $0.001 / scan, thumbnail, OCR, or Drive sync unit
} as const;

export function buildTenantStorageKey(organizationId: number, fileId: string): string {
  return `tenants/${organizationId}/${fileId}`;
}

export function storageKeyFromObjectPath(objectPath: string): string {
  return objectPath.replace(/^\/objects\//, "");
}

export function isCanonicalTenantUploadPath(objectPath: string, organizationId: number): boolean {
  const canonical = new RegExp(`^/objects/tenants/${organizationId}/[a-f0-9-]{36}$`, "i");
  const legacyOrg = new RegExp(`^/objects/orgs/${organizationId}/uploads/[a-f0-9-]{36}$`, "i");
  if (canonical.test(objectPath) || legacyOrg.test(objectPath)) return true;
  if (organizationId === 1 && /^\/objects\/uploads\/[a-f0-9-]{36}$/i.test(objectPath)) return true;
  return false;
}

export async function assertWithinTenantStorageQuota(
  organizationId: number,
  incomingBytes: number,
): Promise<{ allowed: true; storageBucket: string | null } | { allowed: false; error: string }> {
  const [[org], [totals]] = await Promise.all([
    db
      .select({ planTier: organizationsTable.planTier, storageBucket: organizationsTable.storageBucket })
      .from(organizationsTable)
      .where(eq(organizationsTable.id, organizationId))
      .limit(1),
    db
      .select({ totalBytes: sql<number>`COALESCE(SUM(${tenantFilesTable.sizeBytes}), 0)::bigint` })
      .from(tenantFilesTable)
      .where(and(eq(tenantFilesTable.organizationId, organizationId), ne(tenantFilesTable.status, "deleted"))),
  ]);
  const quotaBytes = PLAN_STORAGE_QUOTA_BYTES[org?.planTier ?? "trial"] ?? PLAN_STORAGE_QUOTA_BYTES.trial;
  if (quotaBytes !== null && Number(totals?.totalBytes ?? 0) + Math.max(0, incomingBytes) > quotaBytes) {
    return {
      allowed: false,
      error: "Organization storage quota exceeded. Upgrade your plan or remove unused files.",
    };
  }
  return { allowed: true, storageBucket: org?.storageBucket ?? null };
}

export async function registerPendingTenantFile(input: {
  id: string;
  organizationId: number;
  storageKey: string;
  storageBucket: string | null;
  originalName: string | null;
  sizeBytes: number;
  uploadedBy?: string | null;
}): Promise<void> {
  await db
    .insert(tenantFilesTable)
    .values({
      id: input.id,
      organizationId: input.organizationId,
      storageKey: input.storageKey,
      storageBucket: input.storageBucket,
      originalName: input.originalName,
      sizeBytes: Math.max(0, Math.trunc(input.sizeBytes)),
      uploadedBy: input.uploadedBy ?? null,
      status: "pending",
    })
    .onConflictDoNothing();
  await recordTenantStorageUsage(input.organizationId, { requestsDelta: 1 });
}

export async function finalizeTenantFileByObjectPath(input: {
  organizationId: number;
  objectPath: string;
  originalName?: string | null;
  mimeType?: string | null;
  sizeBytes: number;
  checksum?: string | null;
  uploadedBy?: string | null;
}): Promise<void> {
  const storageKey = storageKeyFromObjectPath(input.objectPath);
  const size = Math.max(0, Math.trunc(input.sizeBytes));
  const [existing] = await db
    .select({ id: tenantFilesTable.id, status: tenantFilesTable.status, sizeBytes: tenantFilesTable.sizeBytes })
    .from(tenantFilesTable)
    .where(and(eq(tenantFilesTable.organizationId, input.organizationId), eq(tenantFilesTable.storageKey, storageKey)))
    .limit(1);

  if (existing) {
    const alreadyCounted = existing.status === "ready" ? existing.sizeBytes : 0;
    await db
      .update(tenantFilesTable)
      .set({
        originalName: input.originalName ?? undefined,
        mimeType: input.mimeType ?? undefined,
        sizeBytes: size,
        checksum: input.checksum ?? undefined,
        status: "ready",
      })
      .where(and(eq(tenantFilesTable.id, existing.id), eq(tenantFilesTable.organizationId, input.organizationId)));
    await recordTenantStorageUsage(input.organizationId, {
      storageBytesDelta: size - alreadyCounted,
      processingUnitsDelta: 1,
    });
    return;
  }

  await db
    .insert(tenantFilesTable)
    .values({
      organizationId: input.organizationId,
      storageKey,
      originalName: input.originalName ?? null,
      mimeType: input.mimeType ?? null,
      sizeBytes: size,
      checksum: input.checksum ?? null,
      uploadedBy: input.uploadedBy ?? null,
      status: "ready",
    })
    .onConflictDoNothing();
  await recordTenantStorageUsage(input.organizationId, {
    storageBytesDelta: size,
    processingUnitsDelta: 1,
  });
}

export async function softDeleteTenantFileByObjectPath(
  organizationId: number,
  objectPath: string,
  fallbackSizeBytes = 0,
): Promise<void> {
  const storageKey = storageKeyFromObjectPath(objectPath);
  const [existing] = await db
    .select({ id: tenantFilesTable.id, sizeBytes: tenantFilesTable.sizeBytes, status: tenantFilesTable.status })
    .from(tenantFilesTable)
    .where(and(eq(tenantFilesTable.organizationId, organizationId), eq(tenantFilesTable.storageKey, storageKey)))
    .limit(1);
  if (existing && existing.status !== "deleted") {
    await db
      .update(tenantFilesTable)
      .set({ status: "deleted", deletedAt: new Date() })
      .where(and(eq(tenantFilesTable.id, existing.id), eq(tenantFilesTable.organizationId, organizationId)));
    await recordTenantStorageUsage(organizationId, {
      storageBytesDelta: -existing.sizeBytes,
      requestsDelta: 1,
    });
  } else if (!existing && fallbackSizeBytes > 0) {
    await recordTenantStorageUsage(organizationId, {
      storageBytesDelta: -Math.trunc(fallbackSizeBytes),
      requestsDelta: 1,
    });
  }
}

export function currentUsageMonth(date: Date = new Date()): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${yyyy}-${mm}`;
}

const MAGIC_PREFIXES: Array<{ mime: string; match: (buf: Buffer) => boolean }> = [
  { mime: "application/pdf", match: (b) => b.length >= 5 && b.subarray(0, 5).toString("ascii") === "%PDF-" },
  { mime: "image/png", match: (b) => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { mime: "image/jpeg", match: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/gif", match: (b) => b.length >= 6 && /^GIF8[79]a$/.test(b.subarray(0, 6).toString("ascii")) },
  {
    mime: "image/webp",
    match: (b) => b.length >= 12 && b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP",
  },
  { mime: "application/zip", match: (b) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05) },
];

function detectTextMime(buf: Buffer): string {
  const headText = buf.subarray(0, 512).toString("utf8").trimStart().toLowerCase();
  if (headText.startsWith("<svg") || headText.includes("<svg ")) return "image/svg+xml";
  if (headText.startsWith("<!doctype html") || headText.startsWith("<html") || headText.includes("<script")) {
    return "text/html";
  }
  if (buf.length > 0 && !buf.subarray(0, Math.min(buf.length, 512)).includes(0x00)) {
    return "text/plain";
  }
  return "application/octet-stream";
}

/**
 * Detects MIME type strictly from file magic bytes — never trusts browser Content-Type.
 */
export function detectMimeTypeFromBytes(buf: Buffer): string {
  const binaryMatch = MAGIC_PREFIXES.find((rule) => rule.match(buf));
  if (binaryMatch) return binaryMatch.mime;
  return detectTextMime(buf);
}

const FORBIDDEN_INLINE_MIMES = new Set([
  "text/html",
  "image/svg+xml",
  "application/xhtml+xml",
  "application/javascript",
  "text/javascript",
]);

export function isInlineDisplayForbidden(mimeType: string | null | undefined): boolean {
  if (!mimeType) return true;
  return FORBIDDEN_INLINE_MIMES.has(mimeType.trim().toLowerCase());
}

export function buildDownloadSecurityHeaders(
  mimeType: string | null | undefined,
  originalName: string | null | undefined,
): Record<string, string> {
  const safeName = (originalName ?? "download")
    .replace(/[\r\n"\\/]/g, "_")
    .slice(0, 120);
  const safeMime =
    !mimeType || isInlineDisplayForbidden(mimeType)
      ? "application/octet-stream"
      : mimeType;
  return {
    "Content-Type": safeMime,
    "Content-Disposition": `attachment; filename="${safeName}"`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  };
}

export interface StorageCostBreakdownCents {
  storageCents: number;
  egressCents: number;
  requestCents: number;
  processingCents: number;
  totalCents: number;
}

export function estimateMonthlyStorageCostCents(usage: {
  storageBytes: number;
  egressBytes: number;
  requests: number;
  processingUnits: number;
}): StorageCostBreakdownCents {
  const storageGb = Math.max(0, usage.storageBytes) / BYTES_PER_GB;
  const egressGb = Math.max(0, usage.egressBytes) / BYTES_PER_GB;
  const storageCents = Math.round(storageGb * STORAGE_COST_RATES.storageCentsPerGbMonth);
  const egressCents = Math.round(egressGb * STORAGE_COST_RATES.egressCentsPerGb);
  const requestCents = Math.round((Math.max(0, usage.requests) / 10_000) * STORAGE_COST_RATES.requestCentsPer10k);
  const processingCents = Math.round(Math.max(0, usage.processingUnits) * STORAGE_COST_RATES.processingCentsPerUnit);
  return {
    storageCents,
    egressCents,
    requestCents,
    processingCents,
    totalCents: storageCents + egressCents + requestCents + processingCents,
  };
}

export async function recordTenantStorageUsage(
  organizationId: number,
  delta: {
    storageBytesDelta?: number;
    egressBytesDelta?: number;
    requestsDelta?: number;
    processingUnitsDelta?: number;
  },
  month: string = currentUsageMonth(),
): Promise<void> {
  const storageDelta = Math.trunc(delta.storageBytesDelta ?? 0);
  const egressDelta = Math.max(0, Math.trunc(delta.egressBytesDelta ?? 0));
  const reqDelta = Math.max(0, Math.trunc(delta.requestsDelta ?? 0));
  const procDelta = Math.max(0, Math.trunc(delta.processingUnitsDelta ?? 0));

  await db
    .insert(tenantStorageUsageTable)
    .values({
      organizationId,
      month,
      storageBytes: Math.max(0, storageDelta),
      egressBytes: egressDelta,
      requests: reqDelta,
      processingUnits: procDelta,
    })
    .onConflictDoUpdate({
      target: [tenantStorageUsageTable.organizationId, tenantStorageUsageTable.month],
      set: {
        storageBytes: sql`GREATEST(0, ${tenantStorageUsageTable.storageBytes} + ${storageDelta})`,
        egressBytes: sql`${tenantStorageUsageTable.egressBytes} + ${egressDelta}`,
        requests: sql`${tenantStorageUsageTable.requests} + ${reqDelta}`,
        processingUnits: sql`${tenantStorageUsageTable.processingUnits} + ${procDelta}`,
        updatedAt: new Date(),
      },
    });
}
