import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { checkAiIngestQuota, checkSlabQuota, recordUsageEvent } from "../lib/usageQuotas";
import { anthropic } from "@workspace/integrations-anthropic-ai";
import {
  db,
  suppliersTable,
  supplierContactsTable,
  supplierInvoicesTable,
  supplierInvoiceItemsTable,
  ordersTable,
  birthstonesTable,
  containersTable,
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
  buildBirthstoneCode,
} from "../lib/nqt-standards";
import { nextOrderOrdinalForYear } from "../lib/procurement";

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
  if (
    normalized === "application/pdf" ||
    normalized === "image/png" ||
    normalized === "image/jpeg" ||
    normalized === "image/webp" ||
    normalized === "image/gif" ||
    normalized.startsWith("text/")
  ) {
    return normalized;
  }
  const lower = (fileName ?? "").toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".txt")) return "text/plain";
  return normalized || "application/octet-stream";
}

router.post("/suppliers/ingest-invoice", async (req, res, next) => {
  try {
    const parsed = IngestSupplierInvoiceBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const { fileName, mimeType, fileBase64, invoiceText } = parsed.data;
    if (!fileBase64 && (!invoiceText || !invoiceText.trim())) {
      res.status(400).json({
        error: "Please upload an invoice file (PDF, image, or text) or paste invoice text.",
      });
      return;
    }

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
Your job is to read a stone supplier invoice or packing list with extreme care for DATA INTEGRITY, map it to existing ${orgName} suppliers and Birthstone codes whenever possible, or propose clean new codes when no match exists, and actively surface every ambiguity, assumption, unit conversion (e.g. m² to sq ft where 1 m² = 10.7639 sq ft), missing field, or new entity creation as explicit integrityPrompts so the human operator verifies before committing to PostgreSQL.

Quantity rules:
- bundleCount is the number of crates/bundles on this material line.
- totalSlabCount is the total slabs across the entire material line, not slabs per crate. For example, "2 crates - 11 slabs" means bundleCount=2 and totalSlabCount=11, never 22.
- Keep the stated total slab count independent from the crate count. If the invoice is ambiguous, use the best-supported total and add a warning/integrity prompt instead of multiplying counts.

etch Birthstone Standard:
- supplierCode: 2–6 uppercase letters/digits (e.g. TGM, VEX, ITL, BRG)
- stoneClassId: 3-letter code (GRA = Granite, QTE = Quartzite, MRB = Marble, DOL = Dolomite, ONX = Onyx, QTZ = Quartz, SOA = Soapstone)
- stoneSpeciesId: 3-letter code (e.g. TAJ = Taj Mahal, BEL = Bellagio, MAS = Maestro, CVI = Calacatta Viola)
- stoneFinishId: 3-letter code (LTH = Leathered, POL = Polished, RIV = River Washed, HON = Honed, SAT = Satin)

Existing ${orgName} Suppliers in database:
${JSON.stringify(suppliersContext, null, 2)}

Existing ${orgName} Birthstones in database:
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
Always include at least 1 helpful integrityPrompt (especially if a new supplier will be created, if container number was missing/inferred, if m² was converted to sq ft, or if a new Birthstone code is proposed).`;

    type CreateMsgParams = Parameters<typeof anthropic.messages.create>[0];
    type ContentBlockParam = Exclude<CreateMsgParams["messages"][number]["content"], string>[number];
    const contentBlocks: ContentBlockParam[] = [];

    if (fileBase64) {
      const resolvedMime = inferMimeType(fileName, mimeType);
      const cleanBase64 = fileBase64.includes(",")
        ? fileBase64.split(",")[1]!
        : fileBase64;

      if (resolvedMime === "application/pdf") {
        contentBlocks.push({
          type: "document",
          source: {
            type: "base64",
            media_type: "application/pdf",
            data: cleanBase64,
          },
        });
      } else if (
        resolvedMime === "image/png" ||
        resolvedMime === "image/jpeg" ||
        resolvedMime === "image/webp" ||
        resolvedMime === "image/gif"
      ) {
        contentBlocks.push({
          type: "image",
          source: {
            type: "base64",
            media_type: resolvedMime,
            data: cleanBase64,
          },
        });
      } else if (resolvedMime.startsWith("text/") || resolvedMime === "application/json") {
        const decoded = Buffer.from(cleanBase64, "base64").toString("utf-8").slice(0, 100_000);
        contentBlocks.push({
          type: "text",
          text: `Uploaded file (${fileName ?? "invoice.txt"}):\n\n${decoded}`,
        });
      } else {
        res.status(400).json({
          error: `Unsupported file type "${fileName ?? resolvedMime}". Please upload a PDF, PNG, JPG, WEBP, CSV, or TXT file, or paste the invoice text directly.`,
        });
        return;
      }
    }

    if (invoiceText && invoiceText.trim()) {
      contentBlocks.push({
        type: "text",
        text: `Invoice content:\n\n${invoiceText.trim()}`,
      });
    }

    contentBlocks.push({
      type: "text",
      text: "Analyze this supplier invoice thoroughly and return the structured JSON object with supplier matching, Birthstone line items, and data integrity prompts.",
    });

    req.log.info(
      { fileName, mimeType, hasFile: Boolean(fileBase64), textLen: invoiceText?.length ?? 0 },
      "Calling Claude Sonnet 5.5 for supplier invoice ingest",
    );

    let extracted: Record<string, unknown>;
    try {
      const response = await anthropic.messages.create({
        model: "claude-sonnet-5-5",
        max_tokens: 8192,
        system: systemPrompt,
        messages: [
          {
            role: "user",
            content: contentBlocks,
          },
        ],
      });

      const textOutput = response.content
        .filter((block): block is Extract<typeof block, { type: "text" }> => block.type === "text")
        .map((block) => block.text)
        .join("\n");

      try {
        extracted = extractJsonObject(textOutput);
      } catch (parseErr) {
        req.log.warn(
          { err: parseErr, stopReason: response.stop_reason },
          "Claude returned malformed invoice JSON; requesting one repair",
        );
        const repairResponse = await anthropic.messages.create({
          model: "claude-sonnet-5-5",
          max_tokens: 8192,
          system:
            "Repair the supplied content into exactly one valid JSON object. Preserve its intended values and structure. Do not add markdown fences or prose. If a value is absent, use null, an empty string, or an empty array as appropriate. Return JSON only.",
          messages: [
            {
              role: "user",
              content: `The following response was intended to be a JSON object but could not be parsed. Repair its JSON syntax without changing the intended data:\n\n${textOutput}`,
            },
          ],
        });
        const repairedText = repairResponse.content
          .filter(
            (block): block is Extract<typeof block, { type: "text" }> =>
              block.type === "text",
          )
          .map((block) => block.text)
          .join("\n");
        extracted = extractJsonObject(repairedText);
      }
    } catch (aiErr) {
      const msg = aiErr instanceof Error ? aiErr.message : String(aiErr);
      req.log.error({ err: aiErr }, "Claude invoice ingest failed");
      res.status(502).json({
        error: `Claude could not process this invoice: ${msg}`,
      });
      return;
    }

    // Normalize & guarantee required shape so frontend never crashes
    const rawSup = (extracted["supplierMatch"] ?? {}) as Record<string, unknown>;
    const rawProp = (rawSup["proposedSupplier"] ?? {}) as Record<string, unknown>;
    const rawMeta = (extracted["invoiceMeta"] ?? {}) as Record<string, unknown>;
    const rawItems = Array.isArray(extracted["lineItems"])
      ? (extracted["lineItems"] as Record<string, unknown>[])
      : [];
    const rawPrompts = Array.isArray(extracted["integrityPrompts"])
      ? (extracted["integrityPrompts"] as Record<string, unknown>[])
      : [];

    const supCode = String(rawProp["supplierCode"] ?? "NEW")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 6) || "NEW";

    const exactDbSupplier = existingSuppliers.find(
      (s) =>
        s.supplierCode === supCode ||
        s.supplierCode === String(rawSup["matchedSupplierCode"] ?? "").toUpperCase(),
    );

    const matchStatus = exactDbSupplier
      ? rawSup["matchStatus"] === "fuzzy"
        ? "fuzzy"
        : "exact"
      : "new";

    const normalizedLineItems = rawItems.map((item) => {
      const stoneClassId = String(item["stoneClassId"] ?? "QTE").toUpperCase().slice(0, 6);
      const stoneSpeciesId = String(item["stoneSpeciesId"] ?? "STN").toUpperCase().slice(0, 6);
      const stoneFinishId = String(item["stoneFinishId"] ?? "POL").toUpperCase().slice(0, 6);
      const code = buildBirthstoneCode(
        exactDbSupplier?.supplierCode ?? supCode,
        stoneClassId,
        stoneSpeciesId,
        stoneFinishId,
      );
      const matchedBs = existingBirthstones.find((b) => b.birthstoneCode === code);

      return {
        rawDescription: String(item["rawDescription"] ?? "Stone material"),
        stoneClassId,
        stoneClassName: String(item["stoneClassName"] ?? "Quartzite"),
        stoneSpeciesId,
        stoneSpeciesName: String(item["stoneSpeciesName"] ?? "Natural Stone"),
        stoneFinishId,
        stoneFinishName: String(item["stoneFinishName"] ?? "Polished"),
        existingBirthstoneId: matchedBs?.id ?? (typeof item["existingBirthstoneId"] === "number" ? item["existingBirthstoneId"] : null),
        bundleCount: Math.max(1, Math.round(Number(item["bundleCount"]) || 1)),
        totalSlabCount: Math.max(
          1,
          Math.round(Number(item["totalSlabCount"] ?? item["totalSlabs"] ?? item["slabsPerBundle"]) || 5),
        ),
        sqFtPerSlab: Math.max(1, Number(item["sqFtPerSlab"]) || 61.67),
        pricePerSqFt: Math.max(0, Number(item["pricePerSqFt"]) || 95),
        supplierBundleCode: item["supplierBundleCode"] ? String(item["supplierBundleCode"]) : null,
        supplierBlockCode: item["supplierBlockCode"] ? String(item["supplierBlockCode"]) : null,
        confidence: Math.min(1, Math.max(0, Number(item["confidence"]) || 0.85)),
        warnings: Array.isArray(item["warnings"])
          ? item["warnings"].map((w) => String(w))
          : [],
      };
    });

    const normalizedPrompts = rawPrompts.map((p, idx) => ({
      id: String(p["id"] ?? `prompt-${idx + 1}`),
      severity:
        p["severity"] === "critical" || p["severity"] === "warning"
          ? (p["severity"] as "critical" | "warning")
          : ("info" as const),
      field: String(p["field"] ?? "general"),
      question: String(p["question"] ?? "Please verify extracted invoice data."),
      recommendation: String(p["recommendation"] ?? "Confirm against the source document."),
    }));

    if (matchStatus === "new" && !normalizedPrompts.some((p) => p.field === "supplier")) {
      normalizedPrompts.unshift({
        id: "prompt-new-supplier",
        severity: "critical",
        field: "supplier",
        question: `Supplier "${String(rawProp["name"] ?? supCode)}" does not exist in ${orgName} yet. Confirm creating new supplier with code ${supCode}?`,
        recommendation:
          "Verify the 2–6 character supplier code will not collide with an existing vendor before committing.",
      });
    }

    await recordUsageEvent(orgId, "ai_invoice_ingest", 1, fileName ?? "pasted-invoice");
    res.json({
      summary: String(
        extracted["summary"] ?? "Invoice parsed by Claude. Review and verify all fields below.",
      ),
      supplierMatch: {
        matchStatus,
        matchedSupplierCode: exactDbSupplier?.supplierCode ?? null,
        matchedSupplierName: exactDbSupplier?.name ?? null,
        confidence: Math.min(1, Math.max(0, Number(rawSup["confidence"]) || 0.9)),
        matchReasoning: String(
          rawSup["matchReasoning"] ??
            (exactDbSupplier
              ? `Matched existing supplier ${exactDbSupplier.supplierCode} (${exactDbSupplier.name}).`
              : "No existing supplier matched; proposing a new supplier record."),
        ),
        proposedSupplier: {
          supplierCode: exactDbSupplier?.supplierCode ?? supCode,
          name: String(rawProp["name"] ?? exactDbSupplier?.name ?? "Unknown Supplier"),
          country: String(rawProp["country"] ?? exactDbSupplier?.country ?? ""),
          contactName: String(rawProp["contactName"] ?? exactDbSupplier?.contactName ?? ""),
          contactEmail: String(rawProp["contactEmail"] ?? exactDbSupplier?.contactEmail ?? ""),
          contactPhone: String(rawProp["contactPhone"] ?? exactDbSupplier?.contactPhone ?? ""),
          notes: String(rawProp["notes"] ?? ""),
        },
      },
      invoiceMeta: {
        vendorInvoiceNumber: String(rawMeta["vendorInvoiceNumber"] ?? "INV-PENDING"),
        containerNumber: String(rawMeta["containerNumber"] ?? `${orgSlug}26-${Math.floor(100 + Math.random() * 899)}`),
        invoiceDate: rawMeta["invoiceDate"] ? String(rawMeta["invoiceDate"]) : null,
        etaDate: rawMeta["etaDate"] ? String(rawMeta["etaDate"]) : null,
        currency: String(rawMeta["currency"] ?? "USD"),
        totalAmount:
          typeof rawMeta["totalAmount"] === "number" ? rawMeta["totalAmount"] : null,
      },
      lineItems: normalizedLineItems,
      integrityPrompts: normalizedPrompts,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/suppliers/commit-invoice", async (req, res, next) => {
  try {
    const parsed = CommitSupplierInvoiceBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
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

    if (document) {
      if (!req.isAuthenticated()) {
        res.status(401).json({ error: "Login is required to attach invoice documents." });
        return;
      }
      if (
        !/^\/objects\/uploads\/[a-f0-9-]{36}$/i.test(document.objectPath) ||
        !ALLOWED_DOCUMENT_TYPES.has(document.contentType) ||
        document.size > 20 * 1024 * 1024
      ) {
        res.status(400).json({ error: "Invalid invoice document metadata." });
        return;
      }
      try {
        await objectStorageService.getObjectEntityFile(document.objectPath);
      } catch {
        res.status(400).json({ error: "The uploaded invoice document could not be found." });
        return;
      }
    }

    const orgId = getTenantOrgId(req);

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

    // 1. Resolve or create supplier
    let supplierCreated = false;
    const existingSup = await db
      .select()
      .from(suppliersTable)
      .where(and(eq(suppliersTable.organizationId, orgId), eq(suppliersTable.supplierCode, supplierCode)));

    if (existingSup.length === 0) {
      const [newSupplier] = await db.insert(suppliersTable).values({
          organizationId: orgId,
          supplierCode,
          name: supplierName,
          country: supplier.country?.trim() || null,
          contactName: supplier.contactName?.trim() || null,
          contactEmail: supplier.contactEmail?.trim() || null,
          contactPhone: supplier.contactPhone?.trim() || null,
          notes: supplier.notes?.trim() || null,
        }).returning();
      if (supplier.contactName?.trim()) {
        await db.insert(supplierContactsTable).values({
          organizationId: orgId,
          supplierId: newSupplier!.id,
          name: supplier.contactName.trim(),
          email: supplier.contactEmail?.trim() || null,
          phone: supplier.contactPhone?.trim() || null,
          isPrimary: true,
        });
      }
      supplierCreated = true;
    } else if (createNewSupplier) {
      // Already exists — keep existing record without duplicating
      supplierCreated = false;
    }

    // 2. Create one supplier order parent and keep material lines beneath it.
    const [previousInvoices, previousPlans] = await Promise.all([
      db
        .select({ orderCode: supplierInvoicesTable.orderCode })
        .from(supplierInvoicesTable)
        .where(eq(supplierInvoicesTable.organizationId, orgId)),
      db
        .select({ orderOrdinal: procurementPlansTable.orderOrdinal })
        .from(procurementPlansTable)
        .where(eq(procurementPlansTable.organizationId, orgId)),
    ]);
    const nextOrderOrdinal = nextOrderOrdinalForYear([
      ...previousInvoices.map((row) => row.orderCode),
      ...previousPlans.map((row) => row.orderOrdinal),
    ]);
    const totalCrates = lineItems.reduce((sum, item) => sum + item.bundleCount, 0);
    const orderCode = `${nextOrderOrdinal}.${totalCrates}.${supplierCode}`;
    const normalizedContainerNumber = invoiceMeta.containerNumber
      .trim()
      .toUpperCase()
      .replace(/-\d+$/, "")
      .replace(/[\s-]/g, "");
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
        containerNumber: normalizedContainerNumber,
        denCode: "0.0.1",
        movementStage: -1,
        etaDate: invoiceMeta.etaDate ?? null,
        status: 1,
      })
      .returning();
    const [invoiceRow] = await db
      .insert(supplierInvoicesTable)
      .values({
        organizationId: orgId,
        orderId: orderRow!.id,
        supplierId: supplierRow?.id ?? null,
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

    // 3. Create one material-order container per line under the parent supplier order.
    for (let idx = 0; idx < lineItems.length; idx++) {
      const item = lineItems[idx]!;
      const bsCode = buildBirthstoneCode(
        supplierCode,
        item.stoneClassId,
        item.stoneSpeciesId,
        item.stoneFinishId,
      );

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

      // Ensure unique containerNumber if an invoice has multiple material lines or reuses a container ID
      const baseContainer = invoiceMeta.containerNumber.trim().toUpperCase();
      let candidateContainerNum =
        lineItems.length > 1 ? `${baseContainer}-${idx + 1}` : baseContainer;

      const existingContainer = await db
        .select()
        .from(containersTable)
        .where(and(eq(containersTable.organizationId, orgId), eq(containersTable.containerNumber, candidateContainerNum)));
      if (existingContainer.length > 0) {
        candidateContainerNum = `${candidateContainerNum}-${Date.now().toString().slice(-3)}`;
      }

      const [rawContainer] = await db
        .insert(containersTable)
        .values({
          organizationId: orgId,
          orderId: orderRow!.id,
          containerNumber: candidateContainerNum,
          vendorInvoiceNumber: invoiceMeta.vendorInvoiceNumber.trim(),
          supplierInvoiceId: invoiceRow!.id,
          birthstoneId: bs.id,
          qbrContainerId: `${nextOrderOrdinal}.${item.bundleCount}.${bs.birthstoneCode}`,
          whId: 0,
          denCode: "0.0.1",
          movementStage: -1,
          etaDate: invoiceMeta.etaDate ?? null,
          status: 1,
        })
        .returning();

      const materialOrderCode = `${nextOrderOrdinal}.${item.bundleCount}.${bs.birthstoneCode}`;
      const invoicedSqft = Math.round(item.totalSlabCount * item.sqFtPerSlab * 100) / 100;
      const lineTotal = Math.round(invoicedSqft * item.pricePerSqFt * 100) / 100;
      const [invoiceItemRow] = await db
        .insert(supplierInvoiceItemsTable)
        .values({
          organizationId: orgId,
          supplierInvoiceId: invoiceRow!.id,
          materialOrderId: rawContainer!.id,
          birthstoneId: bs.id,
          lineNumber: idx + 1,
          materialOrderCode,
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

      containersCreated.push(candidateContainerNum);

      const slabsPerCrate = Math.floor(item.totalSlabCount / item.bundleCount);
      const extraSlabs = item.totalSlabCount % item.bundleCount;
      for (let bSeq = 1; bSeq <= item.bundleCount; bSeq++) {
        const bundleQbrId = `${materialOrderCode}.${bSeq}`;
        const [bundle] = await db
          .insert(bundlesTable)
          .values({
            organizationId: orgId,
            orderId: orderRow!.id,
            containerId: rawContainer!.id,
            bundleSeq: bSeq,
            qbrBundleId: bundleQbrId,
            qbrLeftRef: `${candidateContainerNum}_${bundleQbrId}`,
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
          bundleSeq: bSeq,
        });

        const slabRows = [];
        const slabsInCrate = slabsPerCrate + (bSeq <= extraSlabs ? 1 : 0);
        for (let sSeq = 1; sSeq <= slabsInCrate; sSeq++) {
          const qbrSlabId = `${materialOrderCode}.${bSeq}.${sSeq}`;
          const estSqft = Math.round(item.sqFtPerSlab * 100) / 100;
          slabRows.push({
            organizationId: orgId,
            bundleId: bundle!.id,
            containerId: rawContainer!.id,
            birthstoneId: bs.id,
            slabSeq: sSeq,
            qbrSlabId,
            qbrRightRef: `${bs.birthstoneCode}.${bSeq}.${sSeq}_${candidateContainerNum}`,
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
        entityId: rawContainer!.id,
        entityRef: candidateContainerNum,
        version: 1,
        fromDen: "0.0.0",
        toDen: "0.0.1",
        fromStage: -2,
        toStage: -1,
        eventLabel: `Approved Material Orders; Awaiting Export — Ingested via Claude from Invoice ${invoiceMeta.vendorInvoiceNumber}`,
        performedBy,
        isRollback: false,
        qaConfirmed: true,
        notes: `Order ${orderCode} · material ${materialOrderCode} · ${item.bundleCount} crate(s) / ${item.totalSlabCount} total slabs`,
      });
    }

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
