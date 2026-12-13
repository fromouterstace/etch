import { Router, type IRouter } from "express";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { getOrCreateOrganizationFacilities } from "../lib/facilities";
import { checkAiIngestQuota, recordUsageEvent } from "../lib/usageQuotas";
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { callClaudeForTenant } from "../lib/tenant-claude";
import {
  db,
  birthstonesTable,
  bundlesTable,
  containersTable,
  materialOrdersTable,
  movementMemosTable,
  physicalContainersTable,
  slabsTable,
  supplierInvoicesTable,
  supplierPackingListItemsTable,
  supplierPackingListsTable,
} from "@workspace/db";
import { getStageDef, resolveDenForStage } from "../lib/nqt-standards";
import { getMaterialCatalogEntry } from "../lib/material-catalog";
import { hashJson } from "./packing-list-ingest";
import { loadOrderCostBasisForInvoice } from "./finance-costing";

const router: IRouter = Router();

function parseSlabPriceOverrides(value: unknown): Map<number, number> {
  const overrides = new Map<number, number>();
  if (!Array.isArray(value)) return overrides;
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const slabId = Number((entry as Record<string, unknown>)["slabId"]);
    const price = Number((entry as Record<string, unknown>)["salesQuotePrice"]);
    if (!Number.isInteger(slabId) || !Number.isFinite(price) || price < 0) continue;
    overrides.set(slabId, Math.round(price * 100) / 100);
  }
  return overrides;
}

export type BundleVerificationInput = {
  bundle: {
    id: number;
    qbrBundleId: string;
    supplierBundleCode: string | null;
    supplierBlockCode: string | null;
    movementStage: number;
    denCode: string;
  };
  container: {
    id: number;
    qbrContainerId: string;
    containerNumber: string;
    vendorInvoiceNumber: string;
  };
  birthstone: {
    birthstoneCode: string;
    stoneSpeciesName: string;
    stoneFinishName: string;
    defaultPricePerSqFt: number;
  };
  slabs: Array<{
    id: number;
    slabSeq: number;
    qbrSlabId: string;
    sqFt: number;
    salesQuotePrice: number | null;
    movementStage: number;
    activeQuoteId: number | null;
  }>;
  invoice: {
    id: number;
    orderCode: string | null;
    supplierCode: string;
    supplierName: string;
    vendorInvoiceNumber: string;
    containerNumber: string;
    totalAmount: number | null;
    currency: string;
  } | null;
  packingList: {
    id: number;
    supplierInvoiceId: number;
    packingListNumber: string | null;
    vendorInvoiceNumber: string;
    containerNumber: string;
    documentFileName: string;
    totalBundleCount: number;
    totalSlabCount: number;
    summary: string;
  } | null;
  packingListItems: Array<{
    id: number;
    rowNumber: number;
    bundleId: number;
    slabId: number;
    supplierSlabNumber: string | null;
    materialOrderCode: string;
    supplierBundleCode: string;
    supplierBlockCode: string | null;
    productDescription: string;
  }>;
  invoiceTotals: {
    bundleCount: number;
    slabCount: number;
  };
  landedCostBySlabId?: Record<number, { landedCost: number; landedCostPerSqft: number }>;
};

type SignedBundleVerification = {
  bundleId: number;
  digest: string;
  expiresAt: number;
};

function norm(value: string | null | undefined): string {
  return String(value ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

export function buildDocumentRefs(containerNumber: string, orderCode: string | null) {
  if (!orderCode) {
    return { supplierInvoiceRef: null, supplierPackingListRef: null };
  }
  const normalizedContainer = containerNumber.replace(/[\s-]/g, "");
  const supplierInvoiceRef = `${normalizedContainer}_${orderCode}`;
  const orderMatch = orderCode.match(/^(\d+)\.(\d+)\.(.+)$/);
  const supplierPackingListRef = orderMatch
    ? `${normalizedContainer}_${orderMatch[1]}.${Number(orderMatch[2]) + 1}.${orderMatch[3]}`
    : `${normalizedContainer}_${orderCode}`;
  return { supplierInvoiceRef, supplierPackingListRef };
}

function checkPackingListMatch(
  input: BundleVerificationInput,
  discrepancies: string[],
): boolean {
  const { bundle, slabs, packingList, packingListItems } = input;
  if (!packingList) {
    discrepancies.push("No committed supplier packing list is linked to this bundle's supplier invoice.");
    return false;
  }
  let matches = true;
  if (packingListItems.length !== slabs.length) {
    matches = false;
    discrepancies.push(
      `Packing list maps ${packingListItems.length} slab(s) to ${bundle.qbrBundleId}, but ${slabs.length} active slab(s) exist in the bundle.`,
    );
  }
  const itemBySlabId = new Map(packingListItems.map((item) => [item.slabId, item]));
  for (const slab of slabs) {
    if (!verifySlabPackingListRow(slab, itemBySlabId.get(slab.id), bundle, discrepancies)) {
      matches = false;
    }
  }
  return matches;
}

function verifySlabPackingListRow(
  slab: BundleVerificationInput["slabs"][number],
  item: BundleVerificationInput["packingListItems"][number] | undefined,
  bundle: BundleVerificationInput["bundle"],
  discrepancies: string[],
): boolean {
  if (!item) {
    discrepancies.push(`Slab ${slab.qbrSlabId} is missing a packing-list assignment row.`);
    return false;
  }
  let ok = true;
  if (item.bundleId !== bundle.id) {
    ok = false;
    discrepancies.push(`Packing-list row #${item.rowNumber} maps slab ${slab.qbrSlabId} to a different bundle.`);
  }
  if (bundle.supplierBundleCode && norm(item.supplierBundleCode) !== norm(bundle.supplierBundleCode)) {
    ok = false;
    discrepancies.push(
      `Crate code mismatch on slab ${slab.qbrSlabId}: bundle has "${bundle.supplierBundleCode}" vs packing list "${item.supplierBundleCode}".`,
    );
  }
  if (
    bundle.supplierBlockCode &&
    item.supplierBlockCode &&
    norm(item.supplierBlockCode) !== norm(bundle.supplierBlockCode)
  ) {
    ok = false;
    discrepancies.push(
      `Block code mismatch on slab ${slab.qbrSlabId}: bundle has "${bundle.supplierBlockCode}" vs packing list "${item.supplierBlockCode}".`,
    );
  }
  return ok;
}

function checkInvoiceMatch(
  input: BundleVerificationInput,
  discrepancies: string[],
): boolean {
  const { invoice, packingList, invoiceTotals } = input;
  if (!invoice) {
    discrepancies.push("No supplier invoice is linked to this bundle's material order.");
    return false;
  }
  if (!packingList) return true;
  let matches = true;
  if (packingList.supplierInvoiceId !== invoice.id) {
    matches = false;
    discrepancies.push("Supplier packing list is not linked to the bundle's supplier invoice.");
  }
  if (norm(packingList.vendorInvoiceNumber) !== norm(invoice.vendorInvoiceNumber)) {
    matches = false;
    discrepancies.push(
      `Vendor invoice mismatch: packing list "${packingList.vendorInvoiceNumber}" vs supplier invoice "${invoice.vendorInvoiceNumber}".`,
    );
  }
  if (norm(packingList.containerNumber) !== norm(invoice.containerNumber)) {
    matches = false;
    discrepancies.push(
      `Container number mismatch: packing list "${packingList.containerNumber}" vs supplier invoice "${invoice.containerNumber}".`,
    );
  }
  if (packingList.totalBundleCount !== invoiceTotals.bundleCount) {
    matches = false;
    discrepancies.push(
      `Invoice bundle total mismatch: packing list reports ${packingList.totalBundleCount} crate(s) vs invoice ${invoiceTotals.bundleCount}.`,
    );
  }
  if (packingList.totalSlabCount !== invoiceTotals.slabCount) {
    matches = false;
    discrepancies.push(
      `Invoice slab total mismatch: packing list reports ${packingList.totalSlabCount} slab(s) vs invoice ${invoiceTotals.slabCount}.`,
    );
  }
  return matches;
}

function isVerifiedSlabMatched(
  item: BundleVerificationInput["packingListItems"][number] | null,
  bundle: BundleVerificationInput["bundle"],
): boolean {
  if (!item || item.bundleId !== bundle.id) return false;
  return !bundle.supplierBundleCode || norm(item.supplierBundleCode) === norm(bundle.supplierBundleCode);
}

function formatVerifiedSlabDetail(
  slab: BundleVerificationInput["slabs"][number],
  item: BundleVerificationInput["packingListItems"][number] | null,
  bundle: BundleVerificationInput["bundle"],
  birthstone: BundleVerificationInput["birthstone"],
  fallbackCostPerSqFt: number,
  landedCost?: { landedCost: number; landedCostPerSqft: number },
) {
  const costPerSqFt = landedCost != null
    ? Math.round(landedCost.landedCostPerSqft * 100) / 100
    : fallbackCostPerSqFt;
  const slabCost = landedCost != null
    ? Math.round(landedCost.landedCost * 100) / 100
    : Math.round((birthstone.defaultPricePerSqFt || 0) * slab.sqFt * 100) / 100;
  const defaultPrice = slabCost > 0
    ? Math.round(slabCost * 2 * 100) / 100
    : Math.round((birthstone.defaultPricePerSqFt || 95) * slab.sqFt * 2 * 100) / 100;
  return {
    slabId: slab.id,
    slabSeq: slab.slabSeq,
    qbrSlabId: slab.qbrSlabId,
    supplierSlabNumber: item?.supplierSlabNumber ?? null,
    supplierBundleCode: item?.supplierBundleCode ?? bundle.supplierBundleCode,
    supplierBlockCode: item?.supplierBlockCode ?? bundle.supplierBlockCode,
    productDescription: item?.productDescription ?? `${birthstone.stoneSpeciesName} ${birthstone.stoneFinishName}`,
    sqFt: slab.sqFt,
    costPerSqFt,
    slabCost,
    salesQuotePrice: defaultPrice,
    matched: isVerifiedSlabMatched(item, bundle),
  };
}

export function verifyBundleAgainstDocuments(input: BundleVerificationInput) {
  const discrepancies: string[] = [];
  const { bundle, container, birthstone, slabs, invoice, packingListItems, landedCostBySlabId } = input;

  if (slabs.length === 0) {
    discrepancies.push(`Bundle ${bundle.qbrBundleId} has no active slabs.`);
  }

  const packingListMatches = checkPackingListMatch(input, discrepancies);
  const invoiceMatches = checkInvoiceMatch(input, discrepancies);

  if (!bundle.qbrBundleId.startsWith(`${container.qbrContainerId}.`)) {
    discrepancies.push(
      `Bundle ID ${bundle.qbrBundleId} does not match parent material order ${container.qbrContainerId}.`,
    );
  }

  const itemBySlabId = new Map(packingListItems.map((item) => [item.slabId, item]));
  const fallbackCostPerSqFt = Math.round((birthstone.defaultPricePerSqFt || 0) * 100) / 100;
  const slabDetails = slabs.map((slab) =>
    formatVerifiedSlabDetail(
      slab,
      itemBySlabId.get(slab.id) ?? null,
      bundle,
      birthstone,
      fallbackCostPerSqFt,
      landedCostBySlabId?.[slab.id],
    ),
  );

  const totalBundleCost = Math.round(slabDetails.reduce((sum, s) => sum + s.slabCost, 0) * 100) / 100;
  const totalBundleSqFt = slabDetails.reduce((sum, s) => sum + s.sqFt, 0);
  const costPerSqFt = totalBundleSqFt > 0
    ? Math.round((totalBundleCost / totalBundleSqFt) * 100) / 100
    : fallbackCostPerSqFt;
  const allSlabsAccountedFor = slabs.length > 0 && slabDetails.every((s) => s.matched);
  const refs = invoice
    ? buildDocumentRefs(invoice.containerNumber, invoice.orderCode)
    : { supplierInvoiceRef: null, supplierPackingListRef: null };

  return {
    packingListMatches,
    invoiceMatches,
    allSlabsAccountedFor,
    discrepancies,
    slabDetails,
    costPerSqFt,
    totalBundleCost,
    supplierInvoiceRef: refs.supplierInvoiceRef,
    supplierPackingListRef: refs.supplierPackingListRef,
  };
}

export function signBundleVerification(bundleId: number, digest: string, now = Date.now()): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("Server cannot sign bundle verification without SESSION_SECRET.");
  const payload: SignedBundleVerification = {
    bundleId,
    digest,
    expiresAt: now + 30 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyBundleVerification(
  token: string,
  bundleId: number,
  expectedDigest: string,
  now = Date.now(),
): boolean {
  try {
    const secret = process.env.SESSION_SECRET;
    if (!secret) return false;
    const [encoded, sig, extra] = token.split(".");
    if (!encoded || !sig || extra) return false;
    const expectedSig = createHmac("sha256", secret).update(encoded).digest();
    const actualSig = Buffer.from(sig, "base64url");
    if (actualSig.length !== expectedSig.length || !timingSafeEqual(actualSig, expectedSig)) {
      return false;
    }
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SignedBundleVerification;
    return (
      payload.bundleId === bundleId &&
      payload.digest === expectedDigest &&
      payload.expiresAt >= now
    );
  } catch {
    return false;
  }
}

async function resolveBundleCanonicalRows(
  bundle: typeof bundlesTable.$inferSelect,
  orgId: number,
) {
  const [materialOrder] = bundle.materialOrderRowId != null
    ? await db
        .select()
        .from(materialOrdersTable)
        .where(and(
          eq(materialOrdersTable.id, bundle.materialOrderRowId),
          eq(materialOrdersTable.organizationId, orgId),
        ))
    : [];
  const [physicalContainer] = materialOrder?.physicalContainerRowId != null
    ? await db
        .select()
        .from(physicalContainersTable)
        .where(and(
          eq(physicalContainersTable.id, materialOrder.physicalContainerRowId),
          eq(physicalContainersTable.organizationId, orgId),
        ))
    : [];
  const [legacyContainer] = await db
    .select()
    .from(containersTable)
    .where(and(eq(containersTable.id, bundle.containerId), eq(containersTable.organizationId, orgId)));
  return { materialOrder, physicalContainer, legacyContainer };
}

async function resolveBundleBirthstoneSummary(
  materialOrder: typeof materialOrdersTable.$inferSelect | undefined,
  legacyContainer: typeof containersTable.$inferSelect | undefined,
  orgId: number,
) {
  if (materialOrder) {
    const entry = await getMaterialCatalogEntry(orgId, materialOrder.materialOrderCode);
    if (entry) {
      return {
        birthstoneCode: entry.materialOrderCode,
        stoneSpeciesName: entry.stoneSpeciesName,
        stoneFinishName: entry.stoneFinishName,
        defaultPricePerSqFt: entry.defaultPricePerSqFt ?? 100,
      };
    }
  }
  if (!legacyContainer) return null;
  const [legacy] = await db
    .select()
    .from(birthstonesTable)
    .where(and(eq(birthstonesTable.id, legacyContainer.birthstoneId), eq(birthstonesTable.organizationId, orgId)));
  if (!legacy) return null;
  return {
    birthstoneCode: legacy.birthstoneCode,
    stoneSpeciesName: legacy.stoneSpeciesName,
    stoneFinishName: legacy.stoneFinishName,
    defaultPricePerSqFt: legacy.defaultPricePerSqFt,
  };
}

async function loadBundleMaterialAndContainer(
  bundle: typeof bundlesTable.$inferSelect,
  orgId: number,
) {
  const { materialOrder, physicalContainer, legacyContainer } = await resolveBundleCanonicalRows(bundle, orgId);
  if (!legacyContainer && !materialOrder) return null;
  const birthstone = await resolveBundleBirthstoneSummary(materialOrder, legacyContainer, orgId);
  if (!birthstone) return null;

  const supplierInvoiceId = materialOrder ? materialOrder.supplierInvoiceId : legacyContainer!.supplierInvoiceId;
  const container = {
    id: legacyContainer ? legacyContainer.id : materialOrder!.id,
    qbrContainerId: materialOrder ? materialOrder.materialOrderId : legacyContainer!.qbrContainerId,
    containerNumber: physicalContainer ? physicalContainer.containerId : (legacyContainer?.containerNumber ?? ""),
    vendorInvoiceNumber: physicalContainer
      ? physicalContainer.vendorInvoiceNumber
      : (legacyContainer?.vendorInvoiceNumber ?? ""),
  };
  return { container, birthstone, supplierInvoiceId };
}

async function countInvoiceBundlesAndSlabs(invoiceId: number, orgId: number) {
  const canonicalOrders = await db
    .select({ id: materialOrdersTable.id })
    .from(materialOrdersTable)
    .where(and(
      eq(materialOrdersTable.organizationId, orgId),
      eq(materialOrdersTable.supplierInvoiceId, invoiceId),
      eq(materialOrdersTable.status, 1),
    ));
  const [allBundles, allSlabs] = await Promise.all([
    db.select({ id: bundlesTable.id, containerId: bundlesTable.containerId, materialOrderRowId: bundlesTable.materialOrderRowId }).from(bundlesTable).where(and(eq(bundlesTable.organizationId, orgId), eq(bundlesTable.status, 1))),
    db.select({ id: slabsTable.id, containerId: slabsTable.containerId, materialOrderRowId: slabsTable.materialOrderRowId }).from(slabsTable).where(and(eq(slabsTable.organizationId, orgId), eq(slabsTable.status, 1))),
  ]);
  if (canonicalOrders.length > 0) {
    const orderIds = new Set(canonicalOrders.map((row) => row.id));
    return {
      bundleCount: allBundles.filter((b) => b.materialOrderRowId != null && orderIds.has(b.materialOrderRowId)).length,
      slabCount: allSlabs.filter((s) => s.materialOrderRowId != null && orderIds.has(s.materialOrderRowId)).length,
    };
  }
  const siblingContainers = await db
    .select({ id: containersTable.id })
    .from(containersTable)
    .where(and(eq(containersTable.supplierInvoiceId, invoiceId), eq(containersTable.status, 1)));
  const siblingIds = new Set(siblingContainers.map((c) => c.id));
  return {
    bundleCount: allBundles.filter((b) => siblingIds.has(b.containerId)).length,
    slabCount: allSlabs.filter((s) => siblingIds.has(s.containerId)).length,
  };
}

async function loadLandedCostMapForInvoice(
  orgId: number,
  invoice: { id: number } | null,
): Promise<Record<number, { landedCost: number; landedCostPerSqft: number }>> {
  const map: Record<number, { landedCost: number; landedCostPerSqft: number }> = {};
  if (!invoice) return map;
  const costBasis = await loadOrderCostBasisForInvoice(orgId, invoice.id);
  if (!costBasis) return map;
  for (const s of costBasis.slabs) {
    map[s.slabId] = { landedCost: s.landedCost, landedCostPerSqft: s.landedCostPerSqft };
  }
  return map;
}

async function loadBundleContext(bundleId: number, orgId: number): Promise<BundleVerificationInput | null> {
  const [bundle] = await db
    .select()
    .from(bundlesTable)
    .where(and(eq(bundlesTable.id, bundleId), eq(bundlesTable.organizationId, orgId), eq(bundlesTable.status, 1)));
  if (!bundle) return null;

  const resolved = await loadBundleMaterialAndContainer(bundle, orgId);
  if (!resolved) return null;
  const { container, birthstone, supplierInvoiceId } = resolved;

  const slabs = await db
    .select()
    .from(slabsTable)
    .where(and(eq(slabsTable.bundleId, bundle.id), eq(slabsTable.organizationId, orgId), eq(slabsTable.status, 1)))
    .orderBy(asc(slabsTable.slabSeq), asc(slabsTable.id));

  const invoice =
    supplierInvoiceId != null
      ? (
          await db
            .select()
            .from(supplierInvoicesTable)
            .where(and(eq(supplierInvoicesTable.id, supplierInvoiceId), eq(supplierInvoicesTable.organizationId, orgId)))
        )[0] ?? null
      : null;

  const packingList = invoice
    ? (
        await db
          .select()
          .from(supplierPackingListsTable)
          .where(eq(supplierPackingListsTable.supplierInvoiceId, invoice.id))
      )[0] ?? null
    : null;

  const packingListItems = packingList
    ? await db
        .select()
        .from(supplierPackingListItemsTable)
        .where(
          and(
            eq(supplierPackingListItemsTable.supplierPackingListId, packingList.id),
            eq(supplierPackingListItemsTable.bundleId, bundle.id),
          ),
        )
        .orderBy(asc(supplierPackingListItemsTable.rowNumber))
    : [];

  const totals = invoice ? await countInvoiceBundlesAndSlabs(invoice.id, orgId) : { bundleCount: 0, slabCount: 0 };
  const invoiceBundleCount = totals.bundleCount;
  const invoiceSlabCount = totals.slabCount;
  const landedCostBySlabId = await loadLandedCostMapForInvoice(orgId, invoice);

  return {
    bundle,
    container,
    birthstone,
    slabs,
    invoice,
    packingList: packingList
      ? {
          id: packingList.id,
          supplierInvoiceId: packingList.supplierInvoiceId,
          packingListNumber: packingList.packingListNumber,
          vendorInvoiceNumber: invoice?.vendorInvoiceNumber ?? container.vendorInvoiceNumber,
          containerNumber: invoice?.containerNumber ?? container.containerNumber,
          documentFileName: packingList.documentFileName,
          totalBundleCount: packingList.totalBundleCount,
          totalSlabCount: packingList.totalSlabCount,
          summary: packingList.summary,
        }
      : null,
    packingListItems,
    invoiceTotals: {
      bundleCount: invoiceBundleCount,
      slabCount: invoiceSlabCount,
    },
    landedCostBySlabId,
  };
}

function buildDigest(ctx: BundleVerificationInput, slabDetails: ReturnType<typeof verifyBundleAgainstDocuments>["slabDetails"]) {
  return hashJson({
    bundleId: ctx.bundle.id,
    qbrBundleId: ctx.bundle.qbrBundleId,
    invoiceId: ctx.invoice?.id ?? null,
    packingListId: ctx.packingList?.id ?? null,
    slabs: slabDetails.map((s) => ({
      slabId: s.slabId,
      qbrSlabId: s.qbrSlabId,
      supplierSlabNumber: s.supplierSlabNumber,
      sqFt: s.sqFt,
    })),
  });
}

function buildVerifyPromptPayload(
  ctx: BundleVerificationInput,
  check: ReturnType<typeof verifyBundleAgainstDocuments>,
) {
  return {
    bundle: {
      qbrBundleId: ctx.bundle.qbrBundleId,
      supplierBundleCode: ctx.bundle.supplierBundleCode,
      supplierBlockCode: ctx.bundle.supplierBlockCode,
      materialOrderCode: ctx.container.qbrContainerId,
      birthstoneCode: ctx.birthstone.birthstoneCode,
      material: `${ctx.birthstone.stoneSpeciesName} (${ctx.birthstone.stoneFinishName})`,
    },
    slabs: check.slabDetails,
    supplierPackingList: ctx.packingList
      ? {
          ref: check.supplierPackingListRef,
          documentFileName: ctx.packingList.documentFileName,
          vendorInvoiceNumber: ctx.packingList.vendorInvoiceNumber,
          containerNumber: ctx.packingList.containerNumber,
          totalBundleCount: ctx.packingList.totalBundleCount,
          totalSlabCount: ctx.packingList.totalSlabCount,
          mappedRowsForBundle: ctx.packingListItems.length,
        }
      : null,
    supplierInvoice: ctx.invoice
      ? {
          ref: check.supplierInvoiceRef,
          orderCode: ctx.invoice.orderCode,
          supplierName: ctx.invoice.supplierName,
          vendorInvoiceNumber: ctx.invoice.vendorInvoiceNumber,
          containerNumber: ctx.invoice.containerNumber,
          invoiceBundleCount: ctx.invoiceTotals.bundleCount,
          invoiceSlabCount: ctx.invoiceTotals.slabCount,
          totalAmount: ctx.invoice.totalAmount,
          currency: ctx.invoice.currency,
        }
      : null,
    deterministicCheck: {
      packingListMatches: check.packingListMatches,
      invoiceMatches: check.invoiceMatches,
      allSlabsAccountedFor: check.allSlabsAccountedFor,
      discrepancies: check.discrepancies,
    },
  };
}

function parseClaudeBundleVerdict(rawText: string): {
  summary: string;
  discrepancies: string[];
} {
  const cleaned = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return { summary: cleaned, discrepancies: [] };
  try {
    const parsed = JSON.parse(jsonMatch[0]) as { summary?: unknown; discrepancies?: unknown };
    const summary = typeof parsed.summary === "string" && parsed.summary.trim() ? parsed.summary.trim() : "";
    const discrepancies = Array.isArray(parsed.discrepancies)
      ? parsed.discrepancies.map((d) => String(d ?? "").trim()).filter(Boolean)
      : [];
    return { summary, discrepancies };
  } catch {
    const summaryFallback = cleaned.match(/"summary"\s*:\s*"((?:[^"\\]|\\.)*)/);
    return {
      summary: summaryFallback ? summaryFallback[1]!.replace(/\\"/g, '"').trim() : cleaned,
      discrepancies: [],
    };
  }
}

function formatVerifyDetailsResponse(input: {
  ctx: BundleVerificationInput;
  check: ReturnType<typeof verifyBundleAgainstDocuments>;
  claudeSummary: string;
  allDiscrepancies: string[];
  verified: boolean;
  verificationToken: string | null;
}) {
  const { ctx, check, verified } = input;
  const fallbackSummary = verified
    ? `Verified ${ctx.bundle.qbrBundleId} (${check.slabDetails.length} slabs) against packing list ${check.supplierPackingListRef ?? ""} and supplier invoice ${check.supplierInvoiceRef ?? ""}.`
    : "Discrepancies were detected between the bundle, packing list, and supplier invoice.";
  return {
    bundleId: ctx.bundle.id,
    qbrBundleId: ctx.bundle.qbrBundleId,
    supplierBundleCode: ctx.bundle.supplierBundleCode,
    supplierBlockCode: ctx.bundle.supplierBlockCode,
    materialOrderCode: ctx.container.qbrContainerId,
    birthstoneCode: ctx.birthstone.birthstoneCode,
    speciesName: ctx.birthstone.stoneSpeciesName,
    finishName: ctx.birthstone.stoneFinishName,
    costPerSqFt: check.costPerSqFt,
    totalBundleCost: check.totalBundleCost,
    supplierPackingListRef: check.supplierPackingListRef,
    supplierInvoiceRef: check.supplierInvoiceRef,
    packingListDocumentUrl: ctx.packingList ? `/api/storage/packing-lists/${ctx.packingList.id}/document` : null,
    invoiceDocumentUrl: ctx.invoice ? `/api/storage/invoices/${ctx.invoice.id}/document` : null,
    vendorInvoiceNumber: ctx.invoice?.vendorInvoiceNumber ?? ctx.container.vendorInvoiceNumber,
    containerNumber: (ctx.invoice?.containerNumber ?? ctx.container.containerNumber).replace(/[\s-]/g, ""),
    packingListMatches: check.packingListMatches,
    invoiceMatches: check.invoiceMatches,
    allSlabsAccountedFor: check.allSlabsAccountedFor,
    verified,
    claudeSummary: input.claudeSummary || fallbackSummary,
    discrepancies: input.allDiscrepancies,
    slabs: check.slabDetails,
    verificationToken: input.verificationToken,
  };
}

function isConfirmedBundleCheckValid(
  check: ReturnType<typeof verifyBundleAgainstDocuments>,
  verificationToken: string,
  bundleId: number,
  digest: string,
): boolean {
  return (
    check.packingListMatches &&
    check.invoiceMatches &&
    check.allSlabsAccountedFor &&
    verifyBundleVerification(verificationToken, bundleId, digest)
  );
}

async function runClaudeBundleVerification(input: {
  organizationId: number;
  actorId?: string | null;
  storefrontName: string;
  storefrontCode: string;
  promptPayload: ReturnType<typeof buildVerifyPromptPayload>;
}) {
  const message = await callClaudeForTenant({
    organizationId: input.organizationId,
    purpose: "bundle_confirm",
    actorId: input.actorId,
    max_tokens: 1024,
    messages: [
      {
        role: "user",
        content: [
          `You are the ${input.storefrontName} (${input.storefrontCode}, public-facing retail storefront) intake auditor verifying a stone bundle at Den 2.0.1 (${input.storefrontCode}-DELTA) before unpacking its slabs into Den 2.0.2.`,
          "Compare the bundle and every nested slab against the linked supplier packing list, and then verify the packing list against the linked supplier invoice.",
          "IMPORTANT etch naming canon: A linked supplier packing list ref ALWAYS increments the middle integer of the supplier invoice's orderCode by +1 (for example, invoice ref FCIU6384095_126.7.THR corresponds to packing list ref FCIU6384095_126.8.THR). That +1 increment is the expected canonical linkage — NEVER flag it as a discrepancy.",
          "Return ONLY raw JSON (no markdown code fences) with keys:",
          '- "summary": concise 2-sentence audit verdict (under 60 words) citing the bundle ID, crate/block code, landed cost, packing list ID, and supplier invoice ID.',
          '- "discrepancies": array of strings (empty array [] if everything matches cleanly).',
          "",
          JSON.stringify(input.promptPayload, null, 2),
        ].join("\n"),
      },
    ],
  });
  const textBlock = message.content.find((block) => block.type === "text");
  const rawText = textBlock && textBlock.type === "text" ? textBlock.text.trim() : "";
  return parseClaudeBundleVerdict(rawText);
}

async function resolveStorefrontLabel(orgId: number, orgName: string | undefined) {
  const facilities = await getOrCreateOrganizationFacilities(orgId, orgName);
  const storefront = facilities.find((f) => f.whId === 2);
  return {
    code: storefront?.code ?? "SHW",
    name: storefront?.name ?? orgName ?? "Retail Storefront",
  };
}

router.post("/bundles/:id/verify-details", async (req, res, next) => {
  try {
    const bundleId = Number(req.params.id);
    if (!Number.isInteger(bundleId) || bundleId <= 0) {
      res.status(400).json({ error: "Invalid bundle ID." });
      return;
    }

    const orgId = getTenantOrgId(req);
    const ctx = await loadBundleContext(bundleId, orgId);
    if (!ctx) {
      res.status(404).json({ error: "Bundle not found." });
      return;
    }
    const aiQuota = await checkAiIngestQuota(orgId, 1);
    if (!aiQuota.allowed) {
      res.status(402).json({ code: aiQuota.code, error: aiQuota.error });
      return;
    }
    const storefront = await resolveStorefrontLabel(orgId, req.tenant?.organizationName);

    if (ctx.bundle.movementStage !== 13 || ctx.bundle.denCode !== "2.0.1") {
      res.status(400).json({
        error: `Bundle ${ctx.bundle.qbrBundleId} is at Den ${ctx.bundle.denCode} (stage ${ctx.bundle.movementStage}). Only bundles in Den 2.0.1 (${storefront.code}-DELTA) can be verified and unpacked to 2.0.2.`,
      });
      return;
    }

    const check = verifyBundleAgainstDocuments(ctx);
    const verdict = await runClaudeBundleVerification({
      organizationId: orgId,
      actorId: req.user?.id,
      storefrontName: storefront.name,
      storefrontCode: storefront.code,
      promptPayload: buildVerifyPromptPayload(ctx, check),
    });

    await recordUsageEvent(orgId, "ai_bundle_audit", 1, ctx.bundle.qbrBundleId);
    const allDiscrepancies = Array.from(new Set([...check.discrepancies, ...verdict.discrepancies]));
    const verified =
      check.packingListMatches &&
      check.invoiceMatches &&
      check.allSlabsAccountedFor &&
      allDiscrepancies.length === 0;

    const digest = buildDigest(ctx, check.slabDetails);
    const verificationToken = verified ? signBundleVerification(ctx.bundle.id, digest) : null;

    res.json(
      formatVerifyDetailsResponse({
        ctx,
        check,
        claudeSummary: verdict.summary,
        allDiscrepancies,
        verified,
        verificationToken,
      }),
    );
  } catch (err) {
    next(err);
  }
});

router.post("/bundles/:id/confirm-unpack", async (req, res, next) => {
  try {
    const bundleId = Number(req.params.id);
    if (!Number.isInteger(bundleId) || bundleId <= 0) {
      res.status(400).json({ error: "Invalid bundle ID." });
      return;
    }

    const body = req.body as {
      performedBy?: unknown;
      verificationToken?: unknown;
      slabPrices?: unknown;
    };
    const performedBy = typeof body.performedBy === "string" ? body.performedBy.trim() : "";
    const verificationToken = typeof body.verificationToken === "string" ? body.verificationToken.trim() : "";

    if (!performedBy || !verificationToken) {
      res.status(400).json({ error: "performedBy and verificationToken are required." });
      return;
    }

    const ctx = await loadBundleContext(bundleId, getTenantOrgId(req));
    if (!ctx) {
      res.status(404).json({ error: "Bundle not found." });
      return;
    }
    if (ctx.bundle.movementStage !== 13 || ctx.bundle.denCode !== "2.0.1") {
      res.status(400).json({
        error: `Bundle ${ctx.bundle.qbrBundleId} must be in Den 2.0.1 (stage 13) to confirm and unpack to 2.0.2.`,
      });
      return;
    }

    const check = verifyBundleAgainstDocuments(ctx);
    const digest = buildDigest(ctx, check.slabDetails);
    if (!isConfirmedBundleCheckValid(check, verificationToken, ctx.bundle.id, digest)) {
      res.status(409).json({
        error: "Bundle verification token is invalid, expired, or the bundle details no longer match the packing list and supplier invoice. Run Claude verification again.",
      });
      return;
    }

    const priceOverrideBySlabId = parseSlabPriceOverrides(body.slabPrices);

    const nextStage = 14;
    const nextDef = getStageDef(nextStage);
    const targetDen = resolveDenForStage(nextStage);

    await db.transaction(async (tx) => {
      await tx
        .update(bundlesTable)
        .set({
          movementStage: nextStage,
          whId: targetDen.whId,
          whLocationId: targetDen.whLocationId,
          whSlot: targetDen.whSlot,
          denCode: targetDen.denCode,
        })
        .where(eq(bundlesTable.id, ctx.bundle.id));

      for (const slab of check.slabDetails) {
        const finalPrice = priceOverrideBySlabId.get(slab.slabId) ?? slab.salesQuotePrice;
        await tx
          .update(slabsTable)
          .set({
            movementStage: nextStage,
            whId: targetDen.whId,
            whLocationId: targetDen.whLocationId,
            whSlot: targetDen.whSlot,
            denCode: targetDen.denCode,
            slabSetRetailPrice: finalPrice,
          })
          .where(eq(slabsTable.id, slab.slabId));
      }

      const existingMemos = await tx
        .select({ version: movementMemosTable.version })
        .from(movementMemosTable)
        .where(and(eq(movementMemosTable.entityType, "bundle"), eq(movementMemosTable.entityId, ctx.bundle.id)));
      const nextVersion = existingMemos.reduce((max, row) => Math.max(max, row.version), 0) + 1;

      await tx.insert(movementMemosTable).values({
        organizationId: getTenantOrgId(req),
        entityType: "bundle",
        entityId: ctx.bundle.id,
        entityRef: ctx.bundle.qbrBundleId,
        version: nextVersion,
        fromDen: ctx.bundle.denCode,
        toDen: targetDen.denCode,
        fromStage: ctx.bundle.movementStage,
        toStage: nextStage,
        eventLabel: nextDef.warehouseEvent,
        performedBy,
        notes: `Verified with Claude against packing list ${check.supplierPackingListRef ?? ""} and supplier invoice ${check.supplierInvoiceRef ?? ""}; unpacked ${check.slabDetails.length} slabs to Den 2.0.2.`,
        isRollback: false,
      });
    });

    res.json({
      bundleId: ctx.bundle.id,
      qbrBundleId: ctx.bundle.qbrBundleId,
      movedToDen: targetDen.denCode,
      unpackedSlabCount: check.slabDetails.length,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
