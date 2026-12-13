import { sql } from "drizzle-orm";
import { db, tenantStorageUsageTable } from "@workspace/db";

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
