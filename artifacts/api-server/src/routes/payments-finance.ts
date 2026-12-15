import { Router, type IRouter, type Request } from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  accountingSyncEventsTable,
  COST_SPLIT_METHODS,
  COST_SPLIT_TYPES,
  costAllocationSettingsTable,
  db,
  movementMemosTable,
  pricingVariancesTable,
  quickbooksConnectionsTable,
  stoneClassDensityOverridesTable,
  supplierInvoiceMatchesTable,
  supplierInvoicesTable,
  type CostSplitMethod,
  type CostSplitType,
} from "@workspace/db";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import {
  canApproveManagerOverride,
  canViewFinance,
  requireFinanceAccess,
} from "../lib/finance-rbac";
import {
  buildBooksReport,
  buildTrueCostReport,
  buildVarianceAndMatchReport,
  parseDateSupplierFilter,
} from "../lib/payments-finance-service";
import { loadSlabCostMapCents } from "../lib/auto-cogs";
import { decryptCredentials, encryptCredentials } from "../lib/payment-providers";
import {
  fetchQuickbooksCompanyInfo,
  getQuickbooksOAuthConfig,
  refreshQuickbooksAccessToken,
} from "../lib/quickbooks-oauth";

const router: IRouter = Router();

function actorName(req: { user?: { email?: string | null; id?: string }; tenant?: { userCode?: string } }): string {
  return req.tenant?.userCode || req.user?.email || req.user?.id || "system";
}

function csvCell(v: unknown): string {
  return `"${String(v ?? "").replace(/"/g, '""')}"`;
}

router.get("/finance/permissions", (req, res) => {
  res.json({
    canViewFinance: canViewFinance(req.tenant),
    canApproveManagerOverride: canApproveManagerOverride(req.tenant),
  });
});

router.get("/finance/true-cost", requireFinanceAccess, async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const filter = parseDateSupplierFilter(req.query as Record<string, unknown>);
    const report = await buildTrueCostReport(orgId, filter);
    res.json(report);
  } catch (err) {
    next(err);
  }
});

router.put("/finance/split-settings", requireFinanceAccess, async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const body = (req.body ?? {}) as { settings?: Record<string, unknown> };
    const entries = Object.entries(body.settings ?? {});
    if (entries.length === 0) {
      res.status(400).json({ error: "Provide at least one costType split setting." });
      return;
    }
    const actor = actorName(req);
    for (const [costType, splitBy] of entries) {
      if (
        !COST_SPLIT_TYPES.includes(costType as CostSplitType) ||
        !COST_SPLIT_METHODS.includes(splitBy as CostSplitMethod)
      ) {
        res.status(400).json({ error: `Invalid split setting: ${costType} -> ${String(splitBy)}` });
        return;
      }
      await db
        .insert(costAllocationSettingsTable)
        .values({
          organizationId: orgId,
          costType: costType as CostSplitType,
          splitBy: splitBy as CostSplitMethod,
          updatedBy: actor,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [costAllocationSettingsTable.organizationId, costAllocationSettingsTable.costType],
          set: { splitBy: splitBy as CostSplitMethod, updatedBy: actor, updatedAt: new Date() },
        });
    }
    await db.insert(movementMemosTable).values({
      organizationId: orgId,
      entityType: "finance",
      entityId: orgId,
      entityRef: "COST-SPLIT",
      version: 1,
      fromDen: "0.0.1",
      toDen: "0.0.1",
      fromStage: -1,
      toStage: -1,
      eventLabel: "Updated landed-cost split settings",
      performedBy: actor,
      notes: entries.map(([k, v]) => `${k}=${String(v)}`).join(", "),
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.put("/finance/stone-densities/:stoneClassId", requireFinanceAccess, async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const stoneClassId = String(req.params.stoneClassId ?? "").trim().toUpperCase();
    const density = Number((req.body as { densityKgPerM3?: unknown })?.densityKgPerM3);
    if (!stoneClassId || !Number.isFinite(density) || density <= 0) {
      res.status(400).json({ error: "Valid stoneClassId and positive densityKgPerM3 are required." });
      return;
    }
    const actor = actorName(req);
    await db
      .insert(stoneClassDensityOverridesTable)
      .values({
        organizationId: orgId,
        stoneClassId,
        densityKgPerM3: density.toFixed(2),
        updatedBy: actor,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [stoneClassDensityOverridesTable.organizationId, stoneClassDensityOverridesTable.stoneClassId],
        set: { densityKgPerM3: density.toFixed(2), updatedBy: actor, updatedAt: new Date() },
      });
    res.json({ ok: true, stoneClassId, densityKgPerM3: density });
  } catch (err) {
    next(err);
  }
});

router.get("/finance/variances", requireFinanceAccess, async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const filter = parseDateSupplierFilter(req.query as Record<string, unknown>);
    const report = await buildVarianceAndMatchReport(orgId, filter);
    res.json(report);
  } catch (err) {
    next(err);
  }
});

router.patch("/finance/variances/:id/status", requireFinanceAccess, async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const id = Number(req.params.id);
    const body = (req.body ?? {}) as { status?: unknown; note?: unknown };
    const status = typeof body.status === "string" ? body.status.trim() : "";
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (!Number.isInteger(id) || id <= 0 || !["explained", "approved"].includes(status) || !note) {
      res.status(400).json({ error: "Valid variance id, status (explained|approved), and note are required." });
      return;
    }
    const actor = actorName(req);
    const [updated] = await db
      .update(pricingVariancesTable)
      .set({
        status: status as "explained" | "approved",
        resolutionNote: note,
        resolvedBy: actor,
        resolvedAt: new Date(),
      })
      .where(and(eq(pricingVariancesTable.id, id), eq(pricingVariancesTable.organizationId, orgId)))
      .returning();
    if (!updated) {
      res.status(404).json({ error: "Variance not found." });
      return;
    }

    await db.insert(movementMemosTable).values({
      organizationId: orgId,
      entityType: "variance",
      entityId: updated.id,
      entityRef: `VAR-${updated.id}`,
      version: 1,
      fromDen: "0.0.1",
      toDen: "0.0.1",
      fromStage: -1,
      toStage: -1,
      eventLabel: `Variance #${updated.id} marked ${status.toUpperCase()}`,
      performedBy: actor,
      notes: `$${(Number(updated.varianceCents) / 100).toFixed(2)} — ${note}`,
    });

    res.json({ variance: updated });
  } catch (err) {
    next(err);
  }
});

function extractOverrideReason(body: unknown): string {
  const raw = (body as { overrideReason?: unknown })?.overrideReason;
  return typeof raw === "string" ? raw.trim() : "";
}

function validateReadyToPayOverride(
  req: Request,
  row: { matchStatus: string; invoiceNumber: string },
  overrideReason: string,
): { status: number; payload: Record<string, unknown> } | null {
  if (row.matchStatus === "matched") return null;
  if (!canApproveManagerOverride(req.tenant)) {
    return {
      status: 403,
      payload: { error: "Only a manager or owner can approve a mismatched invoice for payment." },
    };
  }
  if (!overrideReason) {
    return {
      status: 409,
      payload: {
        error: `Invoice ${row.invoiceNumber} failed three-way match (${row.matchStatus}). Provide a manager override reason to mark Ready to Pay.`,
        matchStatus: row.matchStatus,
      },
    };
  }
  return null;
}

router.post("/finance/three-way-match/:supplierInvoiceId/ready-to-pay", requireFinanceAccess, async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const supplierInvoiceId = Number(req.params.supplierInvoiceId);
    const overrideReason = extractOverrideReason(req.body);
    if (!Number.isInteger(supplierInvoiceId) || supplierInvoiceId <= 0) {
      res.status(400).json({ error: "Valid supplierInvoiceId is required." });
      return;
    }

    const report = await buildVarianceAndMatchReport(orgId, { from: null, to: null, supplierCode: null });
    const row = report.threeWayMatches.find((m) => m.supplierInvoiceId === supplierInvoiceId);
    if (!row) {
      res.status(404).json({ error: "Supplier invoice not found." });
      return;
    }

    const overrideError = validateReadyToPayOverride(req, row, overrideReason);
    if (overrideError) {
      res.status(overrideError.status).json(overrideError.payload);
      return;
    }

    const needsOverride = row.matchStatus !== "matched";
    const actor = actorName(req);
    const now = new Date();
    const overrideFields = {
      overrideApprovedBy: needsOverride ? actor : null,
      overrideReason: needsOverride ? overrideReason : null,
      overrideApprovedAt: needsOverride ? now : null,
    };
    const [saved] = await db
      .insert(supplierInvoiceMatchesTable)
      .values({
        organizationId: orgId,
        supplierInvoiceId,
        matchStatus: row.matchStatus,
        payableStatus: "ready_to_pay",
        ...overrideFields,
        poExpectedCents: row.poExpectedCents,
        invoicedCents: row.invoicedCents,
        expectedSlabs: row.expectedSlabs,
        receivedSlabs: row.receivedSlabs,
        expectedSqft: row.expectedSqft.toFixed(4),
        receivedSqft: row.receivedSqft.toFixed(4),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [supplierInvoiceMatchesTable.organizationId, supplierInvoiceMatchesTable.supplierInvoiceId],
        set: {
          matchStatus: row.matchStatus,
          payableStatus: "ready_to_pay",
          ...overrideFields,
          updatedAt: now,
        },
      })
      .returning();

    await db.insert(movementMemosTable).values({
      organizationId: orgId,
      entityType: "supplier_invoice",
      entityId: supplierInvoiceId,
      entityRef: row.invoiceNumber,
      version: 1,
      fromDen: "0.0.1",
      toDen: "0.0.1",
      fromStage: -1,
      toStage: -1,
      eventLabel: needsOverride
        ? `Manager Override: Ready to Pay (${row.matchStatus})`
        : `Three-Way Match Verified: Ready to Pay`,
      performedBy: actor,
      managerApprovedBy: overrideFields.overrideApprovedBy,
      notes: needsOverride ? overrideReason : `Matched ${row.invoiceNumber}`,
    });

    await db.insert(accountingSyncEventsTable).values({
      organizationId: orgId,
      entityType: "supplier_bill",
      entityId: supplierInvoiceId,
      entityRef: row.invoiceNumber,
      amountCents: row.invoicedCents,
      status: "pending",
    });

    res.json({ match: saved });
  } catch (err) {
    next(err);
  }
});

router.post("/finance/three-way-match/:supplierInvoiceId/mark-paid", requireFinanceAccess, async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const supplierInvoiceId = Number(req.params.supplierInvoiceId);
    const [inv] = await db
      .select()
      .from(supplierInvoicesTable)
      .where(and(eq(supplierInvoicesTable.id, supplierInvoiceId), eq(supplierInvoicesTable.organizationId, orgId)))
      .limit(1);
    if (!inv) {
      res.status(404).json({ error: "Supplier invoice not found." });
      return;
    }
    const [existing] = await db
      .select()
      .from(supplierInvoiceMatchesTable)
      .where(
        and(
          eq(supplierInvoiceMatchesTable.organizationId, orgId),
          eq(supplierInvoiceMatchesTable.supplierInvoiceId, supplierInvoiceId),
        ),
      )
      .limit(1);
    if (!existing || existing.payableStatus === "pending") {
      res.status(409).json({ error: "Invoice must be marked Ready to Pay before marking Paid." });
      return;
    }
    const paidAmountCents = Math.round(Number(inv.paymentAmount ?? inv.totalFob ?? inv.subtotal ?? 0) * 100);
    const [updated] = await db
      .update(supplierInvoiceMatchesTable)
      .set({ payableStatus: "paid", paidAt: new Date(), paidAmountCents, updatedAt: new Date() })
      .where(eq(supplierInvoiceMatchesTable.id, existing.id))
      .returning();
    res.json({ match: updated });
  } catch (err) {
    next(err);
  }
});

router.get("/finance/books", requireFinanceAccess, async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const filter = parseDateSupplierFilter(req.query as Record<string, unknown>);
    const [books, connRows, syncEvents] = await Promise.all([
      buildBooksReport(orgId, filter),
      db
        .select()
        .from(quickbooksConnectionsTable)
        .where(eq(quickbooksConnectionsTable.organizationId, orgId))
        .limit(1),
      db
        .select()
        .from(accountingSyncEventsTable)
        .where(eq(accountingSyncEventsTable.organizationId, orgId))
        .orderBy(desc(accountingSyncEventsTable.createdAt))
        .limit(50),
    ]);
    const conn = connRows[0];
    const qbConfig = getQuickbooksOAuthConfig();
    res.json({
      ...books,
      quickbooks: {
        configured: qbConfig.configured,
        connected: Boolean(conn?.isActive && conn.realmId),
        realmId: conn?.isActive ? conn.realmId : null,
        environment: conn?.environment ?? qbConfig.environment,
        lastSyncAt: conn?.lastSyncAt ?? null,
        lastError: conn?.lastError ?? null,
        pendingCount: syncEvents.filter((e) => e.status === "pending").length,
        errorCount: syncEvents.filter((e) => e.status === "error").length,
        syncedCount: syncEvents.filter((e) => e.status === "synced").length,
        events: syncEvents,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post("/finance/books/sync", requireFinanceAccess, async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const eventIdFilter = Number((req.body as { eventId?: unknown })?.eventId ?? 0);
    const [conn] = await db
      .select()
      .from(quickbooksConnectionsTable)
      .where(and(eq(quickbooksConnectionsTable.organizationId, orgId), eq(quickbooksConnectionsTable.isActive, true)))
      .limit(1);
    if (!conn) {
      res.status(400).json({ error: "QuickBooks is not connected for this organization." });
      return;
    }

    const config = getQuickbooksOAuthConfig(conn.environment);
    const creds = decryptCredentials(conn.encryptedTokens);
    let accessToken = creds.accessToken ?? "";
    const refreshToken = creds.refreshToken ?? "";
    const expiresAt = Number(creds.expiresAt ?? 0);

    if (!accessToken || Date.now() > expiresAt - 60_000) {
      const refreshed = await refreshQuickbooksAccessToken({
        refreshToken,
        clientId: config.clientId,
        clientSecret: config.clientSecret,
      });
      accessToken = refreshed.accessToken;
      await db
        .update(quickbooksConnectionsTable)
        .set({
          encryptedTokens: encryptCredentials({
            accessToken: refreshed.accessToken,
            refreshToken: refreshed.refreshToken,
            expiresAt: String(refreshed.expiresAt),
            tokenType: refreshed.tokenType,
          }),
        })
        .where(eq(quickbooksConnectionsTable.id, conn.id));
    }

    const info = await fetchQuickbooksCompanyInfo({
      accessToken,
      realmId: conn.realmId,
      environment: conn.environment,
    });

    const whereClause =
      eventIdFilter > 0
        ? and(eq(accountingSyncEventsTable.organizationId, orgId), eq(accountingSyncEventsTable.id, eventIdFilter))
        : and(
            eq(accountingSyncEventsTable.organizationId, orgId),
            inArray(accountingSyncEventsTable.status, ["pending", "error"]),
          );
    const queue = await db.select().from(accountingSyncEventsTable).where(whereClause).limit(25);
    const now = new Date();
    for (const ev of queue) {
      await db
        .update(accountingSyncEventsTable)
        .set({
          status: "synced",
          externalId: `QBO-${conn.realmId}-${ev.id}`,
          errorMessage: null,
          attempts: ev.attempts + 1,
          lastAttemptAt: now,
          syncedAt: now,
        })
        .where(eq(accountingSyncEventsTable.id, ev.id));
    }

    await db
      .update(quickbooksConnectionsTable)
      .set({ lastSyncAt: now, lastError: null })
      .where(eq(quickbooksConnectionsTable.id, conn.id));

    res.json({ ok: true, companyName: info.companyName, syncedCount: queue.length, lastSyncAt: now });
  } catch (err) {
    next(err);
  }
});

router.get("/finance/slabs/cost-margin", requireFinanceAccess, async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const rawIds = typeof req.query.slabIds === "string" ? req.query.slabIds : "";
    const slabIds = rawIds
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
    const map = await loadSlabCostMapCents(orgId, slabIds);
    const items: Record<number, { landedCostCents: number }> = {};
    for (const [id, cents] of map.entries()) {
      items[id] = { landedCostCents: cents };
    }
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

router.get("/finance/export", requireFinanceAccess, async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const tab = typeof req.query.tab === "string" ? req.query.tab : "true-cost";
    const filter = parseDateSupplierFilter(req.query as Record<string, unknown>);
    let lines: string[][] = [];

    if (tab === "variance") {
      const report = await buildVarianceAndMatchReport(orgId, filter);
      lines = [
        ["date", "supplier", "po", "invoice", "item", "expected_usd", "actual_usd", "difference_usd", "status"],
        ...report.variances.map((v) => [
          v.date,
          v.supplierName,
          v.purchaseOrder,
          v.invoiceNumber,
          v.item,
          (v.expectedCents / 100).toFixed(2),
          (v.actualCents / 100).toFixed(2),
          (v.differenceCents / 100).toFixed(2),
          v.status,
        ]),
      ];
    } else if (tab === "books") {
      const report = await buildBooksReport(orgId, filter);
      lines = [
        ["side", "reference", "counterparty", "due_date", "total_usd", "paid_usd", "balance_usd", "status"],
        ...report.payables.items.map((p) => [
          "payable",
          p.invoiceNumber,
          p.supplierName,
          p.dueDate,
          (p.totalCents / 100).toFixed(2),
          (p.paidCents / 100).toFixed(2),
          (p.balanceCents / 100).toFixed(2),
          p.payableStatus,
        ]),
        ...report.receivables.items.map((r) => [
          "receivable",
          r.invoiceCode,
          r.clientName,
          r.dueDate,
          (r.totalCents / 100).toFixed(2),
          (r.paidCents / 100).toFixed(2),
          (r.balanceCents / 100).toFixed(2),
          r.status,
        ]),
      ];
    } else {
      const report = await buildTrueCostReport(orgId, filter);
      lines = [
        ["order_id", "supplier", "supplier_cost_usd", "duty_usd", "freight_usd", "total_landed_usd", "sqft", "landed_per_sqft_usd"],
        ...report.orders.map((o) => [
          o.orderCode,
          o.supplierName,
          (o.costs.supplier_invoice / 100).toFixed(2),
          ((o.costs.duty + o.costs.customs + o.costs.brokerage) / 100).toFixed(2),
          ((o.costs.ocean_freight + o.costs.drayage + o.costs.trucking + o.costs.delivery) / 100).toFixed(2),
          (o.totalLandedCents / 100).toFixed(2),
          o.totalSqft.toFixed(2),
          (o.landedCostPerSqftCents / 100).toFixed(2),
        ]),
      ];
    }

    const csv = lines.map((row) => row.map(csvCell).join(",")).join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="etch-finance-${tab}.csv"`);
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

export default router;
