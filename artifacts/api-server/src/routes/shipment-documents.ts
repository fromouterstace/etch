import { Readable } from "stream";
import { Router, type IRouter, type Request, type Response } from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
import { callClaudeForTenant } from "../lib/tenant-claude";
import {
  finalizeTenantFileByObjectPath,
  isInlineDisplayForbidden,
  recordTenantStorageUsage,
} from "../lib/tenant-files";
import { autoSyncOrderFileToDrive } from "../lib/order-drive-sync";
import {
  bundlesTable,
  db,
  materialOrdersTable,
  ordersTable,
  physicalContainersTable,
  procurementPlansTable,
  shipmentDocumentsTable,
  slabCostLedgerTable,
  slabsTable,
  supplierInvoiceItemsTable,
  supplierInvoicesTable,
  suppliersTable,
} from "@workspace/db";
import {
  getDefaultDenStageForDocType,
  isShipmentDocType,
  reconcileLandedCost,
  SHIPMENT_DOC_DEFINITIONS,
  type ShipmentDocType,
} from "../lib/shipment-documents-domain";
import {
  isObjectPathAllowedForOrg,
  ObjectNotFoundError,
  ObjectStorageService,
} from "../lib/objectStorage";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { checkAiIngestQuota, recordUsageEvent } from "../lib/usageQuotas";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

function toOptionalPositiveInt(val: unknown): number | null {
  if (typeof val === "number" && Number.isInteger(val) && val > 0) return val;
  if (typeof val === "string" && /^\d+$/.test(val.trim())) {
    const n = Number(val.trim());
    if (Number.isInteger(n) && n > 0) return n;
  }
  return null;
}

function normalizeContainerCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return cleaned || null;
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1]!.trim() : trimmed;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error("Claude did not return a valid JSON object.");
  }
  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
}

function toOptionalNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val) && val >= 0) return Math.round(val * 100) / 100;
  if (typeof val === "string") {
    const cleaned = val.replace(/[$,\s]/g, "");
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.round(parsed * 100) / 100;
  }
  return null;
}

function toOptionalString(val: unknown): string | null {
  if (typeof val === "string" && val.trim()) return val.trim();
  return null;
}

async function computeOrderFobAndArea(organizationId: number, orderId: number) {
  const materialOrders = await db
    .select({
      id: materialOrdersTable.id,
      materialOrderCode: materialOrdersTable.materialOrderCode,
    })
    .from(materialOrdersTable)
    .where(
      and(
        eq(materialOrdersTable.organizationId, organizationId),
        eq(materialOrdersTable.orderRowId, orderId),
        eq(materialOrdersTable.status, 1),
      ),
    );

  const materialOrderIds = materialOrders.map((row) => row.id);
  const bundles =
    materialOrderIds.length > 0
      ? await db
          .select({ id: bundlesTable.id, materialOrderRowId: bundlesTable.materialOrderRowId })
          .from(bundlesTable)
          .where(
            and(
              eq(bundlesTable.organizationId, organizationId),
              inArray(bundlesTable.materialOrderRowId, materialOrderIds),
              eq(bundlesTable.status, 1),
            ),
          )
      : [];

  const bundleIds = bundles.map((b) => b.id);
  const slabs =
    bundleIds.length > 0
      ? await db
          .select({
            id: slabsTable.id,
            bundleId: slabsTable.bundleId,
            slabSqft: slabsTable.slabSqft,
            slabCostBasis: slabsTable.slabCostBasis,
          })
          .from(slabsTable)
          .where(
            and(
              eq(slabsTable.organizationId, organizationId),
              inArray(slabsTable.bundleId, bundleIds),
              eq(slabsTable.status, 1),
            ),
          )
      : [];

  const totalSqFt = slabs.reduce((acc, s) => acc + (Number(s.slabSqft) || 0), 0);

  // Sum FOB total from supplier_invoices linked by orderId or vendorInvoiceNumber
  const invoicesByOrder = await db
    .select({ totalAmount: supplierInvoicesTable.totalAmount })
    .from(supplierInvoicesTable)
    .where(
      and(
        eq(supplierInvoicesTable.organizationId, organizationId),
        eq(supplierInvoicesTable.orderId, orderId),
      ),
    );

  let fobTotalUsd = invoicesByOrder.reduce((acc, inv) => acc + (Number(inv.totalAmount) || 0), 0);

  if (fobTotalUsd <= 0) {
    const invoiceNos = Array.from(
      new Set(
        (await db
          .select({ vendorInvoiceNumber: physicalContainersTable.vendorInvoiceNumber })
          .from(physicalContainersTable)
          .where(and(
            eq(physicalContainersTable.organizationId, organizationId),
            eq(physicalContainersTable.orderRowId, orderId),
          )))
          .map((row) => row.vendorInvoiceNumber)
          .filter(Boolean),
      ),
    );
    if (invoiceNos.length > 0) {
      const invoices = await db
        .select({ totalAmount: supplierInvoicesTable.totalAmount })
        .from(supplierInvoicesTable)
        .where(
          and(
            eq(supplierInvoicesTable.organizationId, organizationId),
            inArray(supplierInvoicesTable.vendorInvoiceNumber, invoiceNos),
          ),
        );
      fobTotalUsd = invoices.reduce((acc, inv) => acc + (Number(inv.totalAmount) || 0), 0);
    }
  }

  return { materialOrders, bundles, slabs, fobTotalUsd, totalSqFt };
}

async function findOrderIdByContainer(
  organizationId: number,
  containerNumber: string | null,
): Promise<number | null> {
  if (!containerNumber) return null;
  const [matched] = await db
    .select({ id: ordersTable.id })
    .from(ordersTable)
    .where(
      and(
        eq(ordersTable.organizationId, organizationId),
        eq(ordersTable.containerNumber, containerNumber),
        eq(ordersTable.status, 1),
      ),
    )
    .limit(1);
  return matched?.id ?? null;
}

function buildListConditions(
  organizationId: number,
  filters: {
    orderId: number | null;
    procurementPlanId: number | null;
    supplierId: number | null;
    supplierCode: string | null;
    containerNumber: string | null;
  },
) {
  const conditions = [
    eq(shipmentDocumentsTable.organizationId, organizationId),
    eq(shipmentDocumentsTable.status, 1),
  ];
  if (filters.orderId) conditions.push(eq(shipmentDocumentsTable.orderId, filters.orderId));
  if (filters.procurementPlanId) {
    conditions.push(eq(shipmentDocumentsTable.procurementPlanId, filters.procurementPlanId));
  }
  if (filters.supplierId) conditions.push(eq(shipmentDocumentsTable.supplierId, filters.supplierId));
  if (filters.supplierCode) {
    conditions.push(eq(shipmentDocumentsTable.supplierCode, filters.supplierCode));
  }
  if (filters.containerNumber) {
    conditions.push(eq(shipmentDocumentsTable.containerNumber, filters.containerNumber));
  }
  return conditions;
}

router.get("/shipment-documents", async (req: Request, res: Response) => {
  try {
    const organizationId = getTenantOrgId(req);
    const orderId = toOptionalPositiveInt(req.query.orderId);
    const procurementPlanId = toOptionalPositiveInt(req.query.procurementPlanId);
    const supplierId = toOptionalPositiveInt(req.query.supplierId);
    const supplierCode = toOptionalString(req.query.supplierCode)?.toUpperCase() ?? null;
    const containerNumber = normalizeContainerCode(toOptionalString(req.query.containerNumber));

    const conditions = buildListConditions(organizationId, {
      orderId,
      procurementPlanId,
      supplierId,
      supplierCode,
      containerNumber,
    });

    const docs = await db
      .select()
      .from(shipmentDocumentsTable)
      .where(and(...conditions))
      .orderBy(desc(shipmentDocumentsTable.createdAt), desc(shipmentDocumentsTable.id));

    const effectiveOrderId = orderId ?? (await findOrderIdByContainer(organizationId, containerNumber));

    let landedCost = null;
    if (effectiveOrderId) {
      const { fobTotalUsd, totalSqFt } = await computeOrderFobAndArea(organizationId, effectiveOrderId);
      landedCost = reconcileLandedCost(docs, fobTotalUsd, totalSqFt);
    }

    res.json({
      definitions: SHIPMENT_DOC_DEFINITIONS,
      resolvedOrderId: effectiveOrderId,
      documents: docs.map((d) => ({
        ...d,
        documentUrl: `/api/storage/shipment-documents/${d.id}`,
      })),
      landedCost,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to list shipment documents");
    res.status(500).json({ error: "Failed to load shipment documents." });
  }
});

function buildAnalysisContentBlock(mime: string, base64: string) {
  if (mime === "application/pdf") {
    return {
      type: "document" as const,
      source: { type: "base64" as const, media_type: "application/pdf" as const, data: base64 },
    };
  }
  return {
    type: "image" as const,
    source: {
      type: "base64" as const,
      media_type: mime as "image/jpeg" | "image/png" | "image/webp",
      data: base64,
    },
  };
}

function formatAnalyzedShipmentDoc(
  extracted: Record<string, unknown>,
  hintedDocType: ShipmentDocType | null,
) {
  const rawDetected = toOptionalString(extracted.docType);
  const docType: ShipmentDocType =
    rawDetected && isShipmentDocType(rawDetected)
      ? rawDetected
      : (hintedDocType ?? "bill_of_lading");
  return {
    docType,
    denStage: getDefaultDenStageForDocType(docType),
    documentRef: toOptionalString(extracted.documentRef),
    documentDate: toOptionalString(extracted.documentDate),
    containerNumber: normalizeContainerCode(toOptionalString(extracted.containerNumber)),
    customsDutyUsd: toOptionalNumber(extracted.customsDutyUsd),
    freightLogisticsUsd: toOptionalNumber(extracted.freightLogisticsUsd),
    dutyPassThroughUsd: toOptionalNumber(extracted.dutyPassThroughUsd),
    totalAmountUsd: toOptionalNumber(extracted.totalAmountUsd),
    notes: toOptionalString(extracted.notes),
    metadataJson:
      extracted.metadataJson && typeof extracted.metadataJson === "object"
        ? (extracted.metadataJson as Record<string, unknown>)
        : null,
  };
}

async function findSupplierIdByCode(
  organizationId: number,
  supplierCode: string | null,
): Promise<number | null> {
  if (!supplierCode) return null;
  const [sup] = await db
    .select({ id: suppliersTable.id })
    .from(suppliersTable)
    .where(and(eq(suppliersTable.organizationId, organizationId), eq(suppliersTable.supplierCode, supplierCode)))
    .limit(1);
  return sup?.id ?? null;
}

async function loadOrderLinkDefaults(organizationId: number, orderId: number) {
  const [order] = await db
    .select()
    .from(ordersTable)
    .where(and(eq(ordersTable.organizationId, organizationId), eq(ordersTable.id, orderId)))
    .limit(1);
  return order ?? null;
}

async function loadPlanLinkDefaults(organizationId: number, procurementPlanId: number) {
  const [plan] = await db
    .select()
    .from(procurementPlansTable)
    .where(
      and(
        eq(procurementPlansTable.organizationId, organizationId),
        eq(procurementPlansTable.id, procurementPlanId),
      ),
    )
    .limit(1);
  return plan ?? null;
}

type ResolvedDocLinks = {
  orderId: number | null;
  procurementPlanId: number | null;
  supplierId: number | null;
  supplierCode: string | null;
  containerNumber: string | null;
};

function mergeOrderDefaults(
  links: ResolvedDocLinks,
  order: typeof ordersTable.$inferSelect,
): ResolvedDocLinks {
  return {
    ...links,
    supplierId: links.supplierId ?? order.supplierId ?? null,
    supplierCode: links.supplierCode ?? order.supplierCode,
    containerNumber: links.containerNumber ?? normalizeContainerCode(order.containerNumber),
    procurementPlanId: links.procurementPlanId ?? order.procurementPlanId ?? null,
  };
}

async function resolveShipmentDocumentLinks(
  organizationId: number,
  body: Record<string, unknown>,
): Promise<({ ok: true } & ResolvedDocLinks) | { ok: false; status: number; error: string }> {
  const containerNumber = normalizeContainerCode(toOptionalString(body.containerNumber));
  const orderId =
    toOptionalPositiveInt(body.orderId) ?? (await findOrderIdByContainer(organizationId, containerNumber));
  let links: ResolvedDocLinks = {
    orderId,
    procurementPlanId: toOptionalPositiveInt(body.procurementPlanId),
    supplierId: toOptionalPositiveInt(body.supplierId),
    supplierCode: toOptionalString(body.supplierCode)?.toUpperCase() ?? null,
    containerNumber,
  };

  if (links.orderId) {
    const order = await loadOrderLinkDefaults(organizationId, links.orderId);
    if (!order) return { ok: false, status: 404, error: "Linked order not found." };
    links = mergeOrderDefaults(links, order);
  }
  if (links.procurementPlanId) {
    const plan = await loadPlanLinkDefaults(organizationId, links.procurementPlanId);
    if (!plan) return { ok: false, status: 404, error: "Linked procurement plan not found." };
    links.supplierCode = links.supplierCode ?? plan.supplierCode;
    links.containerNumber = links.containerNumber ?? normalizeContainerCode(plan.plannedContainerNumber);
  }
  links.supplierId = links.supplierId ?? (await findSupplierIdByCode(organizationId, links.supplierCode));
  return { ok: true, ...links };
}

async function loadInvoiceItemPriceMap(
  organizationId: number,
  materialOrderRowIds: number[],
): Promise<Map<number, { id: number; unitPricePerSqft: number }>> {
  const map = new Map<number, { id: number; unitPricePerSqft: number }>();
  if (materialOrderRowIds.length === 0) return map;
  const invoiceItems = await db
    .select({
      id: supplierInvoiceItemsTable.id,
      materialOrderRowId: supplierInvoiceItemsTable.materialOrderRowId,
      unitPricePerSqft: supplierInvoiceItemsTable.unitPricePerSqft,
    })
    .from(supplierInvoiceItemsTable)
    .where(
      and(
        eq(supplierInvoiceItemsTable.organizationId, organizationId),
        inArray(supplierInvoiceItemsTable.materialOrderRowId, materialOrderRowIds),
      ),
    );
  for (const item of invoiceItems) {
    if (item.materialOrderRowId != null) {
      map.set(item.materialOrderRowId, {
        id: item.id,
        unitPricePerSqft: Number(item.unitPricePerSqft) || 0,
      });
    }
  }
  return map;
}

function resolveHintedDocType(rawDocType: string | null): ShipmentDocType | null {
  return rawDocType && rawDocType !== "auto" && isShipmentDocType(rawDocType) ? rawDocType : null;
}

function resolveUploadedBy(req: Request): string {
  const user = (req as Request & { user?: { email?: string; firstName?: string } }).user;
  return user?.email ?? user?.firstName ?? "operator";
}

function toRecordOrNull(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

router.post("/shipment-documents/analyze", async (req: Request, res: Response) => {
  try {
    const organizationId = getTenantOrgId(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const objectPath = toOptionalString(body.objectPath);
    const fileName = toOptionalString(body.fileName) ?? undefined;
    const contentType = toOptionalString(body.contentType) ?? undefined;

    if (!objectPath) {
      res.status(400).json({ error: "objectPath is required for shipment document analysis." });
      return;
    }

    const hintedDocType = resolveHintedDocType(toOptionalString(body.docType));

    if (!isObjectPathAllowedForOrg(objectPath, organizationId)) {
      res.status(403).json({ error: "Document path does not belong to this organization." });
      return;
    }

    const quota = await checkAiIngestQuota(organizationId);
    if (!quota.allowed) {
      res.status(402).json({
        error: "Monthly AI document analysis quota reached.",
      });
      return;
    }

    const objectFile = await objectStorageService.getObjectEntityFile(objectPath);
    const [buffer] = await objectFile.download();
    const mime = contentType || "application/pdf";
    const base64 = buffer.toString("base64");

    const classificationInstruction = hintedDocType
      ? `The user suggested docType "${hintedDocType}", but verify against the actual document and return the true docType from the allowed list below.`
      : `Classify this document into the exact matching docType from the allowed list below.`;

    const prompt = `You are a U.S. natural stone import logistics & customs specialist.
${classificationInstruction}

Allowed docType values (choose EXACTLY ONE):
- "inspection_report": Pre-shipment quarry/bundle inspection report (e.g. Giobini Stones Inspection Report with blocks, bundles, slab ranges, grades)
- "proforma_invoice": Supplier Proforma Invoice / binding quote before shipment
- "bill_of_lading": Ocean Bill of Lading (B/L) with vessel, container #, seal #, port of loading/discharge
- "certificate_of_origin": Exporter's Declaration / Certificate of Origin declaring country of production
- "fumigation_certificate": Heat Treatment / Fumigation Certificate (ISPM-15 / MAPA) for wooden crates/pallets
- "cbp_form_7501": U.S. Customs and Border Protection (CBP) Form 7501 Entry Summary with HTSUS lines, duty, HMF, MPF
- "freight_forwarder_invoice": Freight forwarder / customs broker invoice listing ocean freight, ISF, customs entry, drayage/delivery, wharfage, and optional CBP duty pass-through

Return ONLY a JSON object with these exact keys (use null when not found):
{
  "docType": one of the 7 allowed docType strings above,
  "documentRef": "Primary document number (e.g. B/L No., CBP Entry No., Invoice No., Cert No.)",
  "documentDate": "YYYY-MM-DD date of issue or entry",
  "containerNumber": "Normalized container number if shown (e.g. FCIU6384095)",
  "customsDutyUsd": number or null (For cbp_form_7501 ONLY: total CBP charges = Duty + HMF + MPF, e.g. Block 40 Total),
  "freightLogisticsUsd": number or null (For freight_forwarder_invoice ONLY: non-duty logistics charges such as ocean freight + ISF + security manifest + customs entry + drayage/delivery + wharfage + broker fees, EXCLUDING CBP duty pass-through),
  "dutyPassThroughUsd": number or null (For freight_forwarder_invoice ONLY: any CBP duty pass-through line such as 'DUTY PAID IN USA/CANADA'),
  "totalAmountUsd": number or null (Grand total USD on the document if applicable),
  "notes": "1-sentence operational summary (vessel, seal, origin, tariff rates, or payment terms)",
  "metadataJson": {
    "vessel": string or null,
    "sealNumber": string or null,
    "bookingRef": string or null,
    "portOfLoading": string or null,
    "portOfDischarge": string or null,
    "countryOfOrigin": string or null,
    "paymentTerms": string or null,
    "grossWeightKg": number or null,
    "cbm": number or null
  }
}`;

    const contentBlock = buildAnalysisContentBlock(mime, base64);

    const response = await callClaudeForTenant({
      organizationId,
      purpose: "shipment_document",
      actorId: req.user?.id,
      max_tokens: 1024,
      messages: [
        {
          role: "user",
          content: [contentBlock, { type: "text", text: prompt }],
        },
      ],
    });

    const textBlock = response.content.find((c) => c.type === "text");
    const extracted = extractJsonObject(textBlock && textBlock.type === "text" ? textBlock.text : "{}");
    const analyzed = formatAnalyzedShipmentDoc(extracted, hintedDocType);

    await recordUsageEvent(organizationId, "ai_invoice_ingest", 1, fileName ?? analyzed.docType);

    res.json(analyzed);
  } catch (err) {
    req.log.error({ err }, "Failed to analyze shipment document");
    res.status(500).json({ error: "Failed to analyze shipment document with Claude." });
  }
});

router.post("/shipment-documents", async (req: Request, res: Response) => {
  try {
    const organizationId = getTenantOrgId(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawDocType = toOptionalString(body.docType);
    const objectPath = toOptionalString(body.objectPath);
    const fileName = toOptionalString(body.fileName);

    if (!rawDocType || !isShipmentDocType(rawDocType) || !objectPath || !fileName) {
      res.status(400).json({ error: "docType, objectPath, and fileName are required." });
      return;
    }

    const docType: ShipmentDocType = rawDocType;
    if (!isObjectPathAllowedForOrg(objectPath, organizationId)) {
      res.status(403).json({ error: "Document path does not belong to this organization." });
      return;
    }

    const links = await resolveShipmentDocumentLinks(organizationId, body);
    if (!links.ok) {
      res.status(links.status).json({ error: links.error });
      return;
    }

    const denStage = toOptionalString(body.denStage) || getDefaultDenStageForDocType(docType);
    const uploadedBy = resolveUploadedBy(req);

    const [created] = await db
      .insert(shipmentDocumentsTable)
      .values({
        organizationId,
        orderId: links.orderId,
        procurementPlanId: links.procurementPlanId,
        supplierId: links.supplierId,
        supplierCode: links.supplierCode,
        containerNumber: links.containerNumber,
        docType,
        denStage,
        documentRef: toOptionalString(body.documentRef),
        documentDate: toOptionalString(body.documentDate),
        objectPath,
        fileName,
        contentType: toOptionalString(body.contentType) || "application/pdf",
        fileSize: toOptionalPositiveInt(body.fileSize) ?? 0,
        customsDutyUsd: toOptionalNumber(body.customsDutyUsd),
        freightLogisticsUsd: toOptionalNumber(body.freightLogisticsUsd),
        dutyPassThroughUsd: toOptionalNumber(body.dutyPassThroughUsd),
        totalAmountUsd: toOptionalNumber(body.totalAmountUsd),
        metadataJson: toRecordOrNull(body.metadataJson),
        notes: toOptionalString(body.notes),
        uploadedBy,
        status: 1,
      })
      .returning();

    await finalizeTenantFileByObjectPath({
      organizationId,
      objectPath,
      originalName: fileName,
      mimeType: created!.contentType,
      sizeBytes: created!.fileSize,
      uploadedBy: req.user?.id ?? null,
    });

    void syncShipmentDocumentToDrive({
      organizationId,
      containerNumber: created?.containerNumber,
      objectPath,
      docType,
      fileName,
      contentType: created!.contentType,
      logger: req.log,
    });

    res.status(201).json({
      ...created,
      documentUrl: `/api/storage/shipment-documents/${created!.id}`,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to save shipment document");
    res.status(500).json({ error: "Failed to save shipment document." });
  }
});

async function syncShipmentDocumentToDrive(input: {
  organizationId: number;
  containerNumber: string | null | undefined;
  objectPath: string;
  docType: string;
  fileName: string;
  contentType: string;
  logger: Request["log"];
}): Promise<void> {
  if (!input.containerNumber) return;
  const [ord] = await db
    .select({ orderCode: ordersTable.orderCode })
    .from(ordersTable)
    .where(and(eq(ordersTable.organizationId, input.organizationId), eq(ordersTable.containerNumber, input.containerNumber)))
    .limit(1);
  if (!ord?.orderCode) return;
  await autoSyncOrderFileToDrive({
    organizationId: input.organizationId,
    objectPath: input.objectPath,
    originalName: `${ord.orderCode}_${input.docType}_${input.fileName}`,
    mimeType: input.contentType,
    orderCode: ord.orderCode,
    category: "documents",
    logger: input.logger,
  });
}

router.post("/shipment-documents/apply-landed-cost", async (req: Request, res: Response) => {
  try {
    const organizationId = getTenantOrgId(req);
    const orderId = toOptionalPositiveInt((req.body as Record<string, unknown> | undefined)?.orderId);
    if (!orderId) {
      res.status(400).json({ error: "Valid orderId is required." });
      return;
    }
    const docs = await db
      .select()
      .from(shipmentDocumentsTable)
      .where(
        and(
          eq(shipmentDocumentsTable.organizationId, organizationId),
          eq(shipmentDocumentsTable.orderId, orderId),
          eq(shipmentDocumentsTable.status, 1),
        ),
      );

    const { materialOrders, bundles, slabs, fobTotalUsd, totalSqFt } = await computeOrderFobAndArea(
      organizationId,
      orderId,
    );

    const reconciliation = reconcileLandedCost(docs, fobTotalUsd, totalSqFt);
    if (slabs.length === 0 || totalSqFt <= 0) {
      res.json({ updatedSlabs: 0, landedCost: reconciliation });
      return;
    }

    // Resolve each slab's base FOB $/sqft from its supplier_invoice_item
    const bundleMaterialOrderMap = new Map(bundles.map((b) => [b.id, b.materialOrderRowId]));
    const invoiceItemByMaterialOrder = await loadInvoiceItemPriceMap(
      organizationId,
      materialOrders.map((row) => row.id),
    );

    const fallbackFobPerSqft = totalSqFt > 0 ? fobTotalUsd / totalSqFt : 0;
    let updatedSlabs = 0;

    for (const slab of slabs) {
      const materialOrderRowId = bundleMaterialOrderMap.get(slab.bundleId);
      const invItem = materialOrderRowId != null
        ? invoiceItemByMaterialOrder.get(materialOrderRowId)
        : undefined;
      const slabArea = Number(slab.slabSqft) || 0;
      const baseFobPerSqft =
        invItem && invItem.unitPricePerSqft > 0 ? invItem.unitPricePerSqft : fallbackFobPerSqft;

      const landedPerSqft = Math.round((baseFobPerSqft + reconciliation.addedCostPerSqft) * 100) / 100;
      const landedSlabCost = Math.round(landedPerSqft * slabArea * 100) / 100;

      await db
        .update(slabsTable)
        .set({ slabCostBasis: landedSlabCost })
        .where(and(eq(slabsTable.organizationId, organizationId), eq(slabsTable.id, slab.id)));

      await db
        .insert(slabCostLedgerTable)
        .values({
          organizationId,
          slabId: slab.id,
          supplierInvoiceItemId: invItem?.id ?? null,
          unitCostPerSqft: landedPerSqft,
          costBasis: landedSlabCost,
        })
        .onConflictDoUpdate({
          target: slabCostLedgerTable.slabId,
          set: {
            unitCostPerSqft: landedPerSqft,
            costBasis: landedSlabCost,
            updatedAt: new Date(),
          },
        });

      updatedSlabs += 1;
    }

    res.json({ updatedSlabs, landedCost: reconciliation });
  } catch (err) {
    req.log.error({ err }, "Failed to apply landed cost to slab cost ledger");
    res.status(500).json({ error: "Failed to apply landed cost to slabs." });
  }
});

router.delete("/shipment-documents/:id", async (req: Request, res: Response) => {
  try {
    const organizationId = getTenantOrgId(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid shipment document ID." });
      return;
    }

    const [deleted] = await db
      .update(shipmentDocumentsTable)
      .set({ status: -1 })
      .where(
        and(
          eq(shipmentDocumentsTable.organizationId, organizationId),
          eq(shipmentDocumentsTable.id, id),
          eq(shipmentDocumentsTable.status, 1),
        ),
      )
      .returning();

    if (!deleted) {
      res.status(404).json({ error: "Shipment document not found." });
      return;
    }

    res.json({ id: deleted.id, archived: true });
  } catch (err) {
    req.log.error({ err }, "Failed to archive shipment document");
    res.status(500).json({ error: "Failed to archive shipment document." });
  }
});

router.get("/storage/shipment-documents/:id", async (req: Request, res: Response) => {
  try {
    const organizationId = getTenantOrgId(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid shipment document ID." });
      return;
    }

    const [doc] = await db
      .select()
      .from(shipmentDocumentsTable)
      .where(
        and(
          eq(shipmentDocumentsTable.organizationId, organizationId),
          eq(shipmentDocumentsTable.id, id),
          eq(shipmentDocumentsTable.status, 1),
        ),
      )
      .limit(1);

    if (!doc) {
      res.status(404).json({ error: "Shipment document not found." });
      return;
    }

    if (!isObjectPathAllowedForOrg(doc.objectPath, organizationId)) {
      res.status(403).json({ error: "Forbidden." });
      return;
    }

    const objectFile = await objectStorageService.getObjectEntityFile(doc.objectPath);
    const response = await objectStorageService.downloadObject(objectFile);
    res.status(response.status);
    const blockedInline = isInlineDisplayForbidden(doc.contentType);
    const isEml = doc.contentType === "message/rfc822" || doc.fileName.toLowerCase().endsWith(".eml");
    const servedContentType = blockedInline
      ? "application/octet-stream"
      : isEml
        ? "text/plain; charset=utf-8"
        : (doc.contentType || "application/pdf");
    res.setHeader("Content-Type", servedContentType);
    res.setHeader("Content-Disposition", `${blockedInline ? "attachment" : "inline"}; filename="${doc.fileName.replace(/[\r\n"]/g, "_")}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=300");
    const servedBytes = Number(response.headers.get("content-length") ?? doc.fileSize ?? 0);
    void recordTenantStorageUsage(organizationId, { egressBytesDelta: servedBytes, requestsDelta: 1 });

    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (err) {
    if (err instanceof ObjectNotFoundError) {
      res.status(404).json({ error: "Document file not found in storage." });
      return;
    }
    req.log.error({ err }, "Failed to stream shipment document");
    res.status(500).json({ error: "Failed to retrieve shipment document." });
  }
});

export { isShipmentDocType };
export default router;
