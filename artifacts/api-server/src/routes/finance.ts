import { Router, type IRouter } from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  bundlesTable,
  cogsEntriesTable,
  costLayersTable,
  db,
  LANDED_COST_TYPES,
  landedCostAllocationsTable,
  PRICING_VARIANCE_TYPES,
  pricingVariancesTable,
  remnantsTable,
  slabsTable,
  VARIANCE_BASELINE_SOURCES,
  type LandedCostType,
  type PricingVarianceType,
  type VarianceBaselineSource,
} from "@workspace/db";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { requireFinanceAccess } from "../lib/finance-rbac";
import {
  allocateLandedCostBySqft,
  computePricingVariance,
  splitSlabCostForRemnant,
} from "../lib/finance-cogs";

const router: IRouter = Router();
router.use("/finance", requireFinanceAccess);

const VALID_LANDED_COST_TYPES = new Set<string>(LANDED_COST_TYPES);
const VALID_VARIANCE_TYPES = new Set<string>(PRICING_VARIANCE_TYPES);
const VALID_BASELINE_SOURCES = new Set<string>(VARIANCE_BASELINE_SOURCES);

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function actorLabel(req: { user?: { email?: string | null; id?: string } }): string {
  return req.user?.email ?? req.user?.id ?? "system";
}

router.get("/finance/summary", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const [allocations, layers, cogs, variances, remnants] = await Promise.all([
      db.select().from(landedCostAllocationsTable).where(eq(landedCostAllocationsTable.organizationId, orgId))
        .orderBy(desc(landedCostAllocationsTable.createdAt)).limit(50),
      db.select().from(costLayersTable).where(eq(costLayersTable.organizationId, orgId))
        .orderBy(desc(costLayersTable.createdAt)).limit(100),
      db.select().from(cogsEntriesTable).where(eq(cogsEntriesTable.organizationId, orgId))
        .orderBy(desc(cogsEntriesTable.recognizedAt)).limit(100),
      db.select().from(pricingVariancesTable).where(eq(pricingVariancesTable.organizationId, orgId))
        .orderBy(desc(pricingVariancesTable.createdAt)).limit(100),
      db.select().from(remnantsTable).where(and(eq(remnantsTable.organizationId, orgId), eq(remnantsTable.status, 1)))
        .orderBy(desc(remnantsTable.createdAt)).limit(100),
    ]);

    const totalCogsCents = cogs.reduce((sum, r) => sum + Number(r.costCents), 0);
    const totalRevenueCents = cogs.reduce((sum, r) => sum + Number(r.revenueCents), 0);
    const totalLandedAllocatedCents = allocations.reduce((sum, r) => sum + Number(r.totalAmountCents), 0);
    const varianceByType = variances.reduce<Record<string, number>>((acc, v) => {
      acc[v.varianceType] = (acc[v.varianceType] ?? 0) + Number(v.varianceCents);
      return acc;
    }, {});

    res.json({
      totals: {
        totalCogsCents,
        totalRevenueCents,
        totalGrossMarginCents: totalRevenueCents - totalCogsCents,
        totalLandedAllocatedCents,
        activeRemnantCount: remnants.length,
        varianceByTypeCents: varianceByType,
      },
      landedCostAllocations: allocations,
      costLayers: layers,
      cogsEntries: cogs,
      pricingVariances: variances,
      remnants,
    });
  } catch (err) {
    next(err);
  }
});

function parseCurrency(raw: unknown): string {
  return typeof raw === "string" && raw.trim() ? raw.trim().toUpperCase() : "USD";
}

function parseOptionalText(raw: unknown): string | null {
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

function parseLandedCostBody(body: Record<string, unknown>) {
  const costType = typeof body.costType === "string" ? body.costType.trim() : "";
  const totalAmountCents = parsePositiveInt(body.totalAmountCents);
  const bundleId = body.bundleId != null ? parsePositiveInt(body.bundleId) : null;
  const supplierInvoiceId = body.supplierInvoiceId != null ? parsePositiveInt(body.supplierInvoiceId) : null;
  const slabIds = Array.isArray(body.slabIds)
    ? body.slabIds.map(parsePositiveInt).filter((v): v is number => v !== null)
    : [];
  if (!VALID_LANDED_COST_TYPES.has(costType) || !totalAmountCents) {
    return { error: "Valid costType and positive integer totalAmountCents are required." };
  }
  if (!bundleId && slabIds.length === 0) {
    return { error: "Provide bundleId or at least one slabId to allocate landed cost." };
  }
  return {
    data: {
      costType: costType as LandedCostType,
      totalAmountCents,
      bundleId,
      supplierInvoiceId,
      slabIds,
      currency: parseCurrency(body.currency),
      reference: parseOptionalText(body.reference),
      notes: parseOptionalText(body.notes),
    },
  };
}

async function resolveSlabCostBasisCents(
  orgId: number,
  slabId: number,
  slabCostBasis: number | null,
  explicitRaw: unknown,
): Promise<number> {
  const explicitCostCents = explicitRaw != null ? Number(explicitRaw) : null;
  if (explicitCostCents !== null && Number.isInteger(explicitCostCents) && explicitCostCents >= 0) {
    return explicitCostCents;
  }
  const existingLayers = await db
    .select({ amountCents: costLayersTable.amountCents })
    .from(costLayersTable)
    .where(and(eq(costLayersTable.organizationId, orgId), eq(costLayersTable.slabId, slabId)));
  const layerTotalCents = existingLayers.reduce((sum, l) => sum + Number(l.amountCents), 0);
  return layerTotalCents > 0 ? layerTotalCents : Math.round(Number(slabCostBasis ?? 0) * 100);
}

router.post("/finance/landed-costs", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const parsed = parseLandedCostBody((req.body ?? {}) as Record<string, unknown>);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const input = parsed.data;

    if (input.bundleId) {
      const [bundle] = await db.select({ id: bundlesTable.id }).from(bundlesTable)
        .where(and(eq(bundlesTable.id, input.bundleId), eq(bundlesTable.organizationId, orgId))).limit(1);
      if (!bundle) {
        res.status(404).json({ error: "Bundle not found." });
        return;
      }
    }

    const targetSlabs = input.bundleId
      ? await db.select({ id: slabsTable.id, sqft: slabsTable.slabSqft }).from(slabsTable)
          .where(and(eq(slabsTable.organizationId, orgId), eq(slabsTable.bundleId, input.bundleId), eq(slabsTable.status, 1)))
      : await db.select({ id: slabsTable.id, sqft: slabsTable.slabSqft }).from(slabsTable)
          .where(and(eq(slabsTable.organizationId, orgId), inArray(slabsTable.id, input.slabIds), eq(slabsTable.status, 1)));

    if (targetSlabs.length === 0) {
      res.status(404).json({ error: "No active slabs found for landed cost allocation." });
      return;
    }

    const allocations = allocateLandedCostBySqft(
      input.totalAmountCents,
      targetSlabs.map((s) => ({ slabId: s.id, sqft: Number(s.sqft) })),
    );
    const totalSqft = targetSlabs.reduce((sum, s) => sum + Number(s.sqft), 0);
    const recordedBy = actorLabel(req);

    const created = await db.transaction(async (tx) => {
      const [allocation] = await tx
        .insert(landedCostAllocationsTable)
        .values({
          organizationId: orgId,
          supplierInvoiceId: input.supplierInvoiceId,
          bundleId: input.bundleId,
          costType: input.costType,
          totalAmountCents: input.totalAmountCents,
          currency: input.currency,
          allocationMethod: "by_sqft",
          totalSqftBasis: totalSqft.toFixed(4),
          reference: input.reference,
          notes: input.notes,
          recordedBy,
        })
        .returning();

      const layers = await tx
        .insert(costLayersTable)
        .values(
          allocations.map((a) => ({
            organizationId: orgId,
            slabId: a.slabId,
            landedCostAllocationId: allocation!.id,
            layerType: input.costType,
            amountCents: a.allocatedCents,
            currency: input.currency,
            sqftBasis: a.sqft.toFixed(4),
            notes: input.notes,
            recordedBy,
          })),
        )
        .returning();

      return { allocation: allocation!, layers };
    });

    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

router.post("/finance/remnants", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const parentSlabId = parsePositiveInt(body.parentSlabId);
    const consumedSqft = Number(body.consumedSqft);
    const salesInvoiceId = body.salesInvoiceId != null ? parsePositiveInt(body.salesInvoiceId) : null;
    const revenueCents = body.revenueCents != null ? Number(body.revenueCents) : 0;
    const currency = parseCurrency(body.currency);

    if (!parentSlabId || !(consumedSqft > 0) || !Number.isInteger(revenueCents)) {
      res.status(400).json({ error: "Valid parentSlabId and positive consumedSqft are required." });
      return;
    }

    const [slab] = await db
      .select()
      .from(slabsTable)
      .where(and(eq(slabsTable.id, parentSlabId), eq(slabsTable.organizationId, orgId)))
      .limit(1);
    if (!slab) {
      res.status(404).json({ error: "Parent slab not found." });
      return;
    }

    const originalSqft = Number(slab.slabSqft);
    if (!(consumedSqft < originalSqft)) {
      res.status(400).json({ error: "consumedSqft must be strictly less than parent slab square footage." });
      return;
    }

    const totalCostCents = await resolveSlabCostBasisCents(orgId, parentSlabId, slab.slabCostBasis, body.totalCostCents);
    const split = splitSlabCostForRemnant(totalCostCents, originalSqft, consumedSqft);
    const remnantCode = parseOptionalText(body.remnantCode) ?? `${slab.qbrSlabId}-REM-${Date.now().toString(36).toUpperCase()}`;
    const denCode = parseOptionalText(body.denCode) ?? slab.denCode;
    const recordedBy = actorLabel(req);

    const created = await db.transaction(async (tx) => {
      const [remnant] = await tx
        .insert(remnantsTable)
        .values({
          organizationId: orgId,
          parentSlabId,
          remnantCode,
          originalSlabSqft: split.originalSqft.toFixed(4),
          consumedSqft: split.consumedSqft.toFixed(4),
          remnantSqft: split.remnantSqft.toFixed(4),
          allocatedCostCents: split.remnantCostCents,
          consumedCostCents: split.consumedCostCents,
          currency,
          denCode,
          notes: parseOptionalText(body.notes),
          createdBy: recordedBy,
        })
        .returning();

      const [cogsEntry] = await tx
        .insert(cogsEntriesTable)
        .values({
          organizationId: orgId,
          slabId: parentSlabId,
          salesInvoiceId,
          remnantId: remnant!.id,
          entryType: "job_consumption",
          consumedSqft: split.consumedSqft.toFixed(4),
          costCents: split.consumedCostCents,
          revenueCents,
          grossMarginCents: revenueCents - split.consumedCostCents,
          currency,
          notes: `Area-proportional remnant split (${split.consumedSqft}/${split.originalSqft} sqft)`,
          recordedBy,
        })
        .returning();

      await tx.insert(costLayersTable).values({
        organizationId: orgId,
        slabId: parentSlabId,
        layerType: "remnant_split",
        amountCents: -split.consumedCostCents,
        currency,
        sqftBasis: split.consumedSqft.toFixed(4),
        notes: `Allocated ${split.consumedCostCents}c to COGS; ${split.remnantCostCents}c retained on remnant ${remnantCode}`,
        recordedBy,
      });

      return { remnant: remnant!, cogsEntry: cogsEntry!, split };
    });

    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

router.post("/finance/variances", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const varianceType = typeof body.varianceType === "string" ? body.varianceType.trim() : "";
    const baselineSource = typeof body.baselineSource === "string" ? body.baselineSource.trim() : "";
    const expectedCents = Number(body.expectedCents);
    const actualCents = Number(body.actualCents);
    const slabId = body.slabId != null ? parsePositiveInt(body.slabId) : null;
    const salesInvoiceId = body.salesInvoiceId != null ? parsePositiveInt(body.salesInvoiceId) : null;
    const currency = typeof body.currency === "string" && body.currency.trim() ? body.currency.trim().toUpperCase() : "USD";

    if (
      !VALID_VARIANCE_TYPES.has(varianceType) ||
      !VALID_BASELINE_SOURCES.has(baselineSource) ||
      !Number.isInteger(expectedCents) ||
      !Number.isInteger(actualCents)
    ) {
      res.status(400).json({
        error: "Valid varianceType, baselineSource, and integer expectedCents/actualCents are required.",
      });
      return;
    }

    const computed = computePricingVariance(expectedCents, actualCents);
    const [variance] = await db
      .insert(pricingVariancesTable)
      .values({
        organizationId: orgId,
        slabId,
        salesInvoiceId,
        varianceType: varianceType as PricingVarianceType,
        baselineSource: baselineSource as VarianceBaselineSource,
        expectedCents: computed.expectedCents,
        actualCents: computed.actualCents,
        varianceCents: computed.varianceCents,
        currency,
        notes: typeof body.notes === "string" ? body.notes.trim() || null : null,
        recordedBy: actorLabel(req),
      })
      .returning();

    res.status(201).json({ variance, isFavorable: computed.isFavorable });
  } catch (err) {
    next(err);
  }
});

export default router;
