import { Router, type IRouter } from "express";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { getOrCreateOrganizationFacilities } from "../lib/facilities";
import { checkAiIngestQuota, recordUsageEvent } from "../lib/usageQuotas";
import { listMaterialCatalogByOrderRowIds } from "../lib/material-catalog";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";
import { and, eq, inArray } from "drizzle-orm";
import { callClaudeForTenant, type ClaudeMessageParams } from "../lib/tenant-claude";
import { finalizeTenantFileByObjectPath, isCanonicalTenantUploadPath } from "../lib/tenant-files";
import { autoSyncOrderFileToDrive } from "../lib/order-drive-sync";
import {
  db,
  birthstonesTable,
  bundlesTable,
  containersTable,
  movementMemosTable,
  slabsTable,
  slabCostLedgerTable,
  supplierInvoicesTable,
  supplierInvoiceItemsTable,
  supplierPackingListItemsTable,
  supplierPackingListsTable,
} from "@workspace/db";
import {
  CommitSupplierPackingListBody,
  CommitSupplierPackingListResponse,
  IngestSupplierPackingListBody,
  IngestSupplierPackingListResponse,
} from "@workspace/api-zod";
import { ObjectStorageService } from "../lib/objectStorage";
import { getStageDef, resolveDenForStage } from "../lib/nqt-standards";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();
const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
const ALLOWED_DOCUMENT_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "text/plain",
  "text/csv",
]);

type ExpectedMaterial = {
  materialOrderCode: string;
  materialDescription: string;
  bundleCount: number;
  slabCount: number;
  bundles: Array<{
    id: number;
    bundleSeq: number;
    qbrBundleId: string;
    supplierBundleCode: string | null;
    supplierBlockCode: string | null;
    slabs: Array<{
      id: number;
      slabSeq: number;
      qbrSlabId: string;
      bundleId: number;
    }>;
  }>;
};

type SignedAnalysisPayload = {
  organizationId: number;
  supplierInvoiceId: number;
  fileSha256: string;
  resultSha256: string;
  structureSha256?: string;
  expiresAt: number;
};

function hashPackingListStructure(result: Record<string, unknown>): string {
  const rawSlabs = Array.isArray(result["slabItems"]) ? (result["slabItems"] as Record<string, unknown>[]) : [];
  const structure = {
    supplierInvoiceId: result["supplierInvoiceId"],
    invoiceNumber: result["invoiceNumber"],
    containerNumber: result["containerNumber"],
    expectedTotals: result["expectedTotals"],
    reportedTotals: result["reportedTotals"],
    slabIds: rawSlabs
      .map((s) => ({
        rowNumber: s["rowNumber"],
        bundleId: s["bundleId"],
        bundleQbrId: s["bundleQbrId"],
        slabId: s["slabId"],
        slabQbrId: s["slabQbrId"],
        materialOrderCode: s["materialOrderCode"],
      }))
      .sort((a, b) => Number(a.rowNumber ?? 0) - Number(b.rowNumber ?? 0)),
  };
  return hashJson(structure);
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, canonicalize(nested)]),
    );
  }
  return value;
}

export function hashJson(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(canonicalize(value))).digest("hex");
}

export function signAnalysis(payload: SignedAnalysisPayload): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("Server cannot sign packing-list analysis without SESSION_SECRET.");
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", secret).update(encodedPayload).digest("base64url");
  return `${encodedPayload}.${signature}`;
}

export function verifyAnalysis(
  token: string,
  organizationId: number,
  supplierInvoiceId: number,
  result: Record<string, unknown>,
): SignedAnalysisPayload | null {
  try {
    const secret = process.env.SESSION_SECRET;
    if (!secret) return null;
    const [encodedPayload, signature, extra] = token.split(".");
    if (!encodedPayload || !signature || extra) return null;
    const expectedSignature = createHmac("sha256", secret).update(encodedPayload).digest();
    const actualSignature = Buffer.from(signature, "base64url");
    if (
      actualSignature.length !== expectedSignature.length ||
      !timingSafeEqual(actualSignature, expectedSignature)
    ) {
      return null;
    }

    const payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8")) as SignedAnalysisPayload;
    const { analysisToken: _analysisToken, ...resultWithoutToken } = result;
    const exactMatch = payload.resultSha256 === hashJson(resultWithoutToken);
    const structureMatch =
      typeof payload.structureSha256 === "string" &&
      payload.structureSha256 === hashPackingListStructure(resultWithoutToken);
    if (
      payload.organizationId !== organizationId ||
      payload.supplierInvoiceId !== supplierInvoiceId ||
      payload.expiresAt < Date.now() ||
      (!exactMatch && !structureMatch)
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

async function getStoredDocumentDigest(objectPath: string): Promise<{ sha256: string; size: number }> {
  const objectFile = await objectStorageService.getObjectEntityFile(objectPath);
  const response = await objectStorageService.downloadObject(objectFile);
  if (response.status < 200 || response.status >= 300 || !response.body) {
    throw new Error("Could not read the uploaded packing-list document.");
  }
  const chunks: Buffer[] = [];
  for await (const chunk of Readable.fromWeb(response.body as ReadableStream<Uint8Array>)) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const bytes = Buffer.concat(chunks);
  return {
    sha256: createHash("sha256").update(bytes).digest("hex"),
    size: bytes.length,
  };
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1]!.trim() : trimmed;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace <= firstBrace) {
    throw new Error("Claude did not return a valid JSON object.");
  }
  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
}

function inferMimeType(fileName: string, rawMime: string): string {
  const normalized = rawMime.trim().toLowerCase();
  if (normalized === "image/jpg") return "image/jpeg";
  if (ALLOWED_DOCUMENT_TYPES.has(normalized)) return normalized;
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".txt")) return "text/plain";
  return normalized;
}

function normalizeIdentifier(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function parseCount(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

function parseDecimal(value: unknown): number | null {
  if (value == null || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  let str = String(value).trim();
  if (!str) return null;
  // Handle European formatting like "1.234,56" or "130,31"
  if (str.includes(",") && str.includes(".")) {
    str = str.replace(/\./g, "").replace(",", ".");
  } else if (str.includes(",")) {
    str = str.replace(",", ".");
  }
  const parsed = Number(str);
  return Number.isFinite(parsed) ? parsed : null;
}

async function loadInvoiceMaterials(supplierInvoiceId: number, orgId: number) {
  const [invoice] = await db
    .select()
    .from(supplierInvoicesTable)
    .where(and(eq(supplierInvoicesTable.id, supplierInvoiceId), eq(supplierInvoicesTable.organizationId, orgId)));
  if (!invoice) return null;

  const materials = await db
    .select()
    .from(containersTable)
    .where(and(
      eq(containersTable.organizationId, orgId),
      eq(containersTable.supplierInvoiceId, supplierInvoiceId),
      eq(containersTable.status, 1),
    ));
  const [birthstones, bundles, slabs] = await Promise.all([
    db.select().from(birthstonesTable).where(eq(birthstonesTable.organizationId, orgId)),
    db.select().from(bundlesTable).where(and(eq(bundlesTable.organizationId, orgId), eq(bundlesTable.status, 1))),
    db.select().from(slabsTable).where(and(eq(slabsTable.organizationId, orgId), eq(slabsTable.status, 1))),
  ]);
  const birthstoneById = new Map(birthstones.map((stone) => [stone.id, stone]));
  const slabsByBundle = new Map<number, typeof slabs>();
  for (const slab of slabs) {
    const nested = slabsByBundle.get(slab.bundleId) ?? [];
    nested.push(slab);
    slabsByBundle.set(slab.bundleId, nested);
  }
  const expectedMaterials: ExpectedMaterial[] = materials.map((material) => {
    const stone = birthstoneById.get(material.birthstoneId);
    const materialBundles = bundles
      .filter((bundle) => bundle.containerId === material.id)
      .sort((left, right) => left.bundleSeq - right.bundleSeq)
      .map((bundle) => ({
        id: bundle.id,
        bundleSeq: bundle.bundleSeq,
        qbrBundleId: bundle.qbrBundleId,
        supplierBundleCode: bundle.supplierBundleCode,
        supplierBlockCode: bundle.supplierBlockCode,
        slabs: (slabsByBundle.get(bundle.id) ?? [])
          .slice()
          .sort((left, right) => left.slabSeq - right.slabSeq)
          .map((slab) => ({
            id: slab.id,
            slabSeq: slab.slabSeq,
            qbrSlabId: slab.qbrSlabId,
            bundleId: slab.bundleId,
          })),
      }));
    return {
      materialOrderCode: material.qbrContainerId,
      materialDescription: stone
        ? `${stone.stoneSpeciesName} ${stone.stoneFinishName} (${stone.stoneClassName})`
        : material.qbrContainerId,
      bundleCount: materialBundles.length,
      slabCount: materialBundles.reduce((sum, bundle) => sum + bundle.slabs.length, 0),
      bundles: materialBundles,
    };
  });

  return { invoice, materials, expectedMaterials };
}

type ParsedPackingListRow = {
  rowNumber: number;
  supplierSlabNumber: string | null;
  materialOrderCode: string;
  supplierBundleCode: string;
  supplierBlockCode: string | null;
  productDescription: string;
  slabWidth: number | null;
  slabHeight: number | null;
  slabCm: number | null;
  slabSqft: number | null;
  slabSqm: number | null;
  slabQuantity: number | null;
  slabNetKg: number | null;
  slabGrossKg: number | null;
};

type AssignedPackingListSlab = ParsedPackingListRow & {
  bundleId: number;
  bundleQbrId: string;
  slabId: number;
  slabQbrId: string;
};

type PackingListLineSummary = {
  materialOrderCode: string;
  materialDescription: string;
  bundleCount: number;
  slabCount: number;
  supplierBundleCodes: string[];
};

function parseExtractedSlabRow(raw: Record<string, unknown>, index: number): ParsedPackingListRow {
  const parsedRow = parseCount(raw["rowNumber"]);
  const parsedQty = parseCount(raw["slabQuantity"]);
  return {
    rowNumber: parsedRow && parsedRow > 0 ? parsedRow : index + 1,
    supplierSlabNumber: String(raw["supplierSlabNumber"] ?? "").trim() || null,
    materialOrderCode: String(raw["materialOrderCode"] ?? "").trim().toUpperCase(),
    supplierBundleCode: String(raw["supplierBundleCode"] ?? "").trim(),
    supplierBlockCode: String(raw["supplierBlockCode"] ?? "").trim() || null,
    productDescription: String(raw["productDescription"] ?? "").trim(),
    slabWidth: parseDecimal(raw["slabWidth"]),
    slabHeight: parseDecimal(raw["slabHeight"]),
    slabCm: parseDecimal(raw["slabCm"]),
    slabSqft: parseDecimal(raw["slabSqft"]),
    slabSqm: parseDecimal(raw["slabSqm"]),
    slabQuantity: parsedQty && parsedQty > 0 ? parsedQty : null,
    slabNetKg: parseDecimal(raw["slabNetKg"]),
    slabGrossKg: parseDecimal(raw["slabGrossKg"]),
  };
}

function groupValidatedRowsByMaterial(
  rows: ParsedPackingListRow[],
  expectedByCode: Map<string, ExpectedMaterial>,
  mismatchSet: Set<string>,
): Map<string, ParsedPackingListRow[]> {
  const rowsByMaterial = new Map<string, ParsedPackingListRow[]>();
  for (const row of rows) {
    if (!row.materialOrderCode || !expectedByCode.has(row.materialOrderCode)) {
      mismatchSet.add(
        `Packing-list material "${row.materialOrderCode || "missing"}" does not map to a material order on the invoice.`,
      );
      continue;
    }
    if (!row.supplierBundleCode) {
      mismatchSet.add(`Packing-list row ${row.rowNumber} has no supplier bundle code.`);
    }
    if (!row.supplierSlabNumber) {
      mismatchSet.add(`Packing-list row ${row.rowNumber} has no supplier slab number, so it cannot be matched audibly.`);
    }
    const materialRows = rowsByMaterial.get(row.materialOrderCode) ?? [];
    materialRows.push(row);
    rowsByMaterial.set(row.materialOrderCode, materialRows);
  }
  return rowsByMaterial;
}

function validateMaterialBundleGroups(
  materialOrderCode: string,
  groups: Array<{ key: string; supplierBundleCode: string; rows: ParsedPackingListRow[] }>,
  mismatchSet: Set<string>,
): void {
  for (const group of groups) {
    const seenSlabNumbers = new Set<string>();
    const blockCodes = new Set(
      group.rows.map((row) => normalizeIdentifier(row.supplierBlockCode ?? "")).filter(Boolean),
    );
    if (blockCodes.size > 1) {
      mismatchSet.add(`${materialOrderCode} bundle ${group.supplierBundleCode} has conflicting block codes.`);
    }
    for (const row of group.rows) {
      const slabKey = normalizeIdentifier(row.supplierSlabNumber ?? "");
      if (slabKey && seenSlabNumbers.has(slabKey)) {
        mismatchSet.add(`${materialOrderCode}: supplier slab number "${row.supplierSlabNumber}" is repeated.`);
      }
      if (slabKey) seenSlabNumbers.add(slabKey);
    }
  }
}

function pickBundleForGroup(
  expected: ExpectedMaterial,
  group: { supplierBundleCode: string; rows: ParsedPackingListRow[] },
  unusedBundles: Set<number>,
) {
  const existingMatch = expected.bundles.find(
    (bundle) =>
      bundle.supplierBundleCode &&
      normalizeIdentifier(bundle.supplierBundleCode) === normalizeIdentifier(group.supplierBundleCode),
  );
  if (existingMatch && unusedBundles.has(existingMatch.id)) return existingMatch;
  return (
    expected.bundles.find(
      (candidate) => unusedBundles.has(candidate.id) && candidate.slabs.length === group.rows.length,
    ) ?? expected.bundles.find((candidate) => unusedBundles.has(candidate.id))
  );
}

function matchExpectedMaterialRows(
  expected: ExpectedMaterial,
  rawMaterialRows: ParsedPackingListRow[],
  mismatchSet: Set<string>,
  slabItems: AssignedPackingListSlab[],
): PackingListLineSummary {
  // Supplier packing lists are always read from the last page up (bottom-to-top).
  const materialRows = rawMaterialRows.slice().sort((a, b) => b.rowNumber - a.rowNumber);
  if (materialRows.length !== expected.slabCount) {
    mismatchSet.add(
      `${expected.materialOrderCode}: expected ${expected.slabCount} individual slabs; Claude read ${materialRows.length}.`,
    );
  }

  const groupsByCode = new Map<string, ParsedPackingListRow[]>();
  for (const row of materialRows) {
    const groupCode = row.supplierBundleCode.trim().toUpperCase();
    if (!groupCode) continue;
    const groupRows = groupsByCode.get(groupCode) ?? [];
    groupRows.push(row);
    groupsByCode.set(groupCode, groupRows);
  }
  const groups = [...groupsByCode.entries()].map(([key, groupRows]) => ({
    key,
    supplierBundleCode: groupRows[0]!.supplierBundleCode,
    rows: groupRows,
  }));
  if (groups.length !== expected.bundleCount) {
    mismatchSet.add(
      `${expected.materialOrderCode}: expected ${expected.bundleCount} distinct supplier bundle codes; Claude read ${groups.length}.`,
    );
  }

  validateMaterialBundleGroups(expected.materialOrderCode, groups, mismatchSet);

  const unusedBundles = new Set(expected.bundles.map((bundle) => bundle.id));
  for (const group of groups) {
    const bundle = pickBundleForGroup(expected, group, unusedBundles);
    if (!bundle) {
      mismatchSet.add(`${expected.materialOrderCode}: supplier bundle "${group.supplierBundleCode}" has no unassigned invoice bundle.`);
      continue;
    }
    unusedBundles.delete(bundle.id);
    if (
      bundle.supplierBundleCode &&
      normalizeIdentifier(bundle.supplierBundleCode) !== normalizeIdentifier(group.supplierBundleCode)
    ) {
      mismatchSet.add(
        `${expected.materialOrderCode}: supplier bundle "${group.supplierBundleCode}" conflicts with the saved bundle code "${bundle.supplierBundleCode}".`,
      );
    }
    if (group.rows.length !== bundle.slabs.length) {
      mismatchSet.add(
        `${expected.materialOrderCode} bundle ${group.supplierBundleCode}: expected ${bundle.slabs.length} slabs; Claude read ${group.rows.length}.`,
      );
    }
    // Preserve last-page-up (bottom-to-top) printed order within each bundle.
    const orderedRows = group.rows.slice().sort((left, right) => right.rowNumber - left.rowNumber);
    const orderedSlabs = bundle.slabs.slice().sort((left, right) => left.slabSeq - right.slabSeq);
    orderedRows.forEach((row, index) => {
      const slab = orderedSlabs[index];
      if (!slab) return;
      slabItems.push({
        ...row,
        supplierBundleCode: group.supplierBundleCode,
        productDescription: row.productDescription || expected.materialDescription,
        bundleId: bundle.id,
        bundleQbrId: bundle.qbrBundleId,
        slabId: slab.id,
        slabQbrId: slab.qbrSlabId,
      });
    });
  }
  if (unusedBundles.size > 0) {
    mismatchSet.add(`${expected.materialOrderCode}: one or more invoice bundles have no supplier bundle code in the packing list.`);
  }

  return {
    materialOrderCode: expected.materialOrderCode,
    materialDescription:
      materialRows.find((row) => row.productDescription)?.productDescription ?? expected.materialDescription,
    bundleCount: groups.length,
    slabCount: materialRows.length,
    supplierBundleCodes: groups.map((group) => group.supplierBundleCode),
  };
}

function buildUnknownMaterialLineItems(unknownRows: ParsedPackingListRow[]): PackingListLineSummary[] {
  const unknownByCode = new Map<string, ParsedPackingListRow[]>();
  for (const row of unknownRows) {
    const unknownCode = row.materialOrderCode || "UNMATCHED";
    const grouped = unknownByCode.get(unknownCode) ?? [];
    grouped.push(row);
    unknownByCode.set(unknownCode, grouped);
  }
  return [...unknownByCode.entries()].map(([unknownCode, unknownRowsForCode]) => ({
    materialOrderCode: unknownCode === "UNMATCHED" ? "" : unknownCode,
    materialDescription: unknownRowsForCode.find((row) => row.productDescription)?.productDescription ?? "",
    bundleCount: new Set(unknownRowsForCode.map((row) => row.supplierBundleCode.trim().toUpperCase()).filter(Boolean)).size,
    slabCount: unknownRowsForCode.length,
    supplierBundleCodes: [...new Set(unknownRowsForCode.map((row) => row.supplierBundleCode).filter(Boolean))],
  }));
}

type CommitSlabItemInput = Omit<
  AssignedPackingListSlab,
  "slabWidth" | "slabHeight" | "slabCm" | "slabSqft" | "slabSqm" | "slabQuantity" | "slabNetKg" | "slabGrossKg"
> & {
  slabWidth?: number | null;
  slabHeight?: number | null;
  slabCm?: number | null;
  slabSqft?: number | null;
  slabSqm?: number | null;
  slabQuantity?: number | null;
  slabNetKg?: number | null;
  slabGrossKg?: number | null;
};

function validatePackingListTotalsAndIdentity(input: {
  invoice: { vendorInvoiceNumber: string; containerNumber: string };
  extracted: Record<string, unknown>;
  expectedTotals: { bundleCount: number; slabCount: number };
  lineTotals: { bundleCount: number; slabCount: number };
  mismatchSet: Set<string>;
}): boolean {
  const { invoice, extracted, expectedTotals, lineTotals, mismatchSet } = input;
  const rawTotals = (extracted["totals"] ?? {}) as Record<string, unknown>;
  const modelBundleCount = parseCount(rawTotals["bundleCount"]);
  const modelSlabCount = parseCount(rawTotals["slabCount"]);
  if (modelBundleCount == null || modelSlabCount == null) {
    mismatchSet.add("Claude did not return valid total crate and slab counts.");
  } else if (modelBundleCount !== lineTotals.bundleCount || modelSlabCount !== lineTotals.slabCount) {
    mismatchSet.add("Claude's packing-list totals do not equal the sum of its individual slab rows.");
  }
  if (lineTotals.bundleCount !== expectedTotals.bundleCount || lineTotals.slabCount !== expectedTotals.slabCount) {
    mismatchSet.add(
      `Packing-list total is ${lineTotals.bundleCount} crates and ${lineTotals.slabCount} slabs; invoice expects ${expectedTotals.bundleCount} crates and ${expectedTotals.slabCount} slabs.`,
    );
  }
  const invoiceNumber = String(extracted["invoiceNumber"] ?? "").trim();
  const containerNumber = String(extracted["containerNumber"] ?? "").trim();
  const identityMatches =
    normalizeIdentifier(invoiceNumber) === normalizeIdentifier(invoice.vendorInvoiceNumber) &&
    normalizeIdentifier(containerNumber) === normalizeIdentifier(invoice.containerNumber);
  if (!identityMatches) {
    mismatchSet.add(
      `Packing-list invoice/container (${invoiceNumber || "missing"} / ${containerNumber || "missing"}) does not match linked invoice ${invoice.vendorInvoiceNumber} / ${invoice.containerNumber}.`,
    );
  }
  return identityMatches;
}

type PackingListIntegrityPrompt = {
  id: string;
  severity: "info" | "warning" | "critical";
  field: string;
  question: string;
  recommendation: string;
};

function normalizePackingListIntegrityPrompts(raw: unknown): PackingListIntegrityPrompt[] {
  if (!Array.isArray(raw)) return [];
  const prompts: PackingListIntegrityPrompt[] = [];
  for (let idx = 0; idx < Math.min(raw.length, 4); idx++) {
    const item = raw[idx];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const question = String(rec["question"] ?? "").trim();
    if (!question) continue;
    const rawSev = String(rec["severity"] ?? "warning").trim().toLowerCase();
    const severity: "info" | "warning" | "critical" =
      rawSev === "critical" || rawSev === "info" ? rawSev : "warning";
    prompts.push({
      id: String(rec["id"] ?? `pl-prompt-${idx + 1}`).trim() || `pl-prompt-${idx + 1}`,
      severity,
      field: String(rec["field"] ?? "packing_list").trim() || "packing_list",
      question,
      recommendation: String(rec["recommendation"] ?? "Verify against the physical packing list before committing.").trim(),
    });
  }
  return prompts;
}

export function comparePackingList(
  invoice: NonNullable<Awaited<ReturnType<typeof loadInvoiceMaterials>>>["invoice"],
  expectedMaterials: ExpectedMaterial[],
  extracted: Record<string, unknown>,
) {
  const rawSlabItems = Array.isArray(extracted["slabItems"])
    ? (extracted["slabItems"] as Record<string, unknown>[])
    : [];
  const mismatchSet = new Set<string>();
  const rows = rawSlabItems.map(parseExtractedSlabRow);
  if (rows.length === 0) mismatchSet.add("Claude did not return any individual slab rows.");

  const expectedByCode = new Map(
    expectedMaterials.map((material) => [material.materialOrderCode.toUpperCase(), material]),
  );
  const rowsByMaterial = groupValidatedRowsByMaterial(rows, expectedByCode, mismatchSet);

  const slabItems: AssignedPackingListSlab[] = [];
  const lineItems: PackingListLineSummary[] = [
    ...expectedMaterials.map((expected) =>
      matchExpectedMaterialRows(
        expected,
        rowsByMaterial.get(expected.materialOrderCode.toUpperCase()) ?? [],
        mismatchSet,
        slabItems,
      ),
    ),
    ...buildUnknownMaterialLineItems(rows.filter((row) => !expectedByCode.has(row.materialOrderCode))),
  ];

  const expectedTotals = expectedMaterials.reduce(
    (totals, material) => ({
      bundleCount: totals.bundleCount + material.bundleCount,
      slabCount: totals.slabCount + material.slabCount,
    }),
    { bundleCount: 0, slabCount: 0 },
  );
  const lineTotals = lineItems.reduce(
    (totals, line) => ({
      bundleCount: totals.bundleCount + line.bundleCount,
      slabCount: totals.slabCount + line.slabCount,
    }),
    { bundleCount: 0, slabCount: 0 },
  );
  const identityMatches = validatePackingListTotalsAndIdentity({
    invoice,
    extracted,
    expectedTotals,
    lineTotals,
    mismatchSet,
  });

  return {
    supplierInvoiceId: invoice.id,
    invoiceNumber: invoice.vendorInvoiceNumber,
    containerNumber: invoice.containerNumber,
    packingListNumber: String(extracted["packingListNumber"] ?? "").trim() || null,
    summary: String(extracted["summary"] ?? "Packing list read by Claude.").trim(),
    expectedTotals,
    reportedTotals: lineTotals,
    lineItems,
    slabItems,
    identityMatches,
    countsMatch: mismatchSet.size === 0,
    mismatches: [...mismatchSet],
    integrityPrompts: normalizePackingListIntegrityPrompts(extracted["integrityPrompts"]),
  };
}

type CreateAnthropicMsgParams = ClaudeMessageParams;
type AnthropicContentBlock = Exclude<CreateAnthropicMsgParams["messages"][number]["content"], string>[number];

function buildPackingListDocumentContent(
  resolvedMime: string,
  cleanBase64: string,
  fileName: string,
  fileBytes: Buffer,
): AnthropicContentBlock[] {
  const blocks: AnthropicContentBlock[] = [];
  if (resolvedMime === "application/pdf") {
    blocks.push({
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: cleanBase64 },
    });
  } else if (resolvedMime.startsWith("image/")) {
    blocks.push({
      type: "image",
      source: {
        type: "base64",
        media_type: resolvedMime as "image/jpeg" | "image/png" | "image/webp",
        data: cleanBase64,
      },
    });
  } else {
    blocks.push({
      type: "text",
      text: `Uploaded packing list (${fileName}):\n\n${fileBytes.toString("utf-8").slice(0, 100_000)}`,
    });
  }
  blocks.push({
    type: "text",
    text: "Extract every individual slab row in page order, then compare material and distinct bundle/slab counts with the linked invoice.",
  });
  return blocks;
}

async function extractPackingListWithClaude(
  organizationId: number,
  user: { id?: string } | undefined,
  systemPrompt: string,
  content: AnthropicContentBlock[],
  log: { warn: (obj: Record<string, unknown>, msg: string) => void },
): Promise<Record<string, unknown>> {
  const actorId = user?.id;
  const response = await callClaudeForTenant({
    organizationId,
    purpose: "packing_list_ingest",
    actorId,
    max_tokens: 16000,
    system: systemPrompt,
    messages: [{ role: "user", content }],
  });
  const text = response.content
    .filter((block): block is Extract<typeof block, { type: "text" }> => block.type === "text")
    .map((block) => block.text)
    .join("\n");
  try {
    return extractJsonObject(text);
  } catch (parseError) {
    log.warn({ err: parseError }, "Claude returned malformed packing-list JSON; requesting one repair");
    const repaired = await callClaudeForTenant({
      organizationId,
      purpose: "packing_list_ingest",
      actorId,
      max_tokens: 16000,
      system: "Repair the supplied response into exactly one valid JSON object without changing intended values. Return JSON only.",
      messages: [{ role: "user", content: `Repair this packing-list JSON:\n\n${text}` }],
    });
    const repairedText = repaired.content
      .filter((block): block is Extract<typeof block, { type: "text" }> => block.type === "text")
      .map((block) => block.text)
      .join("\n");
    return extractJsonObject(repairedText);
  }
}

async function hasExistingPackingListMappings(supplierInvoiceId: number): Promise<boolean> {
  const [existingPackingList] = await db
    .select({ id: supplierPackingListsTable.id })
    .from(supplierPackingListsTable)
    .where(eq(supplierPackingListsTable.supplierInvoiceId, supplierInvoiceId));
  if (!existingPackingList) return false;
  const existingMappings = await db
    .select({ id: supplierPackingListItemsTable.id })
    .from(supplierPackingListItemsTable)
    .where(eq(supplierPackingListItemsTable.supplierPackingListId, existingPackingList.id));
  return existingMappings.length > 0;
}

function buildPackingListSystemPrompt(input: {
  orgName: string;
  wh1Label: string;
  invoiceNumber: string;
  containerNumber: string;
  expectedMaterials: Array<{
    materialOrderCode: string;
    materialDescription: string;
    expectedCrates: number;
    expectedSlabs: number;
    bundles: Array<{ existingSupplierBundleCode: string | null; expectedSlabs: number }>;
  }>;
}): string {
  return `You read natural-stone supplier packing lists for ${input.orgName} at ${input.wh1Label} (Den 1.0.1). Extract each physical slab row exactly once and return one JSON object, no markdown.
The packing list must belong to this linked invoice:
${JSON.stringify({
    invoiceNumber: input.invoiceNumber,
    containerNumber: input.containerNumber,
    expectedMaterials: input.expectedMaterials,
  }, null, 2)}

For every physical slab row in the packing-list table, return one slabItems entry. Read in page order (page 1 top to last page bottom — the server reverses to last-page-up order deterministically). Do not omit rows, combine rows, or multiply counts. For each row, identify the matching materialOrderCode from the provided list by stone name, class, and finish; copy the code exactly. Extract EVERY column printed on the row: printed slab number (No.), supplier bundle/crate code (BUNDLE), block code (Block), product description (PRODUCT), WIDTH in inches (slabWidth), HEIGHT in inches (slabHeight), thickness in CM (slabCm), area in SqFt (slabSqft), area in SqMt (slabSqm), QTY (slabQuantity), NET - Kg (slabNetKg), and GROSS - Kg (slabGrossKg). Convert decimal commas (e.g. "130,31") to standard decimal numbers (130.31). Keep printed numbers and codes exactly as shown. Return null only when the document truly does not show a value. Never invent identifiers. The server will match each slab row to the already-saved bundle and slab records.
Count distinct supplier bundle codes within each material and count every slab row once. The row data, not a separate material summary, is the source of truth for these totals.
Return exactly this shape:
{
  "invoiceNumber": "invoice number printed on packing list or empty string",
  "containerNumber": "container number printed on packing list or empty string",
  "packingListNumber": "packing-list number or null",
  "summary": "short extraction summary",
  "totals": { "bundleCount": 0, "slabCount": 0 },
  "integrityPrompts": [
    {
      "id": "prompt-1",
      "severity": "warning",
      "field": "bundle_slab_counts",
      "question": "Short operator verification question about any unit conversion, bundle slab-count redistribution, missing weight/dimension, or special grade/OFFER label",
      "recommendation": "Actionable guidance for the warehouse operator to confirm against the physical packing list."
    }
  ],
  "slabItems": [
    {
      "supplierSlabNumber": "printed slab number or null",
      "materialOrderCode": "exact code from expectedMaterials",
      "supplierBundleCode": "printed supplier crate/bundle code or empty string",
      "supplierBlockCode": "printed block code or null",
      "productDescription": "description printed for this slab row",
      "slabWidth": 130.31,
      "slabHeight": 76.38,
      "slabCm": 3.0,
      "slabSqft": 69.10,
      "slabSqm": 6.42,
      "slabQuantity": 1,
      "slabNetKg": 520.89,
      "slabGrossKg": 533.87
    }
  ]
}
If a row's material cannot be matched, use an empty materialOrderCode. Do not change, omit, or duplicate rows to force a match.
For integrityPrompts: include up to 4 concise prompts highlighting any per-bundle slab-count redistribution (e.g. 5/6/6 vs expected 6/6/5), dimension unit differences (metres vs inches, m² vs sq ft), missing net/gross weights or dimensions, or special grade/OFFER labels printed on the packing list. Always refer to the 12-character code as material_order_code (never "Birthstone").`;
}

function validateIngestUploadPayload(data: {
  fileName: string;
  mimeType: string;
  fileBase64: string;
}):
  | { ok: true; resolvedMime: string; cleanBase64: string; fileBytes: Buffer }
  | { ok: false; status: number; error: string } {
  const resolvedMime = inferMimeType(data.fileName, data.mimeType);
  if (!ALLOWED_DOCUMENT_TYPES.has(resolvedMime)) {
    return { ok: false, status: 415, error: "Upload a supplier packing list as a PDF, image, CSV, or text file." };
  }
  const cleanBase64 = data.fileBase64.includes(",") ? data.fileBase64.split(",")[1]! : data.fileBase64;
  const fileBytes = Buffer.from(cleanBase64, "base64");
  if (!fileBytes.length || fileBytes.length > MAX_DOCUMENT_BYTES) {
    return { ok: false, status: 413, error: "Packing-list documents must be between 1 byte and 20 MB." };
  }
  return { ok: true, resolvedMime, cleanBase64, fileBytes };
}

router.post("/suppliers/ingest-packing-list", async (req, res, next) => {
  try {
    const parsed = IngestSupplierPackingListBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const { supplierInvoiceId, fileName } = parsed.data;
    const upload = validateIngestUploadPayload(parsed.data);
    if (!upload.ok) {
      res.status(upload.status).json({ error: upload.error });
      return;
    }

    const orgId = getTenantOrgId(req);
    const invoiceContext = await loadInvoiceMaterials(supplierInvoiceId, orgId);
    if (!invoiceContext) {
      res.status(404).json({ error: "The selected supplier invoice was not found." });
      return;
    }
    if (invoiceContext.expectedMaterials.length === 0) {
      res.status(409).json({ error: "The selected invoice has no saved material orders to compare against." });
      return;
    }
    if (await hasExistingPackingListMappings(supplierInvoiceId)) {
      res.status(409).json({ error: "This supplier invoice already has a packing list with assigned slab and bundle IDs." });
      return;
    }

    const aiQuota = await checkAiIngestQuota(orgId, 1);
    if (!aiQuota.allowed) {
      res.status(402).json({ code: aiQuota.code, error: aiQuota.error });
      return;
    }
    const facilities = await getOrCreateOrganizationFacilities(orgId, req.tenant?.organizationName);
    const warehouse = facilities.find((f) => f.whId === 1);
    const systemPrompt = buildPackingListSystemPrompt({
      orgName: req.tenant?.organizationName ?? "Natural Stone Distributor",
      wh1Label: warehouse ? `${warehouse.name} (${warehouse.code}, nonpublic-facing warehouse)` : "Site 1 Warehouse",
      invoiceNumber: invoiceContext.invoice.vendorInvoiceNumber,
      containerNumber: invoiceContext.invoice.containerNumber,
      expectedMaterials: invoiceContext.expectedMaterials.map((material) => ({
        materialOrderCode: material.materialOrderCode,
        materialDescription: material.materialDescription,
        expectedCrates: material.bundleCount,
        expectedSlabs: material.slabCount,
        bundles: material.bundles.map((bundle) => ({
          existingSupplierBundleCode: bundle.supplierBundleCode,
          expectedSlabs: bundle.slabs.length,
        })),
      })),
    });

    const content = buildPackingListDocumentContent(upload.resolvedMime, upload.cleanBase64, fileName, upload.fileBytes);
    let extracted: Record<string, unknown>;
    try {
      extracted = await extractPackingListWithClaude(orgId, req.user, systemPrompt, content, req.log);
    } catch (aiError) {
      const message = aiError instanceof Error ? aiError.message : String(aiError);
      req.log.error({ err: aiError }, "Claude supplier packing-list ingest failed");
      res.status(502).json({ error: `Claude could not process this packing list: ${message}` });
      return;
    }

    await recordUsageEvent(orgId, "ai_packing_list_ingest", 1, fileName);
    const result = comparePackingList(invoiceContext.invoice, invoiceContext.expectedMaterials, extracted);
    if (!process.env.SESSION_SECRET) {
      res.status(500).json({ error: "Server cannot sign the packing-list analysis." });
      return;
    }
    const analysisToken = signAnalysis({
      organizationId: orgId,
      supplierInvoiceId,
      fileSha256: createHash("sha256").update(upload.fileBytes).digest("hex"),
      resultSha256: hashJson(result),
      structureSha256: hashPackingListStructure(result as unknown as Record<string, unknown>),
      expiresAt: Date.now() + 30 * 60 * 1000,
    });
    res.json(IngestSupplierPackingListResponse.parse({ ...result, analysisToken }));
  } catch (error) {
    next(error);
  }
});

function isValidPackingListDocumentMeta(
  organizationId: number,
  document: {
    objectPath: string;
    contentType: string;
    size: number;
  },
): boolean {
  return (
    isCanonicalTenantUploadPath(document.objectPath, organizationId) &&
    ALLOWED_DOCUMENT_TYPES.has(document.contentType) &&
    document.size <= MAX_DOCUMENT_BYTES
  );
}

function revalidateCommittedPackingList(
  invoiceContext: NonNullable<Awaited<ReturnType<typeof loadInvoiceMaterials>>>,
  result: Parameters<typeof verifyAnalysis>[3] & {
    invoiceNumber: string;
    containerNumber: string;
    packingListNumber: string | null;
    summary: string;
    identityMatches: boolean;
    countsMatch: boolean;
    expectedTotals: { bundleCount: number; slabCount: number };
    reportedTotals: { bundleCount: number; slabCount: number };
    lineItems: unknown[];
    slabItems: CommitSlabItemInput[];
  },
) {
  const expectedTotals = invoiceContext.expectedMaterials.reduce(
    (totals, material) => ({
      bundleCount: totals.bundleCount + material.bundleCount,
      slabCount: totals.slabCount + material.slabCount,
    }),
    { bundleCount: 0, slabCount: 0 },
  );
  const revalidated = comparePackingList(invoiceContext.invoice, invoiceContext.expectedMaterials, {
    invoiceNumber: result.invoiceNumber,
    containerNumber: result.containerNumber,
    packingListNumber: result.packingListNumber,
    summary: result.summary,
    totals: result.reportedTotals,
    slabItems: result.slabItems
      .slice()
      .sort((left, right) => left.rowNumber - right.rowNumber)
      .map((item) => ({
        rowNumber: item.rowNumber,
        supplierSlabNumber: item.supplierSlabNumber,
        materialOrderCode: item.materialOrderCode,
        supplierBundleCode: item.supplierBundleCode,
        supplierBlockCode: item.supplierBlockCode,
        productDescription: item.productDescription,
        slabWidth: item.slabWidth ?? null,
        slabHeight: item.slabHeight ?? null,
        slabCm: item.slabCm ?? null,
        slabSqft: item.slabSqft ?? null,
        slabSqm: item.slabSqm ?? null,
        slabQuantity: item.slabQuantity ?? null,
        slabNetKg: item.slabNetKg ?? null,
        slabGrossKg: item.slabGrossKg ?? null,
      })),
  });
  const totalsMatch =
    result.expectedTotals.bundleCount === expectedTotals.bundleCount &&
    result.expectedTotals.slabCount === expectedTotals.slabCount &&
    result.reportedTotals.bundleCount === expectedTotals.bundleCount &&
    result.reportedTotals.slabCount === expectedTotals.slabCount;
  const assignmentsMatch =
    hashJson(revalidated.slabItems) === hashJson(result.slabItems) &&
    hashJson(revalidated.lineItems) === hashJson(result.lineItems);
  const ok =
    result.identityMatches &&
    result.countsMatch &&
    revalidated.identityMatches &&
    revalidated.countsMatch &&
    assignmentsMatch &&
    totalsMatch;
  return { ok, expectedTotals };
}

function checkSingleAssignment(input: {
  assignment: CommitSlabItemInput;
  slab: typeof slabsTable.$inferSelect | undefined;
  bundle: typeof bundlesTable.$inferSelect | undefined;
  material: typeof containersTable.$inferSelect | undefined;
  priorCode: string | undefined;
}): string | null {
  const { assignment, slab, bundle, material, priorCode } = input;
  const idsMatch =
    Boolean(slab && bundle && material) &&
    slab!.bundleId === bundle!.id &&
    bundle!.containerId === slab!.containerId &&
    slab!.qbrSlabId === assignment.slabQbrId &&
    bundle!.qbrBundleId === assignment.bundleQbrId &&
    material!.qbrContainerId === assignment.materialOrderCode;
  if (!idsMatch) return "A packing-list row no longer matches its saved bundle and slab IDs.";
  if (priorCode && normalizeIdentifier(priorCode) !== normalizeIdentifier(assignment.supplierBundleCode)) {
    return `Bundle ${bundle!.qbrBundleId} was matched to more than one supplier bundle code.`;
  }
  if (
    bundle!.supplierBundleCode &&
    normalizeIdentifier(bundle!.supplierBundleCode) !== normalizeIdentifier(assignment.supplierBundleCode)
  ) {
    return `Bundle ${bundle!.qbrBundleId} already has a different supplier bundle code.`;
  }
  return null;
}

function validateCommitAssignmentsInTx(input: {
  slabItems: CommitSlabItemInput[];
  currentMaterials: Array<typeof containersTable.$inferSelect>;
  currentBundles: Array<typeof bundlesTable.$inferSelect>;
  currentSlabs: Array<typeof slabsTable.$inferSelect>;
}): { ok: true; bundleCodeById: Map<number, string>; slabById: Map<number, typeof slabsTable.$inferSelect> } | { ok: false; conflict: string } {
  const { slabItems, currentMaterials, currentBundles, currentSlabs } = input;
  if (
    slabItems.length !== currentSlabs.length ||
    new Set(slabItems.map((item) => item.slabId)).size !== currentSlabs.length ||
    currentBundles.length !== new Set(slabItems.map((item) => item.bundleId)).size
  ) {
    return {
      ok: false,
      conflict: "The packing-list mapping no longer covers every active slab and bundle on the invoice.",
    };
  }

  const containerById = new Map(currentMaterials.map((material) => [material.id, material]));
  const bundleById = new Map(currentBundles.map((bundle) => [bundle.id, bundle]));
  const slabById = new Map(currentSlabs.map((slab) => [slab.id, slab]));
  const assignmentCountByBundle = new Map<number, number>();
  const bundleCodeById = new Map<number, string>();

  for (const assignment of slabItems) {
    const slab = slabById.get(assignment.slabId);
    const bundle = bundleById.get(assignment.bundleId);
    const material = containerById.get(slab?.containerId ?? -1);
    const error = checkSingleAssignment({
      assignment,
      slab,
      bundle,
      material,
      priorCode: bundle ? bundleCodeById.get(bundle.id) : undefined,
    });
    if (error) return { ok: false, conflict: error };
    bundleCodeById.set(bundle!.id, assignment.supplierBundleCode);
    assignmentCountByBundle.set(bundle!.id, (assignmentCountByBundle.get(bundle!.id) ?? 0) + 1);
  }
  const allBundlesCovered = currentBundles.every(
    (bundle) =>
      assignmentCountByBundle.get(bundle.id) === currentSlabs.filter((slab) => slab.bundleId === bundle.id).length,
  );
  if (!allBundlesCovered) {
    return { ok: false, conflict: "At least one supplier bundle does not map to all of its saved slabs." };
  }
  return { ok: true, bundleCodeById, slabById };
}

type PackingListTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

type PackingListInvoiceItemCost = {
  id: number;
  materialOrderRowId: number | null;
  unitPricePerSqft: number;
  unitPricePerSqm: number | null;
};

function computeSlabCostBasis(input: {
  item: CommitSlabItemInput;
  slab: typeof slabsTable.$inferSelect;
  defaultPricePerSqFt?: number | null;
  invItem: PackingListInvoiceItemCost | undefined;
}) {
  const exactSqft = input.item.slabSqft ?? input.slab.sqFt;
  const unitSqftRate = input.invItem?.unitPricePerSqft ?? input.defaultPricePerSqFt ?? 0;
  let costBasis = input.slab.slabCostBasis;
  if (input.invItem?.unitPricePerSqm != null && input.item.slabSqm != null) {
    costBasis = Math.round(input.invItem.unitPricePerSqm * input.item.slabSqm * 100) / 100;
  } else if (unitSqftRate > 0) {
    costBasis = Math.round(unitSqftRate * exactSqft * 100) / 100;
  }
  return { exactSqft, unitSqftRate, costBasis: costBasis ?? null };
}

function buildSlabPackingUpdate(
  item: CommitSlabItemInput,
  slab: typeof slabsTable.$inferSelect,
  plItemId: number | null,
  exactSqft: number,
  costBasis: number | null,
) {
  return {
    packingListItemId: plItemId,
    slabNo: item.supplierSlabNumber,
    slabWidth: item.slabWidth ?? slab.slabWidth,
    slabHeight: item.slabHeight ?? slab.slabHeight,
    slabCm: item.slabCm ?? null,
    slabSqft: exactSqft,
    slabSqm: item.slabSqm ?? null,
    slabQuantity: item.slabQuantity ?? 1,
    slabNetKg: item.slabNetKg ?? null,
    slabGrossKg: item.slabGrossKg ?? null,
    slabCostBasis: costBasis,
  };
}

async function persistCommittedSlabsAndCostLedger(input: {
  tx: PackingListTx;
  tenantOrgId: number;
  supplierInvoiceId: number;
  slabItems: CommitSlabItemInput[];
  slabById: Map<number, typeof slabsTable.$inferSelect>;
  plItemIdBySlabId: Map<number, number>;
}): Promise<void> {
  const { tx, tenantOrgId, supplierInvoiceId, slabItems, slabById, plItemIdBySlabId } = input;
  const costLookups = await loadPackingListCostLookups({
    tx,
    tenantOrgId,
    supplierInvoiceId,
    slabItems,
    slabById,
  });

  for (const item of slabItems) {
    const slab = slabById.get(item.slabId);
    if (!slab) continue;
    const { invItem, defaultPricePerSqFt } = resolvePackingCostLookup(slab, costLookups);
    const { exactSqft, unitSqftRate, costBasis } = computeSlabCostBasis({
      item,
      slab,
      defaultPricePerSqFt,
      invItem,
    });
    await tx
      .update(slabsTable)
      .set(buildSlabPackingUpdate(item, slab, plItemIdBySlabId.get(slab.id) ?? null, exactSqft, costBasis))
      .where(eq(slabsTable.id, slab.id));
    await tx
      .insert(slabCostLedgerTable)
      .values({
        organizationId: tenantOrgId,
        slabId: slab.id,
        supplierInvoiceItemId: invItem?.id ?? null,
        unitCostPerSqft: unitSqftRate || null,
        costBasis,
        setRetailPrice: slab.slabSetRetailPrice ?? slab.salesQuotePrice ?? null,
      })
      .onConflictDoUpdate({
        target: slabCostLedgerTable.slabId,
        set: {
          supplierInvoiceItemId: invItem?.id ?? null,
          unitCostPerSqft: unitSqftRate || null,
          costBasis,
          updatedAt: new Date(),
        },
      });
  }
}

type PackingListCostLookups = {
  birthstoneById: Map<number, typeof birthstonesTable.$inferSelect>;
  materialByRowId: Awaited<ReturnType<typeof listMaterialCatalogByOrderRowIds>>;
  invoiceItemByMaterialId: Map<number, PackingListInvoiceItemCost>;
};

async function loadPackingListCostLookups(input: {
  tx: PackingListTx;
  tenantOrgId: number;
  supplierInvoiceId: number;
  slabItems: CommitSlabItemInput[];
  slabById: Map<number, typeof slabsTable.$inferSelect>;
}): Promise<PackingListCostLookups> {
  const { tx, tenantOrgId, supplierInvoiceId, slabItems, slabById } = input;
  const slabsForCost = slabItems.flatMap((item) => {
    const slab = slabById.get(item.slabId);
    return slab ? [slab] : [];
  });
  const materialOrderRowIds = [...new Set(
    slabsForCost.flatMap((slab) => slab.materialOrderRowId == null ? [] : [slab.materialOrderRowId]),
  )];
  const legacyBirthstoneIds = [...new Set(
    slabsForCost
      .filter((slab) => slab.materialOrderRowId == null)
      .map((slab) => slab.birthstoneId),
  )];
  const [birthstonesForCost, invoiceItemsForCost, materialsForCost] = await Promise.all([
    legacyBirthstoneIds.length > 0
      ? tx.select().from(birthstonesTable).where(and(
          eq(birthstonesTable.organizationId, tenantOrgId),
          inArray(birthstonesTable.id, legacyBirthstoneIds),
        ))
      : Promise.resolve([]),
    tx
      .select({
        id: supplierInvoiceItemsTable.id,
        materialOrderRowId: supplierInvoiceItemsTable.materialOrderRowId,
        unitPricePerSqft: supplierInvoiceItemsTable.unitPricePerSqft,
        unitPricePerSqm: supplierInvoiceItemsTable.unitPricePerSqm,
      })
      .from(supplierInvoiceItemsTable)
      .where(eq(supplierInvoiceItemsTable.supplierInvoiceId, supplierInvoiceId)),
    listMaterialCatalogByOrderRowIds(tenantOrgId, materialOrderRowIds, tx),
  ]);
  return {
    birthstoneById: new Map(birthstonesForCost.map((stone) => [stone.id, stone])),
    materialByRowId: materialsForCost,
    invoiceItemByMaterialId: new Map(
      invoiceItemsForCost
        .filter((row) => row.materialOrderRowId != null)
        .map((row) => [row.materialOrderRowId!, row]),
    ),
  };
}

function resolvePackingCostLookup(
  slab: typeof slabsTable.$inferSelect,
  lookups: PackingListCostLookups,
) {
  const material = slab.materialOrderRowId == null
    ? undefined
    : lookups.materialByRowId.get(slab.materialOrderRowId);
  if (slab.materialOrderRowId != null && !material) {
    throw new Error(`Missing normalized catalog entry for material order row ${slab.materialOrderRowId}.`);
  }
  return {
    invItem: slab.materialOrderRowId == null
      ? undefined
      : lookups.invoiceItemByMaterialId.get(slab.materialOrderRowId),
    defaultPricePerSqFt: material?.defaultPricePerSqFt
      ?? lookups.birthstoneById.get(slab.birthstoneId)?.defaultPricePerSqFt,
  };
}

async function advanceCommittedOrderToDen102InTx(input: {
  tx: PackingListTx;
  tenantOrgId: number;
  supplierInvoiceId: number;
  savedId: number;
  performedBy: string;
  currentInvoice: typeof supplierInvoicesTable.$inferSelect;
  currentMaterials: Array<typeof containersTable.$inferSelect>;
  currentBundles: Array<typeof bundlesTable.$inferSelect>;
  currentSlabs: Array<typeof slabsTable.$inferSelect>;
}) {
  const { tx, tenantOrgId, supplierInvoiceId, savedId, performedBy, currentInvoice, currentMaterials, currentBundles, currentSlabs } = input;
  const nextStage = 7;
  const nextStageDef = getStageDef(nextStage);
  const orderDen = resolveDenForStage(nextStage, {
    whLocationId: 1,
    whSlot: 0,
    bundleRef: currentInvoice.orderCode ?? currentInvoice.vendorInvoiceNumber,
  });

  await tx
    .update(supplierInvoicesTable)
    .set({ movementStage: nextStage, denCode: orderDen.denCode })
    .where(eq(supplierInvoicesTable.id, supplierInvoiceId));
  for (const material of currentMaterials) {
    await tx
      .update(containersTable)
      .set({ movementStage: nextStage, whId: orderDen.whId, denCode: orderDen.denCode })
      .where(eq(containersTable.id, material.id));
  }
  const denFields = {
    movementStage: nextStage,
    whId: orderDen.whId,
    whLocationId: orderDen.whLocationId,
    whSlot: orderDen.whSlot,
    denCode: orderDen.denCode,
  };
  for (const bundle of currentBundles) {
    await tx.update(bundlesTable).set(denFields).where(eq(bundlesTable.id, bundle.id));
  }
  for (const slab of currentSlabs) {
    await tx.update(slabsTable).set(denFields).where(eq(slabsTable.id, slab.id));
  }

  const addMemo = async (
    entityType: "container" | "bundle" | "slab",
    entityId: number,
    entityRef: string,
    fromDen: string,
  ) => {
    const priorMemos = await tx
      .select({ id: movementMemosTable.id })
      .from(movementMemosTable)
      .where(and(eq(movementMemosTable.entityType, entityType), eq(movementMemosTable.entityId, entityId)));
    await tx.insert(movementMemosTable).values({
      organizationId: tenantOrgId,
      entityType,
      entityId,
      entityRef,
      version: priorMemos.length + 1,
      fromDen,
      toDen: orderDen.denCode,
      fromStage: currentInvoice.movementStage,
      toStage: nextStage,
      eventLabel: nextStageDef.warehouseEvent,
      performedBy,
      isRollback: false,
      qaConfirmed: true,
      notes: `Supplier packing list ${savedId} matched each slab row to its saved bundle and slab ID.`,
    });
  };
  for (const material of currentMaterials) {
    await addMemo("container", material.id, material.containerNumber, material.denCode);
  }
  for (const bundle of currentBundles) {
    await addMemo("bundle", bundle.id, bundle.qbrBundleId, bundle.denCode);
  }
  for (const slab of currentSlabs) {
    await addMemo("slab", slab.id, slab.qbrSlabId, slab.denCode);
  }
  return { movedToDen: orderDen.denCode, movedStage: nextStage };
}

function isOrderSyncedAtDen101(
  currentInvoice: { movementStage: number },
  currentMaterials: Array<{ movementStage: number }>,
  currentBundles: Array<{ movementStage: number }>,
  currentSlabs: Array<{ movementStage: number; activeQuoteId: number | null }>,
): boolean {
  return (
    currentInvoice.movementStage === 6 &&
    currentMaterials.every((material) => material.movementStage === 6) &&
    currentBundles.every((bundle) => bundle.movementStage === 6) &&
    currentSlabs.every((slab) => slab.movementStage === 6 && slab.activeQuoteId == null)
  );
}

async function loadExistingPackingListMappingsCount(
  tx: PackingListTx,
  existingPackingListId: number | undefined,
): Promise<number> {
  if (existingPackingListId == null) return 0;
  const existingMappings = await tx
    .select({ id: supplierPackingListItemsTable.id })
    .from(supplierPackingListItemsTable)
    .where(eq(supplierPackingListItemsTable.supplierPackingListId, existingPackingListId));
  return existingMappings.length;
}

async function upsertPackingListAndItemsInTx(input: {
  tx: PackingListTx;
  existingId: number | undefined;
  tenantOrgId: number;
  supplierInvoiceId: number;
  packingListNumber: string | null;
  document: { objectPath: string; fileName: string; contentType: string; size: number };
  expectedTotals: { bundleCount: number; slabCount: number };
  summary: string;
  lineItems: PackingListLineSummary[];
  slabItems: CommitSlabItemInput[];
  performedBy: string;
}) {
  const { tx, existingId, tenantOrgId, supplierInvoiceId, document, expectedTotals, slabItems, performedBy } = input;
  const packingListValues = {
    organizationId: tenantOrgId,
    supplierInvoiceId,
    packingListNumber: input.packingListNumber,
    documentObjectPath: document.objectPath,
    documentFileName: document.fileName,
    documentMimeType: document.contentType,
    documentSize: document.size,
    totalBundleCount: expectedTotals.bundleCount,
    totalSlabCount: expectedTotals.slabCount,
    summary: input.summary,
    lineItems: input.lineItems,
    ingestedBy: performedBy,
  };
  const saved = existingId != null
    ? (await tx
        .update(supplierPackingListsTable)
        .set(packingListValues)
        .where(eq(supplierPackingListsTable.id, existingId))
        .returning())[0]
    : (await tx.insert(supplierPackingListsTable).values(packingListValues).returning())[0];
  if (!saved) return null;

  const insertedPlItems = await tx
    .insert(supplierPackingListItemsTable)
    .values(
      slabItems.map((item) => ({
        organizationId: tenantOrgId,
        supplierPackingListId: saved.id,
        rowNumber: item.rowNumber,
        supplierSlabNumber: item.supplierSlabNumber,
        materialOrderCode: item.materialOrderCode,
        supplierBundleCode: item.supplierBundleCode,
        supplierBlockCode: item.supplierBlockCode,
        productDescription: item.productDescription,
        slabWidth: item.slabWidth ?? null,
        slabHeight: item.slabHeight ?? null,
        slabCm: item.slabCm ?? null,
        slabSqft: item.slabSqft ?? null,
        slabSqm: item.slabSqm ?? null,
        slabQuantity: item.slabQuantity ?? null,
        slabNetKg: item.slabNetKg ?? null,
        slabGrossKg: item.slabGrossKg ?? null,
        bundleId: item.bundleId,
        bundleQbrId: item.bundleQbrId,
        slabId: item.slabId,
        slabQbrId: item.slabQbrId,
        performedBy,
      })),
    )
    .returning();
  return { saved, plItemIdBySlabId: new Map(insertedPlItems.map((row) => [row.slabId, row.id])) };
}

async function updateCommittedBundleCodesInTx(
  tx: PackingListTx,
  currentBundles: Array<typeof bundlesTable.$inferSelect>,
  slabItems: CommitSlabItemInput[],
  bundleCodeById: Map<number, string>,
): Promise<void> {
  for (const bundle of currentBundles) {
    const assignments = slabItems.filter((item) => item.bundleId === bundle.id);
    const blockCodes = [
      ...new Set(assignments.map((item) => item.supplierBlockCode).filter((value): value is string => Boolean(value))),
    ];
    await tx
      .update(bundlesTable)
      .set({
        supplierBundleCode: bundleCodeById.get(bundle.id)!,
        ...(blockCodes.length === 1 ? { supplierBlockCode: blockCodes[0] } : {}),
      })
      .where(eq(bundlesTable.id, bundle.id));
  }
}

async function checkInvoiceAndMaterialsSyncInTx(
  tx: PackingListTx,
  supplierInvoiceId: number,
  expectedMaterialCount: number,
  advanceToDen102: boolean,
) {
  const [currentInvoice] = await tx
    .select()
    .from(supplierInvoicesTable)
    .where(eq(supplierInvoicesTable.id, supplierInvoiceId));
  if (!currentInvoice) return { conflict: "The linked supplier invoice no longer exists." } as const;
  if (advanceToDen102 && currentInvoice.movementStage !== 6) {
    return { conflict: `This order is at movement stage ${currentInvoice.movementStage}, not stage 6 in Den 1.0.1.` } as const;
  }
  const currentMaterials = await tx
    .select()
    .from(containersTable)
    .where(and(eq(containersTable.supplierInvoiceId, supplierInvoiceId), eq(containersTable.status, 1)));
  if (
    currentMaterials.length !== expectedMaterialCount ||
    currentMaterials.some((material) => material.movementStage !== currentInvoice.movementStage)
  ) {
    return { conflict: "The invoice and its material orders are not synchronized; reconcile them before mapping the packing list." } as const;
  }
  if (currentMaterials.length === 0) {
    return { conflict: "The linked invoice has no active material orders." } as const;
  }
  return { currentInvoice, currentMaterials } as const;
}

router.post("/suppliers/commit-packing-list", async (req, res, next) => {
  try {
    const parsed = CommitSupplierPackingListBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    if (!req.isAuthenticated()) {
      res.status(401).json({ error: "Login is required to store private packing-list documents." });
      return;
    }

    const { supplierInvoiceId, result, document, performedBy, advanceToDen102 } = parsed.data;
    const commitOrgId = getTenantOrgId(req);
    if (!isValidPackingListDocumentMeta(commitOrgId, document)) {
      res.status(400).json({ error: "Invalid packing-list document metadata." });
      return;
    }
    const invoiceContext = await loadInvoiceMaterials(supplierInvoiceId, commitOrgId);
    if (!invoiceContext) {
      res.status(404).json({ error: "The selected supplier invoice was not found." });
      return;
    }
    if (result.supplierInvoiceId !== supplierInvoiceId) {
      res.status(409).json({ error: "The packing-list analysis belongs to a different supplier invoice." });
      return;
    }
    const signedAnalysis = verifyAnalysis(result.analysisToken, commitOrgId, supplierInvoiceId, result);
    if (!signedAnalysis) {
      res.status(409).json({ error: "Packing-list analysis expired or was changed. Analyze the document again before saving." });
      return;
    }
    let storedDocumentDigest: { sha256: string; size: number };
    try {
      storedDocumentDigest = await getStoredDocumentDigest(document.objectPath);
    } catch {
      res.status(404).json({ error: "The uploaded packing-list document could not be found." });
      return;
    }
    if (
      storedDocumentDigest.sha256 !== signedAnalysis.fileSha256 ||
      storedDocumentDigest.size !== document.size
    ) {
      res.status(409).json({ error: "The uploaded document differs from the document Claude analyzed. Upload and analyze the same file before saving." });
      return;
    }
    await finalizeTenantFileByObjectPath({
      organizationId: commitOrgId,
      objectPath: document.objectPath,
      originalName: document.fileName,
      mimeType: document.contentType,
      sizeBytes: storedDocumentDigest.size,
      checksum: storedDocumentDigest.sha256,
      uploadedBy: req.user?.id ?? null,
    });
    void autoSyncOrderFileToDrive({
      organizationId: commitOrgId,
      objectPath: document.objectPath,
      originalName: `${invoiceContext.invoice.orderCode}_packing_list_${document.fileName}`,
      mimeType: document.contentType,
      orderCode: invoiceContext.invoice.orderCode,
      category: "documents",
      logger: req.log,
    });

    const { ok: revalidationOk, expectedTotals } = revalidateCommittedPackingList(invoiceContext, result);
    if (!revalidationOk) {
      res.status(409).json({
        error: "Packing-list identity, individual slab rows, bundle codes, and counts must match the linked invoice before saving.",
      });
      return;
    }

    const commit = await db.transaction(async (tx) => {
      const syncState = await checkInvoiceAndMaterialsSyncInTx(
        tx,
        supplierInvoiceId,
        invoiceContext.materials.length,
        advanceToDen102,
      );
      if ("conflict" in syncState) return { conflict: syncState.conflict } as const;
      const { currentInvoice, currentMaterials } = syncState;
      const materialIds = currentMaterials.map((material) => material.id);
      const [currentBundles, currentSlabs, existingPackingList] = await Promise.all([
        tx.select().from(bundlesTable).where(and(inArray(bundlesTable.containerId, materialIds), eq(bundlesTable.status, 1))),
        tx.select().from(slabsTable).where(and(inArray(slabsTable.containerId, materialIds), eq(slabsTable.status, 1))),
        tx.select().from(supplierPackingListsTable).where(eq(supplierPackingListsTable.supplierInvoiceId, supplierInvoiceId)),
      ]);
      const existingMappingsCount = await loadExistingPackingListMappingsCount(tx, existingPackingList?.[0]?.id);
      if (existingMappingsCount > 0) {
        return { conflict: "This invoice already has an assigned packing list. Use its existing mapping before advancing." } as const;
      }
      const validated = validateCommitAssignmentsInTx({
        slabItems: result.slabItems,
        currentMaterials,
        currentBundles,
        currentSlabs,
      });
      if (!validated.ok) return { conflict: validated.conflict } as const;
      const { bundleCodeById, slabById } = validated;

      if (advanceToDen102 && !isOrderSyncedAtDen101(currentInvoice, currentMaterials, currentBundles, currentSlabs)) {
        return { conflict: "The order, bundles, and slabs must all be unquoted and synchronized at Den 1.0.1 before advancing." } as const;
      }

      const tenantOrgId = getTenantOrgId(req);
      const upserted = await upsertPackingListAndItemsInTx({
        tx,
        existingId: existingPackingList?.[0]?.id,
        tenantOrgId,
        supplierInvoiceId,
        packingListNumber: result.packingListNumber,
        document,
        expectedTotals,
        summary: result.summary,
        lineItems: result.lineItems,
        slabItems: result.slabItems,
        performedBy,
      });
      if (!upserted) return { conflict: "The packing list could not be stored." } as const;
      const { saved, plItemIdBySlabId } = upserted;

      await persistCommittedSlabsAndCostLedger({
        tx,
        tenantOrgId,
        supplierInvoiceId,
        slabItems: result.slabItems,
        slabById,
        plItemIdBySlabId,
      });

      await updateCommittedBundleCodesInTx(tx, currentBundles, result.slabItems, bundleCodeById);

      let movedToDen: string | null = null;
      let movedStage: number | null = null;
      if (advanceToDen102) {
        const moved = await advanceCommittedOrderToDen102InTx({
          tx,
          tenantOrgId,
          supplierInvoiceId,
          savedId: saved.id,
          performedBy,
          currentInvoice,
          currentMaterials,
          currentBundles,
          currentSlabs,
        });
        movedToDen = moved.movedToDen;
        movedStage = moved.movedStage;
      }

      return {
        saved,
        movedToDen,
        movementStage: movedStage,
      } as const;
    });
    if ("conflict" in commit) {
      res.status(409).json({ error: commit.conflict });
      return;
    }

    res.status(201).json(CommitSupplierPackingListResponse.parse({
      id: commit.saved.id,
      supplierInvoiceId: commit.saved.supplierInvoiceId,
      documentUrl: `/api/storage/packing-lists/${commit.saved.id}/document`,
      documentFileName: commit.saved.documentFileName,
      totalBundleCount: commit.saved.totalBundleCount,
      totalSlabCount: commit.saved.totalSlabCount,
      mappedBundleCount: new Set(result.slabItems.map((item) => item.bundleId)).size,
      mappedSlabCount: result.slabItems.length,
      movedToDen: commit.movedToDen,
      movementStage: commit.movementStage,
      slabItems: result.slabItems,
      ingestedBy: commit.saved.ingestedBy,
      createdAt: commit.saved.createdAt.toISOString(),
    }));
  } catch (error) {
    next(error);
  }
});

export default router;
