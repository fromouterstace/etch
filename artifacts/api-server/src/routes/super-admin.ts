import { Router, type IRouter, type NextFunction, type Request, type Response } from "express";
import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import {
  birthstonesTable,
  bundlePhotosTable,
  bundlesTable,
  clientsTable,
  containersTable,
  db,
  emailProviderConfigsTable,
  materialCodesTable,
  materialOrderCodesTable,
  materialOrdersTable,
  movementMemosTable,
  organizationFacilitiesTable,
  organizationInvitationsTable,
  organizationMembershipsTable,
  organizationsTable,
  organizationUsageEventsTable,
  physicalContainersTable,
  procurementPlanLinesTable,
  procurementPlansTable,
  salesQuotesTable,
  slabsTable,
  stoneClassesTable,
  stoneFinishesTable,
  stoneSpeciesTable,
  stoneSuppliersTable,
  superAdminSeoAuditsTable,
  supplierInvoicesTable,
  supplierInvoiceItemsTable,
  supplierPackingListItemsTable,
  supplierPackingListsTable,
  ordersTable,
  slabCostLedgerTable,
  paymentTransactionsTable,
  salesInvoiceItemsTable,
  salesInvoicesTable,
  warehouseDensTable,
  suppliersTable,
  systemUsersTable,
  userActivityEventsTable,
} from "@workspace/db";
import { listMaterialCatalog } from "../lib/material-catalog";
import { runSeoAeoGeoAudit } from "../lib/seoAeoGeoAudit";
import {
  computeActiveUserMetrics,
  formatUtcDate,
  isAbandonedCart,
  isSuperAdminUser,
} from "../lib/superAdmin";
import { trustedRlsContextMiddleware } from "../middlewares/rlsContextMiddleware";
import {
  computeTrialDaysRemaining,
  isTrialExpired,
  PLAN_LIMITS,
  resolveEffectivePlanTier,
} from "../lib/usageQuotas";

const router: IRouter = Router();

async function requireSuperAdmin(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.isAuthenticated() || !req.user?.id) {
      res.status(401).json({ error: "Authentication required." });
      return;
    }
    const allowed = await isSuperAdminUser(req.user.id, req.user.email);
    if (!allowed) {
      res.status(403).json({ error: "Super-admin privileges required." });
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
}

router.use("/super-admin", requireSuperAdmin, trustedRlsContextMiddleware);

router.get("/super-admin/overview", async (_req, res, next) => {
  try {
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
    const activityCutoff = formatUtcDate(new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000));

    const [orgs, seats, invites, slabs, usageEvents, activityEvents, quotes] = await Promise.all([
      db.select().from(organizationsTable).orderBy(asc(organizationsTable.id)),
      db
        .select({
          organizationId: systemUsersTable.organizationId,
          total: sql<number>`count(*)::int`,
        })
        .from(systemUsersTable)
        .where(eq(systemUsersTable.isActive, true))
        .groupBy(systemUsersTable.organizationId),
      db
        .select({
          organizationId: organizationInvitationsTable.organizationId,
          total: sql<number>`count(*)::int`,
        })
        .from(organizationInvitationsTable)
        .where(eq(organizationInvitationsTable.status, "pending"))
        .groupBy(organizationInvitationsTable.organizationId),
      db
        .select({
          organizationId: slabsTable.organizationId,
          total: sql<number>`count(*)::int`,
        })
        .from(slabsTable)
        .where(eq(slabsTable.status, 1))
        .groupBy(slabsTable.organizationId),
      db
        .select({
          organizationId: organizationUsageEventsTable.organizationId,
          total: sql<number>`coalesce(sum(${organizationUsageEventsTable.units}), 0)::int`,
        })
        .from(organizationUsageEventsTable)
        .where(gte(organizationUsageEventsTable.createdAt, monthStart))
        .groupBy(organizationUsageEventsTable.organizationId),
      db
        .select({
          organizationId: userActivityEventsTable.organizationId,
          userId: userActivityEventsTable.userId,
          activityDate: userActivityEventsTable.activityDate,
        })
        .from(userActivityEventsTable)
        .where(gte(userActivityEventsTable.activityDate, activityCutoff)),
      db
        .select({
          organizationId: salesQuotesTable.organizationId,
          status: salesQuotesTable.status,
          stage: salesQuotesTable.stage,
          totalAmount: salesQuotesTable.totalAmount,
          paidAt: salesQuotesTable.paidAt,
          cancelledAt: salesQuotesTable.cancelledAt,
          createdAt: salesQuotesTable.createdAt,
        })
        .from(salesQuotesTable)
        .where(eq(salesQuotesTable.status, 1)),
    ]);

    const seatMap = new Map<number, number>();
    for (const r of seats) seatMap.set(r.organizationId, (seatMap.get(r.organizationId) ?? 0) + Number(r.total));
    for (const r of invites) seatMap.set(r.organizationId, (seatMap.get(r.organizationId) ?? 0) + Number(r.total));

    const slabMap = new Map(slabs.map((r) => [r.organizationId, Number(r.total)]));
    const aiMap = new Map(usageEvents.map((r) => [r.organizationId, Number(r.total)]));
    const completedOrgs = orgs.filter((org) => org.onboardingComplete);
    const completedOrganizationIds = new Set(completedOrgs.map((org) => org.id));
    const incompleteSignups = orgs
      .filter((org) => !org.onboardingComplete)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((org) => ({
        id: org.id,
        slug: org.slug,
        name: org.name,
        createdAt: org.createdAt.toISOString(),
      }));
    const activeMetrics = computeActiveUserMetrics(
      activityEvents.filter((event) => completedOrganizationIds.has(event.organizationId)),
      now,
    );

    const abandonedByOrg = new Map<number, { count: number; valueUsd: number }>();
    let totalAbandonedCount = 0;
    let totalAbandonedValueUsd = 0;

    for (const q of quotes) {
      if (!completedOrganizationIds.has(q.organizationId)) continue;
      if (!isAbandonedCart(q, now)) continue;
      totalAbandonedCount += 1;
      totalAbandonedValueUsd += q.totalAmount ?? 0;
      const cur = abandonedByOrg.get(q.organizationId) ?? { count: 0, valueUsd: 0 };
      cur.count += 1;
      cur.valueUsd += q.totalAmount ?? 0;
      abandonedByOrg.set(q.organizationId, cur);
    }

    const organizationRows = completedOrgs.map((org) => {
      const planTier = resolveEffectivePlanTier({
        storedTier: org.planTier,
        stripeSubscriptionId: org.stripeSubscriptionId,
      });
      const act = activeMetrics.byOrganization.get(org.id) ?? { dau: 0, wau: 0, mau: 0 };
      const ab = abandonedByOrg.get(org.id) ?? { count: 0, valueUsd: 0 };
      return {
        id: org.id,
        slug: org.slug,
        name: org.name,
        status: org.status,
        planTier,
        planLabel: PLAN_LIMITS[planTier].label,
        stripeSubscriptionId: org.stripeSubscriptionId,
        trialEndsAt: org.trialEndsAt ? org.trialEndsAt.toISOString() : null,
        trialExpired: isTrialExpired(org, now),
        trialDaysRemaining:
          planTier === "trial" ? computeTrialDaysRemaining(org.trialEndsAt, now) : null,
        seats: seatMap.get(org.id) ?? 0,
        activeSlabs: slabMap.get(org.id) ?? 0,
        monthlyAiIngests: aiMap.get(org.id) ?? 0,
        dau: act.dau,
        wau: act.wau,
        mau: act.mau,
        abandonedCartsCount: ab.count,
        abandonedCartsValueUsd: Math.round(ab.valueUsd * 100) / 100,
        createdAt: org.createdAt.toISOString(),
      };
    });

    res.json({
      generatedAt: now.toISOString(),
      summary: {
        dau: activeMetrics.overall.dau,
        wau: activeMetrics.overall.wau,
        mau: activeMetrics.overall.mau,
        totalOrganizations: organizationRows.length,
        activeOrganizations: completedOrgs.filter((o) => o.status === "active").length,
        suspendedOrganizations: completedOrgs.filter((o) => o.status === "suspended").length,
        incompleteOrganizations: incompleteSignups.length,
        totalActiveSlabs: organizationRows.reduce((s, o) => s + o.activeSlabs, 0),
        totalMonthlyAiIngests: organizationRows.reduce((s, o) => s + o.monthlyAiIngests, 0),
        abandonedCartsCount: totalAbandonedCount,
        abandonedCartsValueUsd: Math.round(totalAbandonedValueUsd * 100) / 100,
      },
      organizations: organizationRows,
      incompleteSignups,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/super-admin/organizations/:orgId/status", async (req, res, next) => {
  try {
    const orgId = Number(req.params.orgId);
    const nextStatus = req.body?.status;
    if (!Number.isInteger(orgId) || orgId <= 0) {
      res.status(400).json({ error: "Invalid organization ID." });
      return;
    }
    if (nextStatus !== "active" && nextStatus !== "suspended") {
      res.status(400).json({ error: "status must be 'active' or 'suspended'." });
      return;
    }

    const [updated] = await db
      .update(organizationsTable)
      .set({ status: nextStatus, updatedAt: new Date() })
      .where(eq(organizationsTable.id, orgId))
      .returning();

    if (!updated) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }

    res.json({
      id: updated.id,
      slug: updated.slug,
      name: updated.name,
      status: updated.status,
    });
  } catch (err) {
    next(err);
  }
});

router.get("/super-admin/organizations/:orgId/export", async (req, res, next) => {
  try {
    const orgId = Number(req.params.orgId);
    if (!Number.isInteger(orgId) || orgId <= 0) {
      res.status(400).json({ error: "Invalid organization ID." });
      return;
    }

    const [org] = await db
      .select()
      .from(organizationsTable)
      .where(eq(organizationsTable.id, orgId))
      .limit(1);
    if (!org) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }

    const [
      facilities,
      memberships,
      systemUsers,
      clients,
      suppliers,
      birthstones,
      materialCatalog,
      physicalContainers,
      materialOrders,
      containers,
      bundles,
      slabs,
      quotes,
      memos,
      usageEvents,
    ] = await Promise.all([
      db.select().from(organizationFacilitiesTable).where(eq(organizationFacilitiesTable.organizationId, orgId)),
      db.select().from(organizationMembershipsTable).where(eq(organizationMembershipsTable.organizationId, orgId)),
      db.select().from(systemUsersTable).where(eq(systemUsersTable.organizationId, orgId)),
      db.select().from(clientsTable).where(eq(clientsTable.organizationId, orgId)),
      db.select().from(suppliersTable).where(eq(suppliersTable.organizationId, orgId)),
      db.select().from(birthstonesTable).where(eq(birthstonesTable.organizationId, orgId)),
      listMaterialCatalog(orgId),
      db.select().from(physicalContainersTable).where(eq(physicalContainersTable.organizationId, orgId)),
      db.select().from(materialOrdersTable).where(eq(materialOrdersTable.organizationId, orgId)),
      db.select().from(containersTable).where(eq(containersTable.organizationId, orgId)),
      db.select().from(bundlesTable).where(eq(bundlesTable.organizationId, orgId)),
      db.select().from(slabsTable).where(eq(slabsTable.organizationId, orgId)),
      db.select().from(salesQuotesTable).where(eq(salesQuotesTable.organizationId, orgId)),
      db.select().from(movementMemosTable).where(eq(movementMemosTable.organizationId, orgId)),
      db.select().from(organizationUsageEventsTable).where(eq(organizationUsageEventsTable.organizationId, orgId)),
    ]);

    res.setHeader("Content-Disposition", `attachment; filename="${org.slug}-tenant-export.json"`);
    res.json({
      exportedAt: new Date().toISOString(),
      organization: org,
      facilities,
      memberships,
      systemUsers,
      clients,
      suppliers,
      birthstones,
      materialCatalog,
      physicalContainers,
      materialOrders,
      containers,
      bundles,
      slabs,
      salesQuotes: quotes,
      movementMemos: memos,
      usageEvents,
    });
  } catch (err) {
    next(err);
  }
});

router.delete("/super-admin/organizations/:orgId", async (req, res, next) => {
  try {
    const orgId = Number(req.params.orgId);
    const confirmSlug = typeof req.body?.confirmSlug === "string" ? req.body.confirmSlug.trim() : "";
    if (!Number.isInteger(orgId) || orgId <= 0) {
      res.status(400).json({ error: "Invalid organization ID." });
      return;
    }

    const [org] = await db
      .select()
      .from(organizationsTable)
      .where(eq(organizationsTable.id, orgId))
      .limit(1);
    if (!org) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }
    if (org.slug === "tcf") {
      res.status(400).json({ error: "The primary anchor organization cannot be deleted." });
      return;
    }
    if (confirmSlug !== org.slug) {
      res.status(400).json({ error: `Confirmation slug must match "${org.slug}".` });
      return;
    }

    await db.transaction(async (tx) => {
      await tx.delete(movementMemosTable).where(eq(movementMemosTable.organizationId, orgId));
      await tx.delete(paymentTransactionsTable).where(eq(paymentTransactionsTable.organizationId, orgId));
      await tx.delete(salesInvoiceItemsTable).where(eq(salesInvoiceItemsTable.organizationId, orgId));
      await tx.delete(salesInvoicesTable).where(eq(salesInvoicesTable.organizationId, orgId));
      await tx.delete(salesQuotesTable).where(eq(salesQuotesTable.organizationId, orgId));
      await tx.delete(slabCostLedgerTable).where(eq(slabCostLedgerTable.organizationId, orgId));
      await tx.delete(supplierPackingListItemsTable).where(eq(supplierPackingListItemsTable.organizationId, orgId));
      await tx.delete(supplierPackingListsTable).where(eq(supplierPackingListsTable.organizationId, orgId));
      await tx.delete(bundlePhotosTable).where(eq(bundlePhotosTable.organizationId, orgId));
      await tx.delete(slabsTable).where(eq(slabsTable.organizationId, orgId));
      await tx.delete(bundlesTable).where(eq(bundlesTable.organizationId, orgId));
      await tx.delete(supplierInvoiceItemsTable).where(eq(supplierInvoiceItemsTable.organizationId, orgId));
      await tx.delete(materialOrdersTable).where(eq(materialOrdersTable.organizationId, orgId));
      await tx.delete(physicalContainersTable).where(eq(physicalContainersTable.organizationId, orgId));
      await tx.delete(containersTable).where(eq(containersTable.organizationId, orgId));
      await tx.delete(supplierInvoicesTable).where(eq(supplierInvoicesTable.organizationId, orgId));
      await tx.delete(ordersTable).where(eq(ordersTable.organizationId, orgId));
      await tx.delete(procurementPlanLinesTable).where(eq(procurementPlanLinesTable.organizationId, orgId));
      await tx.delete(procurementPlansTable).where(eq(procurementPlansTable.organizationId, orgId));
      await tx.delete(materialOrderCodesTable).where(eq(materialOrderCodesTable.organizationId, orgId));
      await tx.delete(materialCodesTable).where(eq(materialCodesTable.organizationId, orgId));
      await tx.delete(stoneSpeciesTable).where(eq(stoneSpeciesTable.organizationId, orgId));
      await tx.delete(stoneFinishesTable).where(eq(stoneFinishesTable.organizationId, orgId));
      await tx.delete(stoneClassesTable).where(eq(stoneClassesTable.organizationId, orgId));
      await tx.delete(stoneSuppliersTable).where(eq(stoneSuppliersTable.organizationId, orgId));
      await tx.delete(birthstonesTable).where(eq(birthstonesTable.organizationId, orgId));
      await tx.delete(suppliersTable).where(eq(suppliersTable.organizationId, orgId));
      await tx.delete(clientsTable).where(eq(clientsTable.organizationId, orgId));
      await tx.delete(emailProviderConfigsTable).where(eq(emailProviderConfigsTable.organizationId, orgId));
      await tx.delete(organizationInvitationsTable).where(eq(organizationInvitationsTable.organizationId, orgId));
      await tx.delete(warehouseDensTable).where(eq(warehouseDensTable.organizationId, orgId));
      await tx.delete(organizationFacilitiesTable).where(eq(organizationFacilitiesTable.organizationId, orgId));
      await tx.delete(organizationUsageEventsTable).where(eq(organizationUsageEventsTable.organizationId, orgId));
      await tx.delete(userActivityEventsTable).where(eq(userActivityEventsTable.organizationId, orgId));
      await tx.delete(organizationMembershipsTable).where(eq(organizationMembershipsTable.organizationId, orgId));
      await tx.delete(systemUsersTable).where(eq(systemUsersTable.organizationId, orgId));
      await tx.delete(organizationsTable).where(and(eq(organizationsTable.id, orgId)));
    });

    res.json({ deleted: true, id: org.id, slug: org.slug });
  } catch (err) {
    next(err);
  }
});

router.get("/super-admin/seo-audits", async (_req, res, next) => {
  try {
    const audits = await db
      .select()
      .from(superAdminSeoAuditsTable)
      .orderBy(desc(superAdminSeoAuditsTable.auditedAt))
      .limit(40);

    const avgSeo =
      audits.length > 0
        ? Math.round(audits.reduce((s, a) => s + a.seoScore, 0) / audits.length)
        : null;
    const avgAeo =
      audits.length > 0
        ? Math.round(audits.reduce((s, a) => s + a.aeoScore, 0) / audits.length)
        : null;
    const avgGeo =
      audits.length > 0
        ? Math.round(audits.reduce((s, a) => s + a.geoScore, 0) / audits.length)
        : null;

    res.json({
      summary: {
        totalAudits: audits.length,
        averageSeoScore: avgSeo,
        averageAeoScore: avgAeo,
        averageGeoScore: avgGeo,
      },
      audits: audits.map((a) => ({
        id: a.id,
        organizationId: a.organizationId,
        targetUrl: a.targetUrl,
        seoScore: a.seoScore,
        aeoScore: a.aeoScore,
        geoScore: a.geoScore,
        checks: a.checksJson,
        recommendations: a.recommendationsJson,
        claudeSummary: a.claudeSummary,
        auditedAt: a.auditedAt.toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

function parsePositiveOrgId(raw: unknown): number | null {
  const num = Number(raw);
  return raw != null && Number.isInteger(num) && num > 0 ? num : null;
}

function validateHttpUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      return "targetUrl must use http:// or https://.";
    }
    return null;
  } catch {
    return "Enter a valid targetUrl.";
  }
}

function getRequestOrigin(req: { headers: Record<string, unknown>; protocol?: string }): string {
  const proto = req.headers["x-forwarded-proto"] || req.protocol || "http";
  const host = req.headers["x-forwarded-host"] || req.headers.host || "127.0.0.1:8080";
  const p = Array.isArray(proto) ? proto[0] : proto;
  const h = Array.isArray(host) ? host[0] : host;
  return `${String(p)}://${String(h)}`;
}

router.post("/super-admin/seo-audits/run", async (req, res, next) => {
  try {
    const organizationId = parsePositiveOrgId(req.body?.organizationId);
    const useClaude = req.body?.useClaude !== false;
    const origin = getRequestOrigin(req);

    let targetUrl = typeof req.body?.targetUrl === "string" ? req.body.targetUrl.trim() : "";
    let orgName: string | null = null;

    if (organizationId != null) {
      const [org] = await db
        .select()
        .from(organizationsTable)
        .where(eq(organizationsTable.id, organizationId))
        .limit(1);
      if (!org) {
        res.status(404).json({ error: "Organization not found." });
        return;
      }
      orgName = org.name;
      targetUrl = targetUrl || org.websiteUrl || `${origin}/showroom/${org.slug}`;
    }

    targetUrl = targetUrl || `${origin}/`;
    const urlError = validateHttpUrl(targetUrl);
    if (urlError) {
      res.status(400).json({ error: urlError });
      return;
    }

    const analysis = await runSeoAeoGeoAudit({ targetUrl, orgName, useClaude });

    const [saved] = await db
      .insert(superAdminSeoAuditsTable)
      .values({
        organizationId,
        targetUrl,
        seoScore: analysis.seoScore,
        aeoScore: analysis.aeoScore,
        geoScore: analysis.geoScore,
        checksJson: analysis.checks,
        recommendationsJson: analysis.recommendations,
        claudeSummary: analysis.claudeSummary,
      })
      .returning();

    res.status(201).json({
      id: saved!.id,
      organizationId: saved!.organizationId,
      targetUrl: saved!.targetUrl,
      seoScore: saved!.seoScore,
      aeoScore: saved!.aeoScore,
      geoScore: saved!.geoScore,
      checks: saved!.checksJson,
      recommendations: saved!.recommendationsJson,
      claudeSummary: saved!.claudeSummary,
      auditedAt: saved!.auditedAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
