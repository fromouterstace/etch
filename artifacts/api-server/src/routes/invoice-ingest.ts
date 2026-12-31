import { Router, type IRouter, type Response } from "express";
import { and, eq } from "drizzle-orm";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { checkAiIngestQuota, checkSlabQuota, recordUsageEvent } from "../lib/usageQuotas";
import { callClaudeForTenant, type ClaudeMessageParams } from "../lib/tenant-claude";
import { finalizeTenantFileByObjectPath, isCanonicalTenantUploadPath } from "../lib/tenant-files";
import { autoSyncOrderFileToDrive } from "../lib/order-drive-sync";
import {
  db,
  suppliersTable,
  supplierContactsTable,
  supplierInvoicesTable,
  supplierInvoiceItemsTable,
  ordersTable,
  birthstonesTable,
  containersTable,
  physicalContainersTable,
  materialOrdersTable,
  bundlesTable,
  slabsTable,
  slabCostLedgerTable,
  movementMemosTable,
  procurementPlansTable,
} from "@workspace/db";
import { ObjectStorageService } from "../lib/objectStorage";
import {
  IngestSupplierInvoiceBody,
  CommitSupplierInvoiceBody,
} from "@workspace/api-zod";
import {
  buildMaterialCode,
  buildMaterialOrderCode,
  buildMaterialOrderId,
  buildBundleQbr,
  buildSlabQbr,
} from "../lib/nqt-standards";
import {
  MAX_COMMIT_INVOICE_LINE_ITEMS,
  validateInvoiceCommitWorkWithinLimits,
} from "../lib/invoice-commit-limits";
import { nextOrderOrdinalForYear } from "../lib/procurement";
import { ensureMaterialCatalogEntry } from "../lib/material-catalog";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();
const ALLOWED_DOCUMENT_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "text/plain",
  "text/csv",
]);
function parseCommitInvoiceBody(value: unknown) {
  const parsed = CommitSupplierInvoiceBody.safeParse(value);
  if (!parsed.success) return { ok: false as const, error: parsed.error.message };
  const workLimitError = validateInvoiceCommitWorkWithinLimits(parsed.data.lineItems);
  if (workLimitError) return { ok: false as const, error: workLimitError };
  return { ok: true as const, data: parsed.data };
}

async function processBoundedInvoiceLineItems<T>(
  lineItems: readonly T[],
  processLine: (index: number, lineItem: T) => Promise<void>,
): Promise<void> {
  for (let idx = 0; idx < MAX_COMMIT_INVOICE_LINE_ITEMS; idx++) {
    const lineItem = lineItems[idx];
    if (lineItem === undefined) break;
    await processLine(idx, lineItem);
  }
}

const KNOWN_MIME_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);
const FILE_EXTENSION_MIME_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  csv: "text/csv",
  txt: "text/plain",
};

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  // Strip optional markdown code fences
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1]!.trim() : trimmed;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error("Claude did not return a valid JSON object.");
  }
  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
}

function inferMimeType(fileName?: string, rawMime?: string): string {
  const normalized = (rawMime ?? "").trim().toLowerCase();
  if (normalized === "image/jpg") return "image/jpeg";
  if (KNOWN_MIME_TYPES.has(normalized) || normalized.startsWith("text/")) {
    return normalized;
  }
  const extension = (fileName ?? "").toLowerCase().split(".").pop() ?? "";
  const inferredMime = FILE_EXTENSION_MIME_TYPES[extension];
  if (inferredMime) return inferredMime;
  return normalized || "application/octet-stream";
}

function normalizeInvoiceLineItem(
  item: Record<string, unknown>,
  supplierCode: string,
  existingBirthstones: Array<{ id: number; birthstoneCode: string }>,
) {
  const stoneClassId = String(item["stoneClassId"] ?? "QTE").toUpperCase().slice(0, 6);
  const stoneSpeciesId = String(item["stoneSpeciesId"] ?? "STN").toUpperCase().slice(0, 6);
  const stoneFinishId = String(item["stoneFinishId"] ?? "POL").toUpperCase().slice(0, 6);
  const code = buildMaterialOrderCode(
    supplierCode,
    buildMaterialCode(stoneClassId, stoneSpeciesId, stoneFinishId),
  );
  const matchedBirthstone = existingBirthstones.find((birthstone) => birthstone.birthstoneCode === code);
  const numericValue = (key: string, fallback: number) => Number(item[key]) || fallback;
  const optionalCode = (key: string) => item[key] ? String(item[key]) : null;
  return {
    rawDescription: String(item["rawDescription"] ?? "Stone material"),
    stoneClassId,
    stoneClassName: String(item["stoneClassName"] ?? "Quartzite"),
    stoneSpeciesId,
    stoneSpeciesName: String(item["stoneSpeciesName"] ?? "Natural Stone"),
    stoneFinishId,
    stoneFinishName: String(item["stoneFinishName"] ?? "Polished"),
    existingBirthstoneId: matchedBirthstone?.id
      ?? (typeof item["existingBirthstoneId"] === "number" ? item["existingBirthstoneId"] : null),
    bundleCount: Math.max(1, Math.round(numericValue("bundleCount", 1))),
    totalSlabCount: Math.max(
      1,
      Math.round(Number(item["totalSlabCount"] ?? item["totalSlabs"] ?? item["slabsPerBundle"]) || 5),
    ),
    sqFtPerSlab: Math.max(1, numericValue("sqFtPerSlab", 61.67)),
    pricePerSqFt: Math.max(0, numericValue("pricePerSqFt", 95)),
    supplierBundleCode: optionalCode("supplierBundleCode"),
    supplierBlockCode: optionalCode("supplierBlockCode"),
    confidence: Math.min(1, Math.max(0, numericValue("confidence", 0.85))),
    warnings: Array.isArray(item["warnings"])
      ? item["warnings"].map((warning) => String(warning))
      : [],
  };
}

type InvoiceSupplierRecord = {
  supplierCode: string;
  name: string;
  country: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
};

function supplierMatchStatus(
  exactSupplier: InvoiceSupplierRecord | undefined,
  rawMatchStatus: unknown,
): "exact" | "fuzzy" | "new" {
  if (!exactSupplier) return "new";
  return rawMatchStatus === "fuzzy" ? "fuzzy" : "exact";
}

function proposedSupplierDetails(
  proposed: Record<string, unknown>,
  exactSupplier: InvoiceSupplierRecord | undefined,
  supplierCode: string,
) {
  const stringField = (key: string, fallback: string) =>
    String(proposed[key] ?? fallback);
  return {
    supplierCode: exactSupplier?.supplierCode ?? supplierCode,
    name: stringField("name", exactSupplier?.name ?? "Unknown Supplier"),
    country: stringField("country", exactSupplier?.country ?? ""),
    contactName: stringField("contactName", exactSupplier?.contactName ?? ""),
    contactEmail: stringField("contactEmail", exactSupplier?.contactEmail ?? ""),
    contactPhone: stringField("contactPhone", exactSupplier?.contactPhone ?? ""),
    notes: stringField("notes", ""),
  };
}

function normalizeInvoicePrompts(
  prompts: Record<string, unknown>[],
  matchStatus: "exact" | "fuzzy" | "new",
  proposedSupplier: Record<string, unknown>,
  supplierCode: string,
  organizationName: string,
) {
  const normalized = prompts.map((prompt, index) => ({
    id: String(prompt["id"] ?? `prompt-${index + 1}`),
    severity: prompt["severity"] === "critical" || prompt["severity"] === "warning"
      ? prompt["severity"] as "critical" | "warning"
      : "info" as const,
    field: String(prompt["field"] ?? "general"),
    question: String(prompt["question"] ?? "Please verify extracted invoice data."),
    recommendation: String(prompt["recommendation"] ?? "Confirm against the source document."),
  }));
  const supplierPromptExists = normalized.some((prompt) => prompt.field === "supplier");
  if (matchStatus === "new" && !supplierPromptExists) {
    normalized.unshift({
      id: "prompt-new-supplier",
      severity: "critical",
      field: "supplier",
      question: `Supplier "${String(proposedSupplier["name"] ?? supplierCode)}" does not exist in ${organizationName} yet. Confirm creating new supplier with code ${supplierCode}?`,
      recommendation:
        "Verify the 2–6 character supplier code will not collide with an existing vendor before committing.",
    });
  }
  return normalized;
}

function normalizeInvoiceMeta(meta: Record<string, unknown>, organizationSlug: string) {
  return {
    vendorInvoiceNumber: String(meta["vendorInvoiceNumber"] ?? "INV-PENDING"),
    containerNumber: String(meta["containerNumber"] ?? `${organizationSlug}26-${Math.floor(100 + Math.random() * 899)}`),
    invoiceDate: meta["invoiceDate"] ? String(meta["invoiceDate"]) : null,
    etaDate: meta["etaDate"] ? String(meta["etaDate"]) : null,
    currency: String(meta["currency"] ?? "USD"),
    totalAmount: typeof meta["totalAmount"] === "number" ? meta["totalAmount"] : null,
  };
}

function normalizeSupplierMatch(
  rawSupplier: Record<string, unknown>,
  proposed: Record<string, unknown>,
  exactSupplier: InvoiceSupplierRecord | undefined,
  supplierCode: string,
) {
  return {
    matchStatus: supplierMatchStatus(exactSupplier, rawSupplier["matchStatus"]),
    matchedSupplierCode: exactSupplier?.supplierCode ?? null,
    matchedSupplierName: exactSupplier?.name ?? null,
    confidence: Math.min(1, Math.max(0, Number(rawSupplier["confidence"]) || 0.9)),
    matchReasoning: String(
      rawSupplier["matchReasoning"] ??
        (exactSupplier
          ? `Matched existing supplier ${exactSupplier.supplierCode} (${exactSupplier.name}).`
          : "No existing supplier matched; proposing a new supplier record."),
    ),
    proposedSupplier: proposedSupplierDetails(proposed, exactSupplier, supplierCode),
  };
}

function normalizeInvoiceExtraction(
  extracted: Record<string, unknown>,
  existingSuppliers: InvoiceSupplierRecord[],
  existingBirthstones: Array<{ id: number; birthstoneCode: string }>,
  organizationName: string,
  organizationSlug: string,
) {
  const rawSupplier = (extracted["supplierMatch"] ?? {}) as Record<string, unknown>;
  const proposedSupplier = (rawSupplier["proposedSupplier"] ?? {}) as Record<string, unknown>;
  const rawMeta = (extracted["invoiceMeta"] ?? {}) as Record<string, unknown>;
  const rawItems = Array.isArray(extracted["lineItems"])
    ? extracted["lineItems"] as Record<string, unknown>[]
    : [];
  const rawPrompts = Array.isArray(extracted["integrityPrompts"])
    ? extracted["integrityPrompts"] as Record<string, unknown>[]
    : [];
  const supplierCode = String(proposedSupplier["supplierCode"] ?? "NEW")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 6) || "NEW";
  const matchedCode = String(rawSupplier["matchedSupplierCode"] ?? "").toUpperCase();
  const exactSupplier = existingSuppliers.find(
    (supplier) => supplier.supplierCode === supplierCode || supplier.supplierCode === matchedCode,
  );
  const matchStatus = exactSupplier
    ? rawSupplier["matchStatus"] === "fuzzy" ? "fuzzy" : "exact"
    : "new";
  return {
    summary: String(extracted["summary"] ?? "Invoice parsed by Claude. Review and verify all fields below."),
    supplierMatch: normalizeSupplierMatch(rawSupplier, proposedSupplier, exactSupplier, supplierCode),
    invoiceMeta: normalizeInvoiceMeta(rawMeta, organizationSlug),
    lineItems: rawItems.map((item) =>
      normalizeInvoiceLineItem(item, exactSupplier?.supplierCode ?? supplierCode, existingBirthstones),
    ),
    integrityPrompts: normalizeInvoicePrompts(
      rawPrompts,
      matchStatus,
      proposedSupplier,
      supplierCode,
      organizationName,
    ),
  };
}

function validateInvoiceIngestRequest(body: unknown, res: Response) {
  const parsed = IngestSupplierInvoiceBody.safeParse(body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return null;
  }
  const { fileBase64, invoiceText } = parsed.data;
  if (!fileBase64 && (!invoiceText || !invoiceText.trim())) {
    res.status(400).json({
      error: "Please upload an invoice file (PDF, image, or text) or paste invoice text.",
    });
    return null;
  }
  return parsed.data;
}

router.post("/suppliers/ingest-invoice", async (req, res, next) => {
  try {
    const parsed = validateInvoiceIngestRequest(req.body, res);
    if (!parsed) return;
    const { fileName, mimeType, fileBase64, invoiceText } = parsed;

    const orgId = getTenantOrgId(req);
    const aiQuota = await checkAiIngestQuota(orgId, 1);
    if (!aiQuota.allowed) {
      res.status(402).json({ code: aiQuota.code, error: aiQuota.error });
      return;
    }
    const orgName = req.tenant?.organizationName ?? "Natural Stone Distributor";
    const orgSlug = (req.tenant?.organizationSlug ?? "ORG").toUpperCase();

    const [existingSuppliers, existingBirthstones] = await Promise.all([
      db.select().from(suppliersTable).where(eq(suppliersTable.organizationId, orgId)),
      db.select().from(birthstonesTable).where(eq(birthstonesTable.organizationId, orgId)),
    ]);

    const suppliersContext = existingSuppliers.map((s) => ({
      supplierCode: s.supplierCode,
      name: s.name,
      country: s.country,
      contactEmail: s.contactEmail,
    }));

    const birthstonesContext = existingBirthstones.map((b) => ({
      id: b.id,
      birthstoneCode: b.birthstoneCode,
      supplierId: b.supplierId,
      stoneClassId: b.stoneClassId,
      stoneClassName: b.stoneClassName,
      stoneSpeciesId: b.stoneSpeciesId,
      stoneSpeciesName: b.stoneSpeciesName,
      stoneFinishId: b.stoneFinishId,
      stoneFinishName: b.stoneFinishName,
      defaultPricePerSqFt: b.defaultPricePerSqFt,
    }));

    const systemPrompt = `You are the ${orgName} (${orgSlug}) etch Claude Invoice Ingest specialist.
Your job is to read a stone supplier invoice or packing list with extreme care for DATA INTEGRITY, map it to existing ${orgName} suppliers and material_order_code values whenever possible, or propose clean new material_order_code values when no match exists, and actively surface every ambiguity, assumption, unit conversion (e.g. m² to sq ft where 1 m² = 10.7639 sq ft), missing field, or new entity creation as explicit integrityPrompts so the human operator verifies before committing to PostgreSQL. Always refer to the 12-character supplier+class+species+finish code as material_order_code (never "Birthstone" or "Birthstones") in every summary, warning, and integrityPrompt.

Quantity rules:
- bundleCount is the number of crates/bundles on this material line.
- totalSlabCount is the total slabs across the entire material line, not slabs per crate. For example, "2 crates - 11 slabs" means bundleCount=2 and totalSlabCount=11, never 22.
- Keep the stated total slab count independent from the crate count. If the invoice is ambiguous, use the best-supported total and add a warning/integrity prompt instead of multiplying counts.

etch material_order_code Standard:
- supplierCode: 2–6 uppercase letters/digits (e.g. TGM, VEX, ITL, BRG)
- stoneClassId: 3-letter code (GRA = Granite, QTE = Quartzite, MRB = Marble, DOL = Dolomite, ONX = Onyx, QTZ = Quartz, SOA = Soapstone)
- stoneSpeciesId: 3-letter code (e.g. TAJ = Taj Mahal, BEL = Bellagio, MAS = Maestro, CVI = Calacatta Viola)
- stoneFinishId: 3-letter code (LTH = Leathered, POL = Polished, RIV = River Washed, HON = Honed, SAT = Satin)

Existing ${orgName} Suppliers in database:
${JSON.stringify(suppliersContext, null, 2)}

Existing ${orgName} material_order_code entries in database:
${JSON.stringify(birthstonesContext, null, 2)}

Return ONLY a single valid JSON object (no prose outside JSON) matching this exact structure:
{
  "summary": "1-2 sentence plain-English summary of what was read from the invoice",
  "supplierMatch": {
    "matchStatus": "exact" | "fuzzy" | "new",
    "matchedSupplierCode": "string or null",
    "matchedSupplierName": "string or null",
    "confidence": 0.0 to 1.0,
    "matchReasoning": "Why this matched an existing supplier or why a new supplier is proposed",
    "proposedSupplier": {
      "supplierCode": "2-6 uppercase code",
      "name": "Full supplier company name",
      "country": "Country / region or empty string",
      "contactName": "Contact person or empty string",
      "contactEmail": "Email or empty string",
      "contactPhone": "Phone or empty string",
      "notes": "Relevant terms/notes or empty string"
    }
  },
  "invoiceMeta": {
    "vendorInvoiceNumber": "Invoice number from document (or proposed placeholder if missing)",
    "containerNumber": "Container ID from document (or proposed ${orgSlug}26-XXX if missing)",
    "invoiceDate": "YYYY-MM-DD or null",
    "etaDate": "YYYY-MM-DD or null",
    "currency": "USD",
    "totalAmount": number or null
  },
  "lineItems": [
    {
      "rawDescription": "Exact description from the invoice",
      "stoneClassId": "3-letter uppercase",
      "stoneClassName": "e.g. Quartzite",
      "stoneSpeciesId": "3-letter uppercase",
      "stoneSpeciesName": "e.g. Taj Mahal",
      "stoneFinishId": "3-letter uppercase",
      "stoneFinishName": "e.g. Leathered",
      "existingBirthstoneId": number or null,
      "bundleCount": integer >= 1 (number of crates on this material line),
      "totalSlabCount": integer >= 1 (total number of slabs across all crates on this material line),
      "sqFtPerSlab": number (default ~61.67 if dimensions not listed),
      "pricePerSqFt": number (USD per sq ft),
      "supplierBundleCode": "string or null",
      "supplierBlockCode": "string or null",
      "confidence": 0.0 to 1.0,
      "warnings": ["specific warning if any value was estimated or converted"]
    }
  ],
  "integrityPrompts": [
    {
      "id": "prompt-1",
      "severity": "info" | "warning" | "critical",
      "field": "supplier | container | pricing | birthstone | quantities",
      "question": "Clear question asking the user to verify a specific data-integrity point",
      "recommendation": "What you recommend the user check or confirm"
    }
  ]
}

Keep the JSON concise so it stays well below the output token limit:
- summary: at most 2 short sentences; matchReasoning and notes: at most 1 short sentence each.
- warnings: include only material verification items, with at most 3 short warnings per line item.
- integrityPrompts: include at most 4 concise prompts, prioritizing entity/consignee mismatch, quantity or unit conversion, and uncertain dates.
- Do not repeat the same warning in both lineItems and integrityPrompts unless the prompt asks the operator to make a decision.
Always include at least 1 helpful integrityPrompt (especially if a new supplier will be created, if container number was missing/inferred, if m² was converted to sq ft, or if a new material_order_code is proposed).`;

    type CreateMsgParams = ClaudeMessageParams;
    type ContentBlockParam = Exclude<CreateMsgParams["messages"][number]["content"], string>[number];
    const buildContentBlocks = (): { contentBlocks: ContentBlockParam[]; error?: string } => {
      const contentBlocks: ContentBlockParam[] = [];
      if (fileBase64) {
        const resolvedMime = inferMimeType(fileName, mimeType);
        const cleanBase64 = fileBase64.includes(",")
          ? fileBase64.split(",")[1]!
          : fileBase64;
        if (resolvedMime === "application/pdf") {
          contentBlocks.push({
            type: "document",
            source: { type: "base64", media_type: "application/pdf", data: cleanBase64 },
          });
        } else if (["image/png", "image/jpeg", "image/webp", "image/gif"].includes(resolvedMime)) {
          contentBlocks.push({
            type: "image",
            source: { type: "base64", media_type: resolvedMime as "image/png" | "image/jpeg" | "image/webp" | "image/gif", data: cleanBase64 },
          });
        } else if (resolvedMime.startsWith("text/") || resolvedMime === "application/json") {
          const decoded = Buffer.from(cleanBase64, "base64").toString("utf-8").slice(0, 100_000);
          contentBlocks.push({ type: "text", text: `Uploaded file (${fileName ?? "invoice.txt"}):\n\n${decoded}` });
        } else {
          return {
            contentBlocks,
            error: `Unsupported file type "${fileName ?? resolvedMime}". Please upload a PDF, PNG, JPG, WEBP, CSV, or TXT file, or paste the invoice text directly.`,
          };
        }
      }
      if (invoiceText && invoiceText.trim()) {
        contentBlocks.push({ type: "text", text: `Invoice content:\n\n${invoiceText.trim()}` });
      }
      contentBlocks.push({
        type: "text",
        text: "Analyze this supplier invoice thoroughly and return the structured JSON object with supplier matching, material_order_code line items, and data integrity prompts.",
      });
      return { contentBlocks };
    };
    const builtContent = buildContentBlocks();
    if (builtContent.error) {
      res.status(400).json({ error: builtContent.error });
      return;
    }
    const { contentBlocks } = builtContent;

    req.log.info(
      { fileName, mimeType, hasFile: Boolean(fileBase64), textLen: invoiceText?.length ?? 0 },
      "Calling Claude Sonnet 5.5 for supplier invoice ingest",
    );

    const requestExtraction = async (): Promise<Record<string, unknown> | null> => {
      try {
        const response = await callClaudeForTenant({
          organizationId: orgId,
          purpose: "invoice_ingest",
          actorId: req.user?.id,
          max_tokens: 8192,
          system: systemPrompt,
          messages: [{ role: "user", content: contentBlocks }],
        });
        const textOutput = response.content
          .filter((block): block is Extract<typeof block, { type: "text" }> => block.type === "text")
          .map((block) => block.text)
          .join("\n");
        try {
          return extractJsonObject(textOutput);
        } catch (parseErr) {
          req.log.warn(
            { err: parseErr, stopReason: response.stop_reason },
            "Claude returned malformed invoice JSON; requesting one repair",
          );
          const repairResponse = await callClaudeForTenant({
            organizationId: orgId,
            purpose: "invoice_ingest",
            actorId: req.user?.id,
            max_tokens: 8192,
            system:
              "Repair the supplied content into exactly one valid JSON object. Preserve its intended values and structure. Do not add markdown fences or prose. If a value is absent, use null, an empty string, or an empty array as appropriate. Return JSON only.",
            messages: [{
              role: "user",
              content: `The following response was intended to be a JSON object but could not be parsed. Repair its JSON syntax without changing the intended data:\n\n${textOutput}`,
            }],
          });
          const repairedText = repairResponse.content
            .filter((block): block is Extract<typeof block, { type: "text" }> => block.type === "text")
            .map((block) => block.text)
            .join("\n");
          return extractJsonObject(repairedText);
        }
      } catch (aiErr) {
        const msg = aiErr instanceof Error ? aiErr.message : String(aiErr);
        req.log.error({ err: aiErr }, "Claude invoice ingest failed");
        res.status(502).json({ error: `Claude could not process this invoice: ${msg}` });
        return null;
      }
    };
    const extracted = await requestExtraction();
    if (!extracted) return;

    const normalized = normalizeInvoiceExtraction(
      extracted,
      existingSuppliers,
      existingBirthstones,
      orgName,
      orgSlug,
    );
    await recordUsageEvent(orgId, "ai_invoice_ingest", 1, fileName ?? "pasted-invoice");
    res.json(normalized);
  } catch (err) {
    next(err);
  }
});

router.post("/suppliers/commit-invoice", async (req, res, next) => {
  try {
    const parsed = parseCommitInvoiceBody(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const {
      createNewSupplier,
      supplier,
      invoiceMeta,
      lineItems,
      performedBy,
      document,
    } = parsed.data;

    const orgId = getTenantOrgId(req);

    const verifyDocument = async (): Promise<boolean> => {
      if (!document) return true;
      if (!req.isAuthenticated()) {
        res.status(401).json({ error: "Login is required to attach invoice documents." });
        return false;
      }
      if (
        !isCanonicalTenantUploadPath(document.objectPath, orgId) ||
        !ALLOWED_DOCUMENT_TYPES.has(document.contentType) ||
        document.size > 20 * 1024 * 1024
      ) {
        res.status(400).json({ error: "Invalid invoice document metadata." });
        return false;
      }
      try {
        await objectStorageService.getObjectEntityFile(document.objectPath);
      } catch {
        res.status(400).json({ error: "The uploaded invoice document could not be found." });
        return false;
      }
      return true;
    };
    if (!(await verifyDocument())) return;

    if (lineItems.some((item) => item.totalSlabCount < item.bundleCount)) {
      res.status(400).json({ error: "Each crate must contain at least one slab. Check the material-line crate and total-slab counts." });
      return;
    }

    const totalIncomingSlabs = lineItems.reduce((sum, item) => sum + item.totalSlabCount, 0);
    const slabQuota = await checkSlabQuota(orgId, totalIncomingSlabs);
    if (!slabQuota.allowed) {
      res.status(402).json({ code: slabQuota.code, error: slabQuota.error });
      return;
    }

    const supplierCode = supplier.supplierCode.trim().toUpperCase();
    const supplierName = supplier.name.trim();
    const containerId = invoiceMeta.containerNumber
      .trim()
      .toUpperCase()
      .replace(/-\d+$/, "")
      .replace(/[\s-]/g, "");
    if (!/^[A-Z]{4}[0-9]{7}$/.test(containerId)) {
      res.status(400).json({
        error: "The supplier document must identify a physical container using four letters followed by seven digits.",
      });
      return;
    }
    const [existingPhysicalContainer] = await db
      .select({ id: physicalContainersTable.id })
      .from(physicalContainersTable)
      .where(
        and(
          eq(physicalContainersTable.organizationId, orgId),
          eq(physicalContainersTable.containerId, containerId),
        ),
      )
      .limit(1);
    if (existingPhysicalContainer) {
      res.status(409).json({
        error: `Physical container ${containerId} is already registered for this organization.`,
      });
      return;
    }
    const supplierFields = (() => ({
      country: supplier.country?.trim() || null,
      contactName: supplier.contactName?.trim() || null,
      contactEmail: supplier.contactEmail?.trim() || null,
      contactPhone: supplier.contactPhone?.trim() || null,
      notes: supplier.notes?.trim() || null,
    }))();

    // 1. Resolve or create supplier
    let supplierCreated = false;
    const createSupplierIfMissing = async () => {
      const existingSup = await db
        .select()
        .from(suppliersTable)
        .where(and(eq(suppliersTable.organizationId, orgId), eq(suppliersTable.supplierCode, supplierCode)));
      if (existingSup.length === 0) {
        const [newSupplier] = await db.insert(suppliersTable).values({
          organizationId: orgId,
          supplierCode,
          name: supplierName,
          ...supplierFields,
        }).returning();
        if (supplierFields.contactName) {
          await db.insert(supplierContactsTable).values({
            organizationId: orgId,
            supplierId: newSupplier!.id,
            name: supplierFields.contactName,
            email: supplierFields.contactEmail,
            phone: supplierFields.contactPhone,
            isPrimary: true,
          });
        }
        supplierCreated = true;
      } else if (createNewSupplier) {
        // Already exists — keep existing record without duplicating
        supplierCreated = false;
      }
    };
    await createSupplierIfMissing();

    // 2. Create one supplier order parent (N-one is per-supplier per tenant per calendar year).
    const resolveOrderCode = async () => {
      const normalizedSupplier = supplierCode.trim().toUpperCase();
      const [previousOrders, previousInvoices, previousPlans] = await Promise.all([
        db
          .select({ orderCode: ordersTable.orderCode })
          .from(ordersTable)
          .where(and(eq(ordersTable.organizationId, orgId), eq(ordersTable.supplierCode, normalizedSupplier))),
        db
          .select({ orderCode: supplierInvoicesTable.orderCode })
          .from(supplierInvoicesTable)
          .where(eq(supplierInvoicesTable.organizationId, orgId)),
        db
          .select({ orderOrdinal: procurementPlansTable.orderOrdinal })
          .from(procurementPlansTable)
          .where(and(eq(procurementPlansTable.organizationId, orgId), eq(procurementPlansTable.supplierCode, normalizedSupplier))),
      ]);
      const matchingInvoiceCodes = previousInvoices
        .map((row) => row.orderCode)
        .filter((code) => code?.toUpperCase().endsWith(`.${normalizedSupplier}`));
      return nextOrderOrdinalForYear([
        ...previousOrders.map((row) => row.orderCode),
        ...matchingInvoiceCodes,
        ...previousPlans.map((row) => row.orderOrdinal),
      ]);
    };
    const createSupplierInvoice = async (orderId: number, supplierId: number | null, orderCode: string) =>
      db
        .insert(supplierInvoicesTable)
        .values({
          organizationId: orgId,
          orderId,
          supplierId,
          orderCode,
          supplierCode,
          supplierName,
          vendorInvoiceNumber: invoiceMeta.vendorInvoiceNumber.trim(),
          containerNumber: invoiceMeta.containerNumber.trim().toUpperCase(),
          denCode: "0.0.1",
          movementStage: -1,
          invoiceDate: invoiceMeta.invoiceDate ?? null,
          etaDate: invoiceMeta.etaDate ?? null,
          currency: invoiceMeta.currency || "USD",
          totalAmount: invoiceMeta.totalAmount ?? null,
          ingestedBy: performedBy,
          documentObjectPath: document?.objectPath ?? null,
          documentFileName: document?.fileName ?? null,
          documentMimeType: document?.contentType ?? null,
          documentSize: document?.size ?? null,
        })
        .returning();
    const createSupplierOrder = async () => {
    const nextOrderOrdinal = await resolveOrderCode();
    const totalCrates = lineItems.reduce((sum, item) => sum + item.bundleCount, 0);
    const orderCode = `${nextOrderOrdinal}.${totalCrates}.${supplierCode}`;
    const [supplierRow] = await db
      .select({ id: suppliersTable.id })
      .from(suppliersTable)
      .where(and(eq(suppliersTable.organizationId, orgId), eq(suppliersTable.supplierCode, supplierCode)));
    const [orderRow] = await db
      .insert(ordersTable)
      .values({
        organizationId: orgId,
        orderCode,
        supplierId: supplierRow?.id ?? null,
        supplierCode,
        supplierName,
        containerNumber: containerId,
        denCode: "0.0.1",
        movementStage: -1,
        etaDate: invoiceMeta.etaDate ?? null,
        status: 1,
      })
      .returning();
    const [invoiceRow] = await createSupplierInvoice(
      orderRow!.id,
      supplierRow?.id ?? null,
      orderCode,
    );
    return { orderCode, orderRow, invoiceRow, nextOrderOrdinal };
    };
    const { orderCode, orderRow, invoiceRow, nextOrderOrdinal } = await createSupplierOrder();
    if (document) {
      await finalizeTenantFileByObjectPath({
        organizationId: orgId,
        objectPath: document.objectPath,
        originalName: document.fileName,
        mimeType: document.contentType,
        sizeBytes: document.size,
        uploadedBy: req.user?.id ?? null,
      });
      void autoSyncOrderFileToDrive({
        organizationId: orgId,
        objectPath: document.objectPath,
        originalName: `${orderCode}_invoice_${document.fileName}`,
        mimeType: document.contentType,
        orderCode,
        category: "documents",
        logger: req.log,
      });
    }
    const [physicalContainer] = await db
      .insert(physicalContainersTable)
      .values({
        organizationId: orgId,
        orderRowId: orderRow!.id,
        supplierInvoiceId: invoiceRow!.id,
        containerId,
        vendorInvoiceNumber: invoiceMeta.vendorInvoiceNumber.trim(),
        etaDate: invoiceMeta.etaDate ?? null,
        denCode: "0.0.1",
        movementStage: -1,
        status: 1,
      })
      .returning();

    const birthstonesCreated: string[] = [];
    const containersCreated: string[] = [];
    const createdBundles: Array<{
      bundleId: number;
      bundleQbrId: string;
      lineItemIndex: number;
      bundleSeq: number;
    }> = [];
    let bundlesCreated = 0;
    let slabsCreated = 0;

    // Pre-aggregate totals per material_order_code so duplicate-code invoice lines
    // (e.g. two pricing tiers of the same stone in one container) share one canonical
    // material_order while preserving separate invoice line items and sequential bundleSeqs.
    const totalsByCode = new Map<string, { bundleCount: number; slabCount: number }>();
    for (const item of lineItems) {
      const code = buildMaterialOrderCode(
        supplierCode,
        buildMaterialCode(item.stoneClassId, item.stoneSpeciesId, item.stoneFinishId),
      );
      const prev = totalsByCode.get(code) ?? { bundleCount: 0, slabCount: 0 };
      totalsByCode.set(code, {
        bundleCount: prev.bundleCount + item.bundleCount,
        slabCount: prev.slabCount + item.totalSlabCount,
      });
    }
    const materialOrderByCode = new Map<
      string,
      {
        rawContainer: typeof containersTable.$inferSelect;
        materialOrder: typeof materialOrdersTable.$inferSelect;
        materialOrderId: string;
        nextBundleSeq: number;
      }
    >();

    // 3. Create one canonical material-order container per unique material_order_code under the parent order.
    const processMaterialLine = async (idx: number, item: (typeof lineItems)[number]) => {
      const bsCode = buildMaterialOrderCode(
        supplierCode,
        buildMaterialCode(
          item.stoneClassId,
          item.stoneSpeciesId,
          item.stoneFinishId,
        ),
      );

      await db.transaction((tx) => ensureMaterialCatalogEntry(tx, {
        organizationId: orgId,
        stoneSupplierId: supplierCode,
        supplierName,
        stoneClassId: item.stoneClassId,
        stoneClassName: item.stoneClassName,
        stoneSpeciesId: item.stoneSpeciesId,
        stoneSpeciesName: item.stoneSpeciesName,
        stoneFinishId: item.stoneFinishId,
        stoneFinishName: item.stoneFinishName,
        defaultPricePerSqFt: item.pricePerSqFt,
      }));

      let [bs] = await db
        .select()
        .from(birthstonesTable)
        .where(and(eq(birthstonesTable.organizationId, orgId), eq(birthstonesTable.birthstoneCode, bsCode)));

      if (!bs) {
        const [newBs] = await db
          .insert(birthstonesTable)
          .values({
            organizationId: orgId,
            supplierId: supplierCode,
            supplierName,
            stoneClassId: item.stoneClassId.toUpperCase(),
            stoneClassName: item.stoneClassName,
            stoneSpeciesId: item.stoneSpeciesId.toUpperCase(),
            stoneSpeciesName: item.stoneSpeciesName,
            stoneFinishId: item.stoneFinishId.toUpperCase(),
            stoneFinishName: item.stoneFinishName,
            birthstoneCode: bsCode,
            defaultPricePerSqFt: item.pricePerSqFt,
          })
          .returning();
        bs = newBs!;
        birthstonesCreated.push(bsCode);
      }

      let group = materialOrderByCode.get(bs.birthstoneCode);
      if (!group) {
        const baseContainer = invoiceMeta.containerNumber.trim().toUpperCase();
        let candidateContainerNum =
          totalsByCode.size > 1 ? `${baseContainer}-${materialOrderByCode.size + 1}` : baseContainer;

        const existingContainer = await db
          .select()
          .from(containersTable)
          .where(and(eq(containersTable.organizationId, orgId), eq(containersTable.containerNumber, candidateContainerNum)));
        if (existingContainer.length > 0) {
          candidateContainerNum = `${candidateContainerNum}-${Date.now().toString().slice(-3)}`;
        }

        const agg = totalsByCode.get(bs.birthstoneCode) ?? {
          bundleCount: item.bundleCount,
          slabCount: item.totalSlabCount,
        };
        const materialOrderId = buildMaterialOrderId(
          nextOrderOrdinal,
          agg.bundleCount,
          bs.birthstoneCode,
        );
        const [rawContainer] = await db
          .insert(containersTable)
          .values({
            organizationId: orgId,
            orderId: orderRow!.id,
            containerNumber: candidateContainerNum,
            vendorInvoiceNumber: invoiceMeta.vendorInvoiceNumber.trim(),
            supplierInvoiceId: invoiceRow!.id,
            birthstoneId: bs.id,
            qbrContainerId: materialOrderId,
            whId: 0,
            denCode: "0.0.1",
            movementStage: -1,
            etaDate: invoiceMeta.etaDate ?? null,
            status: 1,
          })
          .returning();
        const [materialOrder] = await db
          .insert(materialOrdersTable)
          .values({
            organizationId: orgId,
            orderRowId: orderRow!.id,
            physicalContainerRowId: physicalContainer!.id,
            supplierInvoiceId: invoiceRow!.id,
            materialOrderId,
            materialOrderCode: bs.birthstoneCode,
            bundleCount: agg.bundleCount,
            slabCount: agg.slabCount,
            status: 1,
            legacyContainerRowId: rawContainer!.id,
          })
          .returning();
        containersCreated.push(candidateContainerNum);
        group = {
          rawContainer: rawContainer!,
          materialOrder: materialOrder!,
          materialOrderId,
          nextBundleSeq: 1,
        };
        materialOrderByCode.set(bs.birthstoneCode, group);
      }

      const { rawContainer, materialOrder, materialOrderId } = group;

      const invoicedSqft = Math.round(item.totalSlabCount * item.sqFtPerSlab * 100) / 100;
      const lineTotal = Math.round(invoicedSqft * item.pricePerSqFt * 100) / 100;
      const [invoiceItemRow] = await db
        .insert(supplierInvoiceItemsTable)
        .values({
          organizationId: orgId,
          supplierInvoiceId: invoiceRow!.id,
          materialOrderRowId: materialOrder.id,
          legacyMaterialOrderRowId: rawContainer.id,
          birthstoneId: bs.id,
          lineNumber: idx + 1,
          materialOrderId,
          productDescription: `${item.stoneSpeciesName} ${item.stoneFinishName}`,
          bundleCount: item.bundleCount,
          slabCount: item.totalSlabCount,
          invoicedSqm: Math.round((invoicedSqft / 10.7639104167) * 10000) / 10000,
          invoicedSqft,
          unitPricePerSqm: Math.round(item.pricePerSqFt * 10.7639104167 * 100) / 100,
          unitPricePerSqft: item.pricePerSqFt,
          lineTotal,
        })
        .returning();

      const slabsPerCrate = Math.floor(item.totalSlabCount / item.bundleCount);
      const extraSlabs = item.totalSlabCount % item.bundleCount;
      for (let localSeq = 1; localSeq <= item.bundleCount; localSeq++) {
        const bSeq = group.nextBundleSeq;
        group.nextBundleSeq += 1;
        const bundleQbrId = `${materialOrderId}.${bSeq}`;
        const [bundle] = await db
          .insert(bundlesTable)
          .values({
            organizationId: orgId,
            orderId: orderRow!.id,
            containerId: rawContainer.id,
            materialOrderRowId: materialOrder.id,
            physicalContainerRowId: physicalContainer!.id,
            bundleSeq: bSeq,
            qbrBundleId: bundleQbrId,
            qbrLeftRef: buildBundleQbr(containerId, materialOrderId, bSeq).qbrLeftRef,
            supplierBundleCode: item.supplierBundleCode ?? null,
            supplierBlockCode: item.supplierBlockCode ?? null,
            whId: 0,
            denCode: "0.0.1",
            movementStage: -1,
            status: 1,
          })
          .returning();
        bundlesCreated += 1;
        createdBundles.push({
          bundleId: bundle!.id,
          bundleQbrId: bundle!.qbrBundleId,
          lineItemIndex: idx,
          bundleSeq: localSeq,
        });

        const slabRows = [];
        const slabsInCrate = slabsPerCrate + (localSeq <= extraSlabs ? 1 : 0);
        for (let sSeq = 1; sSeq <= slabsInCrate; sSeq++) {
          const qbrSlabId = `${materialOrderId}.${bSeq}.${sSeq}`;
          const estSqft = Math.round(item.sqFtPerSlab * 100) / 100;
          slabRows.push({
            organizationId: orgId,
            bundleId: bundle!.id,
            containerId: rawContainer.id,
            materialOrderRowId: materialOrder.id,
            physicalContainerRowId: physicalContainer!.id,
            birthstoneId: bs.id,
            slabSeq: sSeq,
            qbrSlabId,
            qbrRightRef: buildSlabQbr(containerId, materialOrderId, bSeq, sSeq).qbrRightRef,
            slabWidth: 120,
            slabHeight: 74,
            slabSqft: estSqft,
            slabCostBasis: Math.round(estSqft * item.pricePerSqFt * 100) / 100,
            whId: 0,
            denCode: "0.0.1",
            movementStage: -1,
            status: 1,
          });
        }
        if (slabRows.length > 0) {
          const insertedSlabs = await db.insert(slabsTable).values(slabRows).returning();
          slabsCreated += insertedSlabs.length;
          await db.insert(slabCostLedgerTable).values(
            insertedSlabs.map((slab) => ({
              organizationId: orgId,
              slabId: slab.id,
              supplierInvoiceItemId: invoiceItemRow!.id,
              unitCostPerSqft: item.pricePerSqFt,
              costBasis: slab.slabCostBasis ?? Math.round(slab.sqFt * item.pricePerSqFt * 100) / 100,
            })),
          );
        }
      }

      await db.insert(movementMemosTable).values({
        organizationId: orgId,
        entityType: "container",
        entityId: rawContainer.id,
        entityRef: rawContainer.containerNumber,
        version: 1,
        fromDen: "0.0.0",
        toDen: "0.0.1",
        fromStage: -2,
        toStage: -1,
        eventLabel: `Approved Material Orders; Awaiting Export — Ingested via Claude from Invoice ${invoiceMeta.vendorInvoiceNumber}`,
        performedBy,
        isRollback: false,
        qaConfirmed: true,
        notes: `Order ${orderCode} · material ${materialOrderId} · ${item.bundleCount} crate(s) / ${item.totalSlabCount} total slabs`,
      });
    };
    await processBoundedInvoiceLineItems(lineItems, processMaterialLine);

    res.status(201).json({
      invoiceId: invoiceRow!.id,
      orderCode,
      denCode: "0.0.1",
      supplierCreated,
      supplierCode,
      supplierName,
      birthstonesCreated,
      containersCreated,
      bundlesCreated,
      createdBundles,
      slabsCreated,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
