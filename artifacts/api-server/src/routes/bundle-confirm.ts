import { Router, type IRouter } from "express";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { getOrCreateOrganizationFacilities } from "../lib/facilities";
import { checkAiIngestQuota, recordUsageEvent } from "../lib/usageQuotas";
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { anthropic } from "@workspace/integrations-anthropic-ai";
import {
  db,
  birthstonesTable,
  bundlesTable,
  containersTable,
  movementMemosTable,
  slabsTable,
  supplierInvoicesTable,
  supplierPackingListItemsTable,
  supplierPackingListsTable,
} from "@workspace/db";
import { getStageDef, resolveDenForStage } from "../lib/nqt-standards";
import { hashJson } from "./packing-list-ingest";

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

export function verifyBundleAgainstDocuments(input: BundleVerificationInput) {
  const discrepancies: string[] = [];
  const { bundle, container, birthstone, slabs, invoice, packingList, packingListItems, invoiceTotals } = input;

  if (slabs.length === 0) {
    discrepancies.push(`Bundle ${bundle.qbrBundleId} has no active slabs.`);
  }

  let packingListMatches = true;
  if (!packingList) {
    packingListMatches = false;
    discrepancies.push("No committed supplier packing list is linked to this bundle's supplier invoice.");
  } else {
    if (packingListItems.length !== slabs.length) {
      packingListMatches = false;
      discrepancies.push(
        `Packing list maps ${packingListItems.length} slab(s) to ${bundle.qbrBundleId}, but ${slabs.length} active slab(s) exist in the bundle.`,
      );
    }
    const itemBySlabId = new Map(packingListItems.map((item) => [item.slabId, item]));
    for (const slab of slabs) {
      const item = itemBySlabId.get(slab.id);
      if (!item) {
        packingListMatches = false;
        discrepancies.push(`Slab ${slab.qbrSlabId} is missing a packing-list assignment row.`);
        continue;
      }
      if (item.bundleId !== bundle.id) {
        packingListMatches = false;
        discrepancies.push(`Packing-list row #${item.rowNumber} maps slab ${slab.qbrSlabId} to a different bundle.`);
      }
      if (bundle.supplierBundleCode && norm(item.supplierBundleCode) !== norm(bundle.supplierBundleCode)) {
        packingListMatches = false;
        discrepancies.push(
          `Crate code mismatch on slab ${slab.qbrSlabId}: bundle has "${bundle.supplierBundleCode}" vs packing list "${item.supplierBundleCode}".`,
        );
      }
      if (
        bundle.supplierBlockCode &&
        item.supplierBlockCode &&
        norm(item.supplierBlockCode) !== norm(bundle.supplierBlockCode)
      ) {
        packingListMatches = false;
        discrepancies.push(
          `Block code mismatch on slab ${slab.qbrSlabId}: bundle has "${bundle.supplierBlockCode}" vs packing list "${item.supplierBlockCode}".`,
        );
      }
    }
  }

  let invoiceMatches = true;
  if (!invoice) {
    invoiceMatches = false;
    discrepancies.push("No supplier invoice is linked to this bundle's material order.");
  } else if (packingList) {
    if (packingList.supplierInvoiceId !== invoice.id) {
      invoiceMatches = false;
      discrepancies.push("Supplier packing list is not linked to the bundle's supplier invoice.");
    }
    if (norm(packingList.vendorInvoiceNumber) !== norm(invoice.vendorInvoiceNumber)) {
      invoiceMatches = false;
      discrepancies.push(
        `Vendor invoice mismatch: packing list "${packingList.vendorInvoiceNumber}" vs supplier invoice "${invoice.vendorInvoiceNumber}".`,
      );
    }
    if (norm(packingList.containerNumber) !== norm(invoice.containerNumber)) {
      invoiceMatches = false;
      discrepancies.push(
        `Container number mismatch: packing list "${packingList.containerNumber}" vs supplier invoice "${invoice.containerNumber}".`,
      );
    }
    if (packingList.totalBundleCount !== invoiceTotals.bundleCount) {
      invoiceMatches = false;
      discrepancies.push(
        `Invoice bundle total mismatch: packing list reports ${packingList.totalBundleCount} crate(s) vs invoice ${invoiceTotals.bundleCount}.`,
      );
    }
    if (packingList.totalSlabCount !== invoiceTotals.slabCount) {
      invoiceMatches = false;
      discrepancies.push(
        `Invoice slab total mismatch: packing list reports ${packingList.totalSlabCount} slab(s) vs invoice ${invoiceTotals.slabCount}.`,
      );
    }
  }

  if (!bundle.qbrBundleId.startsWith(`${container.qbrContainerId}.`)) {
    discrepancies.push(
      `Bundle ID ${bundle.qbrBundleId} does not match parent material order ${container.qbrContainerId}.`,
    );
  }

  const itemBySlabId = new Map(packingListItems.map((item) => [item.slabId, item]));
  const costPerSqFt = Math.round((birthstone.defaultPricePerSqFt || 0) * 100) / 100;
  const slabDetails = slabs.map((slab) => {
    const item = itemBySlabId.get(slab.id) ?? null;
    const slabCost = Math.round((birthstone.defaultPricePerSqFt || 0) * slab.sqFt * 100) / 100;
    const defaultPrice = Math.round((birthstone.defaultPricePerSqFt || 95) * slab.sqFt);
    const salesQuotePrice = slab.salesQuotePrice ?? defaultPrice;
    const matched = Boolean(
      item &&
        item.bundleId === bundle.id &&
        (!bundle.supplierBundleCode || norm(item.supplierBundleCode) === norm(bundle.supplierBundleCode)),
    );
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
      salesQuotePrice,
      matched,
    };
  });

  const totalBundleCost = Math.round(slabDetails.reduce((sum, s) => sum + s.slabCost, 0) * 100) / 100;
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

async function loadBundleContext(bundleId: number, orgId: number): Promise<BundleVerificationInput | null> {
  const [bundle] = await db
    .select()
    .from(bundlesTable)
    .where(and(eq(bundlesTable.id, bundleId), eq(bundlesTable.organizationId, orgId), eq(bundlesTable.status, 1)));
  if (!bundle) return null;

  const [container] = await db
    .select()
    .from(containersTable)
    .where(and(eq(containersTable.id, bundle.containerId), eq(containersTable.organizationId, orgId)));
  if (!container) return null;

  const [birthstone] = await db
    .select()
    .from(birthstonesTable)
    .where(and(eq(birthstonesTable.id, container.birthstoneId), eq(birthstonesTable.organizationId, orgId)));
  if (!birthstone) return null;

  const slabs = await db
    .select()
    .from(slabsTable)
    .where(and(eq(slabsTable.bundleId, bundle.id), eq(slabsTable.organizationId, orgId), eq(slabsTable.status, 1)))
    .orderBy(asc(slabsTable.slabSeq), asc(slabsTable.id));

  const invoice =
    container.supplierInvoiceId != null
      ? (
          await db
            .select()
            .from(supplierInvoicesTable)
            .where(and(eq(supplierInvoicesTable.id, container.supplierInvoiceId), eq(supplierInvoicesTable.organizationId, orgId)))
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

  let invoiceBundleCount = 0;
  let invoiceSlabCount = 0;
  if (invoice) {
    const siblingContainers = await db
      .select({ id: containersTable.id })
      .from(containersTable)
      .where(and(eq(containersTable.supplierInvoiceId, invoice.id), eq(containersTable.status, 1)));
    const siblingIds = new Set(siblingContainers.map((c) => c.id));
    const [allBundles, allSlabs] = await Promise.all([
      db.select({ id: bundlesTable.id, containerId: bundlesTable.containerId }).from(bundlesTable).where(and(eq(bundlesTable.organizationId, orgId), eq(bundlesTable.status, 1))),
      db.select({ id: slabsTable.id, containerId: slabsTable.containerId }).from(slabsTable).where(and(eq(slabsTable.organizationId, orgId), eq(slabsTable.status, 1))),
    ]);
    invoiceBundleCount = allBundles.filter((b) => siblingIds.has(b.containerId)).length;
    invoiceSlabCount = allSlabs.filter((s) => siblingIds.has(s.containerId)).length;
  }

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

router.post("/bundles/:id/verify-details", async (req, res, next) => {
  try {
    const bundleId = Number(req.params.id);
    if (!Number.isInteger(bundleId) || bundleId <= 0) {
      res.status(400).json({ error: "Invalid bundle ID." });
      return;
    }

    const ctx = await loadBundleContext(bundleId, getTenantOrgId(req));
    if (!ctx) {
      res.status(404).json({ error: "Bundle not found." });
      return;
    }
    const orgId = getTenantOrgId(req);
    const aiQuota = await checkAiIngestQuota(orgId, 1);
    if (!aiQuota.allowed) {
      res.status(402).json({ code: aiQuota.code, error: aiQuota.error });
      return;
    }
    const facilities = await getOrCreateOrganizationFacilities(
      orgId,
      req.tenant?.organizationName,
    );
    const storefront = facilities.find((f) => f.whId === 2);
    const storefrontCode = storefront?.code ?? "SHW";
    const storefrontName = storefront?.name ?? req.tenant?.organizationName ?? "Retail Storefront";

    if (ctx.bundle.movementStage !== 13 || ctx.bundle.denCode !== "2.0.1") {
      res.status(400).json({
        error: `Bundle ${ctx.bundle.qbrBundleId} is at Den ${ctx.bundle.denCode} (stage ${ctx.bundle.movementStage}). Only bundles in Den 2.0.1 (${storefrontCode}-DELTA) can be verified and unpacked to 2.0.2.`,
      });
      return;
    }

    const check = verifyBundleAgainstDocuments(ctx);

    let claudeSummary = "";
    let claudeDiscrepancies: string[] = [];
    const promptPayload = {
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

    const message = await anthropic.messages.create({
      model: "claude-sonnet-5-5",
      max_tokens: 1024,
      messages: [
        {
          role: "user",
          content: [
            `You are the ${storefrontName} (${storefrontCode}, public-facing retail storefront) intake auditor verifying a stone bundle at Den 2.0.1 (${storefrontCode}-DELTA) before unpacking its slabs into Den 2.0.2.`,
            "Compare the bundle and every nested slab against the linked supplier packing list, and then verify the packing list against the linked supplier invoice.",
            "IMPORTANT etch naming canon: A linked supplier packing list ref ALWAYS increments the middle integer of the supplier invoice's orderCode by +1 (for example, invoice ref FCIU6384095_126.7.THR corresponds to packing list ref FCIU6384095_126.8.THR). That +1 increment is the expected canonical linkage — NEVER flag it as a discrepancy.",
            "Return ONLY valid JSON with keys:",
            '- "summary": concise 2-sentence audit verdict citing the bundle ID, crate/block code, unit/bundle cost, packing list ID, and supplier invoice ID.',
            '- "discrepancies": array of strings (empty array [] if everything matches cleanly).',
            "",
            JSON.stringify(promptPayload, null, 2),
          ].join("\n"),
        },
      ],
    });

    const textBlock = message.content.find((block) => block.type === "text");
    const rawText = textBlock && textBlock.type === "text" ? textBlock.text.trim() : "";
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]) as { summary?: unknown; discrepancies?: unknown };
        if (typeof parsed.summary === "string" && parsed.summary.trim()) {
          claudeSummary = parsed.summary.trim();
        }
        if (Array.isArray(parsed.discrepancies)) {
          claudeDiscrepancies = parsed.discrepancies
            .map((d) => String(d ?? "").trim())
            .filter(Boolean);
        }
      } catch {
        claudeSummary = rawText;
      }
    } else {
      claudeSummary = rawText;
    }

    await recordUsageEvent(orgId, "ai_bundle_audit", 1, ctx.bundle.qbrBundleId);
    const allDiscrepancies = Array.from(new Set([...check.discrepancies, ...claudeDiscrepancies]));
    const verified =
      check.packingListMatches &&
      check.invoiceMatches &&
      check.allSlabsAccountedFor &&
      allDiscrepancies.length === 0;

    const digest = buildDigest(ctx, check.slabDetails);
    const verificationToken = verified ? signBundleVerification(ctx.bundle.id, digest) : null;

    res.json({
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
      claudeSummary:
        claudeSummary ||
        (verified
          ? `Verified ${ctx.bundle.qbrBundleId} (${check.slabDetails.length} slabs) against packing list ${check.supplierPackingListRef ?? ""} and supplier invoice ${check.supplierInvoiceRef ?? ""}.`
          : "Discrepancies were detected between the bundle, packing list, and supplier invoice."),
      discrepancies: allDiscrepancies,
      slabs: check.slabDetails,
      verificationToken,
    });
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
    const performedBy = typeof body.performedBy === "string" && body.performedBy.trim()
      ? body.performedBy.trim()
      : "";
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
    if (
      !check.packingListMatches ||
      !check.invoiceMatches ||
      !check.allSlabsAccountedFor ||
      !verifyBundleVerification(verificationToken, ctx.bundle.id, digest)
    ) {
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
