import { Router, type IRouter } from "express";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";
import { and, eq } from "drizzle-orm";
import { anthropic } from "@workspace/integrations-anthropic-ai";
import {
  db,
  birthstonesTable,
  bundlesTable,
  containersTable,
  slabsTable,
  supplierInvoicesTable,
  supplierPackingListsTable,
} from "@workspace/db";
import {
  CommitSupplierPackingListBody,
  CommitSupplierPackingListResponse,
  IngestSupplierPackingListBody,
  IngestSupplierPackingListResponse,
} from "@workspace/api-zod";
import { ObjectStorageService } from "../lib/objectStorage";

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
};

type SignedAnalysisPayload = {
  supplierInvoiceId: number;
  fileSha256: string;
  resultSha256: string;
  expiresAt: number;
};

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

function hashJson(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(canonicalize(value))).digest("hex");
}

function signAnalysis(payload: SignedAnalysisPayload): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("Server cannot sign packing-list analysis without SESSION_SECRET.");
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", secret).update(encodedPayload).digest("base64url");
  return `${encodedPayload}.${signature}`;
}

function verifyAnalysis(
  token: string,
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
    if (
      payload.supplierInvoiceId !== supplierInvoiceId ||
      payload.expiresAt < Date.now() ||
      payload.resultSha256 !== hashJson(resultWithoutToken)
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

async function loadInvoiceMaterials(supplierInvoiceId: number) {
  const [invoice] = await db
    .select()
    .from(supplierInvoicesTable)
    .where(eq(supplierInvoicesTable.id, supplierInvoiceId));
  if (!invoice) return null;

  const materials = await db
    .select()
    .from(containersTable)
    .where(and(
      eq(containersTable.supplierInvoiceId, supplierInvoiceId),
      eq(containersTable.status, 1),
    ));
  const [birthstones, bundles, slabs] = await Promise.all([
    db.select().from(birthstonesTable),
    db.select().from(bundlesTable).where(eq(bundlesTable.status, 1)),
    db.select().from(slabsTable).where(eq(slabsTable.status, 1)),
  ]);
  const birthstoneById = new Map(birthstones.map((stone) => [stone.id, stone]));
  const expectedMaterials: ExpectedMaterial[] = materials.map((material) => {
    const stone = birthstoneById.get(material.birthstoneId);
    return {
      materialOrderCode: material.qbrContainerId,
      materialDescription: stone
        ? `${stone.stoneSpeciesName} ${stone.stoneFinishName} (${stone.stoneClassName})`
        : material.qbrContainerId,
      bundleCount: bundles.filter((bundle) => bundle.containerId === material.id).length,
      slabCount: slabs.filter((slab) => slab.containerId === material.id).length,
    };
  });

  return { invoice, expectedMaterials };
}

function comparePackingList(
  invoice: NonNullable<Awaited<ReturnType<typeof loadInvoiceMaterials>>>["invoice"],
  expectedMaterials: ExpectedMaterial[],
  extracted: Record<string, unknown>,
) {
  const rawLineItems = Array.isArray(extracted["lineItems"])
    ? extracted["lineItems"] as Record<string, unknown>[]
    : [];
  const linesByCode = new Map<string, {
    materialOrderCode: string;
    materialDescription: string;
    bundleCount: number;
    slabCount: number;
    supplierBundleCodes: string[];
  }>();
  const mismatches: string[] = [];

  for (const raw of rawLineItems) {
    const materialOrderCode = String(raw["materialOrderCode"] ?? "").trim().toUpperCase();
    const description = String(raw["materialDescription"] ?? "").trim();
    const bundleCount = parseCount(raw["bundleCount"]);
    const slabCount = parseCount(raw["slabCount"]);
    const supplierBundleCodes = Array.isArray(raw["supplierBundleCodes"])
      ? raw["supplierBundleCodes"].map((value) => String(value).trim()).filter(Boolean)
      : [];

    if (!materialOrderCode || bundleCount == null || slabCount == null) {
      mismatches.push(`Claude returned an incomplete material line${description ? ` for ${description}` : ""}.`);
      continue;
    }
    const existing = linesByCode.get(materialOrderCode);
    if (existing) {
      existing.bundleCount += bundleCount;
      existing.slabCount += slabCount;
      existing.supplierBundleCodes.push(...supplierBundleCodes);
    } else {
      linesByCode.set(materialOrderCode, {
        materialOrderCode,
        materialDescription: description,
        bundleCount,
        slabCount,
        supplierBundleCodes,
      });
    }
  }

  const expectedByCode = new Map(expectedMaterials.map((material) => [material.materialOrderCode.toUpperCase(), material]));
  const normalizedLines = [...linesByCode.values()];
  for (const line of normalizedLines) {
    if (!expectedByCode.has(line.materialOrderCode)) {
      mismatches.push(`Packing-list material "${line.materialOrderCode}" does not map to a material order on the invoice.`);
    }
  }
  for (const expected of expectedMaterials) {
    const reported = linesByCode.get(expected.materialOrderCode.toUpperCase());
    if (!reported) {
      mismatches.push(`${expected.materialOrderCode}: packing list did not report this invoice material.`);
      continue;
    }
    if (reported.bundleCount !== expected.bundleCount || reported.slabCount !== expected.slabCount) {
      mismatches.push(
        `${expected.materialOrderCode}: expected ${expected.bundleCount} crates and ${expected.slabCount} slabs; Claude read ${reported.bundleCount} crates and ${reported.slabCount} slabs.`,
      );
    }
  }

  const expectedTotals = expectedMaterials.reduce(
    (totals, material) => ({
      bundleCount: totals.bundleCount + material.bundleCount,
      slabCount: totals.slabCount + material.slabCount,
    }),
    { bundleCount: 0, slabCount: 0 },
  );
  const lineTotals = normalizedLines.reduce(
    (totals, line) => ({
      bundleCount: totals.bundleCount + line.bundleCount,
      slabCount: totals.slabCount + line.slabCount,
    }),
    { bundleCount: 0, slabCount: 0 },
  );
  const rawTotals = (extracted["totals"] ?? {}) as Record<string, unknown>;
  const modelBundleCount = parseCount(rawTotals["bundleCount"]);
  const modelSlabCount = parseCount(rawTotals["slabCount"]);
  if (modelBundleCount == null || modelSlabCount == null) {
    mismatches.push("Claude did not return valid total crate and slab counts.");
  } else if (modelBundleCount !== lineTotals.bundleCount || modelSlabCount !== lineTotals.slabCount) {
    mismatches.push("Claude's packing-list totals do not equal the sum of its material lines.");
  }
  if (lineTotals.bundleCount !== expectedTotals.bundleCount || lineTotals.slabCount !== expectedTotals.slabCount) {
    mismatches.push(
      `Packing-list total is ${lineTotals.bundleCount} crates and ${lineTotals.slabCount} slabs; invoice expects ${expectedTotals.bundleCount} crates and ${expectedTotals.slabCount} slabs.`,
    );
  }

  const invoiceNumber = String(extracted["invoiceNumber"] ?? "").trim();
  const containerNumber = String(extracted["containerNumber"] ?? "").trim();
  const identityMatches =
    normalizeIdentifier(invoiceNumber) === normalizeIdentifier(invoice.vendorInvoiceNumber) &&
    normalizeIdentifier(containerNumber) === normalizeIdentifier(invoice.containerNumber);
  if (!identityMatches) {
    mismatches.push(
      `Packing-list invoice/container (${invoiceNumber || "missing"} / ${containerNumber || "missing"}) does not match linked invoice ${invoice.vendorInvoiceNumber} / ${invoice.containerNumber}.`,
    );
  }

  return {
    supplierInvoiceId: invoice.id,
    invoiceNumber: invoice.vendorInvoiceNumber,
    containerNumber: invoice.containerNumber,
    packingListNumber: String(extracted["packingListNumber"] ?? "").trim() || null,
    summary: String(extracted["summary"] ?? "Packing list read by Claude.").trim(),
    expectedTotals,
    reportedTotals: lineTotals,
    lineItems: normalizedLines,
    identityMatches,
    countsMatch: mismatches.length === 0,
    mismatches,
  };
}

router.post("/suppliers/ingest-packing-list", async (req, res, next) => {
  try {
    const parsed = IngestSupplierPackingListBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const { supplierInvoiceId, fileName, mimeType, fileBase64 } = parsed.data;
    const resolvedMime = inferMimeType(fileName, mimeType);
    if (!ALLOWED_DOCUMENT_TYPES.has(resolvedMime)) {
      res.status(415).json({ error: "Upload a supplier packing list as a PDF, image, CSV, or text file." });
      return;
    }
    const cleanBase64 = fileBase64.includes(",") ? fileBase64.split(",")[1]! : fileBase64;
    const fileBytes = Buffer.from(cleanBase64, "base64");
    if (!fileBytes.length || fileBytes.length > MAX_DOCUMENT_BYTES) {
      res.status(413).json({ error: "Packing-list documents must be between 1 byte and 20 MB." });
      return;
    }

    const invoiceContext = await loadInvoiceMaterials(supplierInvoiceId);
    if (!invoiceContext) {
      res.status(404).json({ error: "The selected supplier invoice was not found." });
      return;
    }
    if (invoiceContext.expectedMaterials.length === 0) {
      res.status(409).json({ error: "The selected invoice has no saved material orders to compare against." });
      return;
    }
    const [existingPackingList] = await db
      .select({ id: supplierPackingListsTable.id })
      .from(supplierPackingListsTable)
      .where(eq(supplierPackingListsTable.supplierInvoiceId, supplierInvoiceId));
    if (existingPackingList) {
      res.status(409).json({ error: "This supplier invoice already has a packing list attached." });
      return;
    }

    const expectedMaterials = invoiceContext.expectedMaterials.map((material) => ({
      materialOrderCode: material.materialOrderCode,
      materialDescription: material.materialDescription,
      expectedCrates: material.bundleCount,
      expectedSlabs: material.slabCount,
    }));
    const systemPrompt = `You read natural-stone supplier packing lists. Extract only what the document states and return one JSON object, no markdown.
The packing list must belong to this linked invoice:
${JSON.stringify({
      invoiceNumber: invoiceContext.invoice.vendorInvoiceNumber,
      containerNumber: invoiceContext.invoice.containerNumber,
      expectedMaterials,
    }, null, 2)}

For each material line, identify the matching materialOrderCode from the provided list by stone name, class, and finish. Copy that code exactly; do not invent one. Group repeated slab rows by their supplier bundle/crate code. Count each distinct crate code once for bundleCount and count every slab row once for slabCount. If the document does not show a crate code, use the clearly stated crate count and explain the uncertainty in summary. Never multiply slabs by crates.
Return exactly this shape:
{
  "invoiceNumber": "invoice number printed on packing list or empty string",
  "containerNumber": "container number printed on packing list or empty string",
  "packingListNumber": "packing-list number or null",
  "summary": "short extraction summary",
  "totals": { "bundleCount": 0, "slabCount": 0 },
  "lineItems": [
    {
      "materialOrderCode": "exact code from expectedMaterials",
      "materialDescription": "product/material description printed on packing list",
      "bundleCount": 0,
      "slabCount": 0,
      "supplierBundleCodes": ["distinct supplier crate/bundle codes"]
    }
  ]
}
If a material cannot be matched, use an empty materialOrderCode. Do not change the expected counts to force a match.`;

    type CreateMsgParams = Parameters<typeof anthropic.messages.create>[0];
    type ContentBlockParam = Exclude<CreateMsgParams["messages"][number]["content"], string>[number];
    const content: ContentBlockParam[] = [];
    if (resolvedMime === "application/pdf") {
      content.push({
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data: cleanBase64 },
      });
    } else if (resolvedMime.startsWith("image/")) {
      content.push({
        type: "image",
        source: { type: "base64", media_type: resolvedMime as "image/jpeg" | "image/png" | "image/webp", data: cleanBase64 },
      });
    } else {
      content.push({
        type: "text",
        text: `Uploaded packing list (${fileName}):\n\n${fileBytes.toString("utf-8").slice(0, 100_000)}`,
      });
    }
    content.push({ type: "text", text: "Read this supplier packing list and compare it with the linked invoice materials and expected quantities." });

    let extracted: Record<string, unknown>;
    try {
      const response = await anthropic.messages.create({
        model: "claude-sonnet-5-5",
        max_tokens: 8192,
        system: systemPrompt,
        messages: [{ role: "user", content }],
      });
      const text = response.content
        .filter((block): block is Extract<typeof block, { type: "text" }> => block.type === "text")
        .map((block) => block.text)
        .join("\n");
      try {
        extracted = extractJsonObject(text);
      } catch (parseError) {
        req.log.warn({ err: parseError }, "Claude returned malformed packing-list JSON; requesting one repair");
        const repaired = await anthropic.messages.create({
          model: "claude-sonnet-5-5",
          max_tokens: 8192,
          system: "Repair the supplied response into exactly one valid JSON object without changing intended values. Return JSON only.",
          messages: [{ role: "user", content: `Repair this packing-list JSON:\n\n${text}` }],
        });
        const repairedText = repaired.content
          .filter((block): block is Extract<typeof block, { type: "text" }> => block.type === "text")
          .map((block) => block.text)
          .join("\n");
        extracted = extractJsonObject(repairedText);
      }
    } catch (aiError) {
      const message = aiError instanceof Error ? aiError.message : String(aiError);
      req.log.error({ err: aiError }, "Claude supplier packing-list ingest failed");
      res.status(502).json({ error: `Claude could not process this packing list: ${message}` });
      return;
    }

    const result = comparePackingList(invoiceContext.invoice, invoiceContext.expectedMaterials, extracted);
    if (!process.env.SESSION_SECRET) {
      res.status(500).json({ error: "Server cannot sign the packing-list analysis." });
      return;
    }
    const analysisToken = signAnalysis({
      supplierInvoiceId,
      fileSha256: createHash("sha256").update(fileBytes).digest("hex"),
      resultSha256: hashJson(result),
      expiresAt: Date.now() + 30 * 60 * 1000,
    });
    res.json(IngestSupplierPackingListResponse.parse({ ...result, analysisToken }));
  } catch (error) {
    next(error);
  }
});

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

    const { supplierInvoiceId, result, document, performedBy } = parsed.data;
    if (
      !/^\/objects\/uploads\/[a-f0-9-]{36}$/i.test(document.objectPath) ||
      !ALLOWED_DOCUMENT_TYPES.has(document.contentType) ||
      document.size > MAX_DOCUMENT_BYTES
    ) {
      res.status(400).json({ error: "Invalid packing-list document metadata." });
      return;
    }
    const invoiceContext = await loadInvoiceMaterials(supplierInvoiceId);
    if (!invoiceContext) {
      res.status(404).json({ error: "The selected supplier invoice was not found." });
      return;
    }
    const [existingPackingList] = await db
      .select({ id: supplierPackingListsTable.id })
      .from(supplierPackingListsTable)
      .where(eq(supplierPackingListsTable.supplierInvoiceId, supplierInvoiceId));
    if (existingPackingList) {
      res.status(409).json({ error: "This supplier invoice already has a packing list attached." });
      return;
    }
    if (result.supplierInvoiceId !== supplierInvoiceId) {
      res.status(409).json({ error: "The packing-list analysis belongs to a different supplier invoice." });
      return;
    }
    const signedAnalysis = verifyAnalysis(result.analysisToken, supplierInvoiceId, result);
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

    const expectedTotals = invoiceContext.expectedMaterials.reduce(
      (totals, material) => ({
        bundleCount: totals.bundleCount + material.bundleCount,
        slabCount: totals.slabCount + material.slabCount,
      }),
      { bundleCount: 0, slabCount: 0 },
    );
    const expectedByCode = new Map(invoiceContext.expectedMaterials.map((material) => [material.materialOrderCode.toUpperCase(), material]));
    const seenCodes = new Set<string>();
    let lineItemsMatch = result.lineItems.length === invoiceContext.expectedMaterials.length;
    for (const line of result.lineItems) {
      const code = line.materialOrderCode.trim().toUpperCase();
      const expected = expectedByCode.get(code);
      if (
        !expected ||
        seenCodes.has(code) ||
        line.bundleCount !== expected.bundleCount ||
        line.slabCount !== expected.slabCount
      ) {
        lineItemsMatch = false;
      }
      seenCodes.add(code);
    }
    const identityMatches =
      normalizeIdentifier(result.invoiceNumber) === normalizeIdentifier(invoiceContext.invoice.vendorInvoiceNumber) &&
      normalizeIdentifier(result.containerNumber) === normalizeIdentifier(invoiceContext.invoice.containerNumber);
    const totalsMatch =
      result.expectedTotals.bundleCount === expectedTotals.bundleCount &&
      result.expectedTotals.slabCount === expectedTotals.slabCount &&
      result.reportedTotals.bundleCount === expectedTotals.bundleCount &&
      result.reportedTotals.slabCount === expectedTotals.slabCount;
    if (!result.identityMatches || !result.countsMatch || !identityMatches || !lineItemsMatch || !totalsMatch) {
      res.status(409).json({
        error: "Packing-list invoice/container identity and per-material crate/slab counts must match the linked supplier invoice before saving.",
      });
      return;
    }

    const [saved] = await db
      .insert(supplierPackingListsTable)
      .values({
        supplierInvoiceId,
        packingListNumber: result.packingListNumber,
        documentObjectPath: document.objectPath,
        documentFileName: document.fileName,
        documentMimeType: document.contentType,
        documentSize: document.size,
        totalBundleCount: expectedTotals.bundleCount,
        totalSlabCount: expectedTotals.slabCount,
        summary: result.summary,
        lineItems: result.lineItems,
        ingestedBy: performedBy,
      })
      .returning();

    res.status(201).json(CommitSupplierPackingListResponse.parse({
      id: saved!.id,
      supplierInvoiceId: saved!.supplierInvoiceId,
      documentUrl: `/api/storage/packing-lists/${saved!.id}/document`,
      documentFileName: saved!.documentFileName,
      totalBundleCount: saved!.totalBundleCount,
      totalSlabCount: saved!.totalSlabCount,
      ingestedBy: saved!.ingestedBy,
      createdAt: saved!.createdAt.toISOString(),
    }));
  } catch (error) {
    next(error);
  }
});

export default router;
