import { Router, type IRouter, type Request } from "express";
import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import {
  db,
  slabsTable,
  containersTable,
  materialOrdersTable,
  physicalContainersTable,
  birthstonesTable,
  suppliersTable,
  supplierInvoicesTable,
  salesGoalsTable,
  salesQuotesTable,
  salesInvoicesTable,
  paymentTransactionsTable,
  clientsTable,
  movementMemosTable,
  systemUsersTable,
  savedReportsTable,
  SAVED_REPORT_TYPES,
  type SavedReportType,
} from "@workspace/db";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { getOrCreateOrganizationFacilities } from "../lib/facilities";
import { listMaterialCatalog } from "../lib/material-catalog";
import {
  buildBusinessReport,
  buildReportingCsv,
  resolveReportWindow,
  type ReportExportSection,
  type ReportingFilters,
} from "../lib/reporting";

const router: IRouter = Router();

const VALID_EXPORT_SECTIONS = new Set<ReportExportSection>([
  "executive",
  "sales-reps",
  "clients",
  "inventory",
  "aging",
  "suppliers",
  "operations",
]);

function parseFilters(req: Request): ReportingFilters {
  const range = typeof req.query.range === "string" ? req.query.range : "90d";
  const from = typeof req.query.from === "string" ? req.query.from : undefined;
  const to = typeof req.query.to === "string" ? req.query.to : undefined;
  const rawWh = typeof req.query.facilityWhId === "string" ? req.query.facilityWhId.trim() : "";
  const parsedWh = rawWh !== "" && rawWh !== "all" ? Number(rawWh) : null;
  const facilityWhId = parsedWh !== null && Number.isInteger(parsedWh) ? parsedWh : null;
  const rawSup = typeof req.query.supplierCode === "string" ? req.query.supplierCode.trim() : "";
  const supplierCode = rawSup !== "" && rawSup !== "all" ? rawSup : null;
  return { range, from, to, facilityWhId, supplierCode };
}

async function loadTenantReport(req: Request) {
  const orgId = getTenantOrgId(req);
  const orgName = req.tenant?.organizationName ?? "Organization";
  const filters = parseFilters(req);
  const reportWindow = resolveReportWindow(filters);
  const memoMinDate = reportWindow.previousFrom ?? reportWindow.from;
  const memoWhereClauses = [
    eq(movementMemosTable.organizationId, orgId),
    lte(movementMemosTable.createdAt, reportWindow.to),
  ];
  if (memoMinDate) {
    memoWhereClauses.push(gte(movementMemosTable.createdAt, memoMinDate));
  }

  const [
    facilities,
    slabs,
    containers,
    materialOrders,
    physicalContainers,
    materialCatalog,
    birthstones,
    suppliers,
    supplierInvoices,
    quotes,
    invoices,
    payments,
    clients,
    memos,
    users,
    salesGoals,
  ] = await Promise.all([
    getOrCreateOrganizationFacilities(orgId, orgName),
    db
      .select({
        id: slabsTable.id,
        containerId: slabsTable.containerId,
        birthstoneId: slabsTable.birthstoneId,
        qbrSlabId: slabsTable.qbrSlabId,
        slabSqft: slabsTable.slabSqft,
        sqFt: slabsTable.sqFt,
        salesQuotePrice: slabsTable.salesQuotePrice,
        whId: slabsTable.whId,
        denCode: slabsTable.denCode,
        movementStage: slabsTable.movementStage,
        activeQuoteId: slabsTable.activeQuoteId,
        status: slabsTable.status,
        createdAt: slabsTable.createdAt,
      })
      .from(slabsTable)
      .where(and(eq(slabsTable.organizationId, orgId), eq(slabsTable.status, 1))),
    db
      .select({
        id: containersTable.id,
        containerNumber: containersTable.containerNumber,
        birthstoneId: containersTable.birthstoneId,
        supplierInvoiceId: containersTable.supplierInvoiceId,
        whId: containersTable.whId,
        movementStage: containersTable.movementStage,
        status: containersTable.status,
        createdAt: containersTable.createdAt,
      })
      .from(containersTable)
      .where(and(eq(containersTable.organizationId, orgId), eq(containersTable.status, 1))),
    db
      .select({
        legacyContainerRowId: materialOrdersTable.legacyContainerRowId,
        physicalContainerRowId: materialOrdersTable.physicalContainerRowId,
      })
      .from(materialOrdersTable)
      .where(and(eq(materialOrdersTable.organizationId, orgId), eq(materialOrdersTable.status, 1))),
    db
      .select({
        id: physicalContainersTable.id,
        containerId: physicalContainersTable.containerId,
        movementStage: physicalContainersTable.movementStage,
      })
      .from(physicalContainersTable)
      .where(and(eq(physicalContainersTable.organizationId, orgId), eq(physicalContainersTable.status, 1))),
    listMaterialCatalog(orgId),
    db
      .select({
        id: birthstonesTable.id,
        supplierId: birthstonesTable.supplierId,
        supplierName: birthstonesTable.supplierName,
        stoneClassName: birthstonesTable.stoneClassName,
        stoneSpeciesName: birthstonesTable.stoneSpeciesName,
        stoneFinishName: birthstonesTable.stoneFinishName,
        birthstoneCode: birthstonesTable.birthstoneCode,
        defaultPricePerSqFt: birthstonesTable.defaultPricePerSqFt,
      })
      .from(birthstonesTable)
      .where(eq(birthstonesTable.organizationId, orgId)),
    db
      .select({
        id: suppliersTable.id,
        supplierCode: suppliersTable.supplierCode,
        name: suppliersTable.name,
        country: suppliersTable.country,
      })
      .from(suppliersTable)
      .where(eq(suppliersTable.organizationId, orgId)),
    db
      .select({
        id: supplierInvoicesTable.id,
        supplierCode: supplierInvoicesTable.supplierCode,
        supplierName: supplierInvoicesTable.supplierName,
        containerNumber: supplierInvoicesTable.containerNumber,
        totalAmount: supplierInvoicesTable.totalAmount,
        currency: supplierInvoicesTable.currency,
        movementStage: supplierInvoicesTable.movementStage,
        createdAt: supplierInvoicesTable.createdAt,
      })
      .from(supplierInvoicesTable)
      .where(eq(supplierInvoicesTable.organizationId, orgId)),
    db
      .select({
        id: salesQuotesTable.id,
        quoteCode: salesQuotesTable.quoteCode,
        invoiceCode: salesQuotesTable.invoiceCode,
        clientId: salesQuotesTable.clientId,
        clientName: salesQuotesTable.clientName,
        employeeInitials: salesQuotesTable.employeeInitials,
        salesRepUserId: salesQuotesTable.salesRepUserId,
        stage: salesQuotesTable.stage,
        subtotal: salesQuotesTable.subtotal,
        discountTotal: salesQuotesTable.discountTotal,
        totalAmount: salesQuotesTable.totalAmount,
        status: salesQuotesTable.status,
        quotedAt: salesQuotesTable.quotedAt,
        invoicedAt: salesQuotesTable.invoicedAt,
        cancelledAt: salesQuotesTable.cancelledAt,
        paidAt: salesQuotesTable.paidAt,
        createdAt: salesQuotesTable.createdAt,
      })
      .from(salesQuotesTable)
      .where(and(eq(salesQuotesTable.organizationId, orgId), eq(salesQuotesTable.status, 1))),
    db
      .select({
        id: salesInvoicesTable.id,
        sourceQuoteId: salesInvoicesTable.sourceQuoteId,
        clientId: salesInvoicesTable.clientId,
        clientName: salesInvoicesTable.clientName,
        employeeInitials: salesInvoicesTable.employeeInitials,
        salesRepUserId: salesInvoicesTable.salesRepUserId,
        status: salesInvoicesTable.status,
        subtotal: salesInvoicesTable.subtotal,
        discountTotal: salesInvoicesTable.discountTotal,
        totalAmount: salesInvoicesTable.totalAmount,
        issuedAt: salesInvoicesTable.issuedAt,
        paidAt: salesInvoicesTable.paidAt,
        createdAt: salesInvoicesTable.createdAt,
      })
      .from(salesInvoicesTable)
      .where(eq(salesInvoicesTable.organizationId, orgId)),
    db
      .select({
        id: paymentTransactionsTable.id,
        salesInvoiceId: paymentTransactionsTable.salesInvoiceId,
        salesQuoteId: paymentTransactionsTable.salesQuoteId,
        status: paymentTransactionsTable.status,
        amount: paymentTransactionsTable.amount,
        paidAt: paymentTransactionsTable.paidAt,
        createdAt: paymentTransactionsTable.createdAt,
      })
      .from(paymentTransactionsTable)
      .where(and(
        eq(paymentTransactionsTable.organizationId, orgId),
        eq(paymentTransactionsTable.status, "paid"),
      )),
    db
      .select({
        id: clientsTable.id,
        nameKey: clientsTable.nameKey,
        name: clientsTable.name,
        tags: clientsTable.tags,
      })
      .from(clientsTable)
      .where(and(eq(clientsTable.organizationId, orgId), eq(clientsTable.status, 1))),
    db
      .select({
        id: movementMemosTable.id,
        entityType: movementMemosTable.entityType,
        entityRef: movementMemosTable.entityRef,
        fromStage: movementMemosTable.fromStage,
        toStage: movementMemosTable.toStage,
        eventLabel: movementMemosTable.eventLabel,
        performedBy: movementMemosTable.performedBy,
        isRollback: movementMemosTable.isRollback,
        qaConfirmed: movementMemosTable.qaConfirmed,
        createdAt: movementMemosTable.createdAt,
      })
      .from(movementMemosTable)
      .where(and(...memoWhereClauses)),
    db
      .select({
        userCode: systemUsersTable.userCode,
        fullName: systemUsersTable.fullName,
        initials: systemUsersTable.initials,
        role: systemUsersTable.role,
        team: systemUsersTable.team,
        isActive: systemUsersTable.isActive,
      })
      .from(systemUsersTable)
      .where(eq(systemUsersTable.organizationId, orgId)),
    db
      .select({
        salesRepUserId: salesGoalsTable.salesRepUserId,
        amount: salesGoalsTable.amount,
        kpiTargets: salesGoalsTable.kpiTargets,
      })
      .from(salesGoalsTable)
      .where(
        and(
          eq(salesGoalsTable.organizationId, orgId),
          eq(salesGoalsTable.month, `${new Date().toISOString().slice(0, 7)}-01`),
        ),
      ),
  ]);

  const catalogByCode = new Map(materialCatalog.map((entry) => [entry.materialOrderCode, entry]));
  const physicalById = new Map(physicalContainers.map((row) => [row.id, row]));
  const materialOrderByLegacyId = new Map(
    materialOrders.flatMap((row) =>
      row.legacyContainerRowId == null ? [] : [[row.legacyContainerRowId, row] as const]),
  );
  const canonicalBirthstones = birthstones.map((bs) => {
    const entry = catalogByCode.get(bs.birthstoneCode);
    if (!entry) return bs;
    return {
      ...bs,
      supplierId: entry.stoneSupplierId,
      supplierName: entry.supplierName,
      stoneClassName: entry.stoneClassName,
      stoneSpeciesName: entry.stoneSpeciesName,
      stoneFinishName: entry.stoneFinishName,
      defaultPricePerSqFt: entry.defaultPricePerSqFt ?? bs.defaultPricePerSqFt,
    };
  });
  const canonicalContainers = containers.map((c) => {
    const order = materialOrderByLegacyId.get(c.id);
    const physical = order?.physicalContainerRowId != null ? physicalById.get(order.physicalContainerRowId) : undefined;
    if (!physical) return c;
    return {
      ...c,
      containerNumber: physical.containerId,
      movementStage: physical.movementStage,
    };
  });

  return buildBusinessReport(
    {
      organizationName: orgName,
      facilities: facilities.map((f) => ({
        whId: f.whId,
        code: f.code,
        name: f.name,
        isShowroom: f.isShowroom,
      })),
      slabs: slabs.map((slab) => ({
        ...slab,
        sqFt: slab.slabSqft ?? slab.sqFt,
      })),
      containers: canonicalContainers,
      birthstones: canonicalBirthstones,
      suppliers,
      supplierInvoices,
      quotes,
      invoices,
      payments,
      clients: clients.map((c) => ({
        id: c.id,
        nameKey: c.nameKey,
        name: c.name,
        tags: Array.isArray(c.tags) ? c.tags : [],
      })),
      memos,
      users,
      salesGoals: salesGoals.map((g) => ({
        salesRepUserId: g.salesRepUserId,
        amount: g.amount,
        kpiTargets: Array.isArray(g.kpiTargets) ? g.kpiTargets : [],
      })),
    },
    filters,
  );
}

router.get("/reporting/overview", async (req, res, next) => {
  try {
    const report = await loadTenantReport(req);
    res.json(report);
  } catch (err) {
    next(err);
  }
});

router.get("/reporting/export", async (req, res, next) => {
  try {
    const rawSection = (
      typeof req.query.section === "string" ? req.query.section : "executive"
    ) as ReportExportSection;
    if (!VALID_EXPORT_SECTIONS.has(rawSection)) {
      res.status(400).json({
        error: `Invalid export section. Allowed: ${Array.from(VALID_EXPORT_SECTIONS).join(", ")}`,
      });
      return;
    }
    const report = await loadTenantReport(req);
    const { filename, csv } = buildReportingCsv(report, rawSection);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

const VALID_REPORT_TYPES = new Set<string>(SAVED_REPORT_TYPES);

const REPORT_VIEW_SQL: Record<string, string> = {
  inventory_summary: "reports.inventory_summary_v",
  sales_pipeline: "reports.sales_pipeline_v",
  finalized_sales: "reports.finalized_sales_v",
  supplier_performance: "reports.supplier_performance_v",
  movement_audit: "reports.movement_audit_v",
};

function parsePositiveId(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function parseSavedReportPayload(body: Record<string, unknown>) {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length < 2 || name.length > 120) {
    return { error: "Report name must be between 2 and 120 characters." };
  }
  const reportType = typeof body.reportType === "string" ? body.reportType.trim() : "";
  if (!VALID_REPORT_TYPES.has(reportType)) {
    return { error: `Invalid reportType. Allowed: ${SAVED_REPORT_TYPES.join(", ")}` };
  }
  const description = typeof body.description === "string" ? body.description.trim().slice(0, 500) || null : null;
  const filtersJson =
    body.filtersJson && typeof body.filtersJson === "object" && !Array.isArray(body.filtersJson)
      ? (body.filtersJson as Record<string, unknown>)
      : {};
  const isShared = body.isShared === undefined ? true : Boolean(body.isShared);
  return {
    data: {
      name,
      reportType: reportType as SavedReportType,
      description,
      filtersJson,
      isShared,
    },
  };
}

router.get("/reporting/views/:viewName", async (req, res, next) => {
  try {
    const viewName = String(req.params.viewName ?? "").trim();
    const qualifiedView = REPORT_VIEW_SQL[viewName];
    if (!qualifiedView) {
      res.status(400).json({
        error: `Invalid report view. Allowed: ${Object.keys(REPORT_VIEW_SQL).join(", ")}`,
      });
      return;
    }
    const orgId = getTenantOrgId(req);
    const limitParam = parsePositiveId(req.query.limit);
    const limit = Math.min(limitParam ?? 500, 1000);
    const result = await db.execute(
      sql`SELECT * FROM ${sql.raw(qualifiedView)} WHERE organization_id = ${orgId} LIMIT ${limit}`,
    );
    res.json({ view: viewName, rows: result.rows });
  } catch (err) {
    next(err);
  }
});

router.get("/reporting/saved", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const rows = await db
      .select()
      .from(savedReportsTable)
      .where(eq(savedReportsTable.organizationId, orgId))
      .orderBy(desc(savedReportsTable.updatedAt), desc(savedReportsTable.id));
    res.json({ reports: rows });
  } catch (err) {
    next(err);
  }
});

router.post("/reporting/saved", async (req, res, next) => {
  try {
    const parsed = parseSavedReportPayload((req.body ?? {}) as Record<string, unknown>);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const orgId = getTenantOrgId(req);
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ error: "Authentication required." });
      return;
    }
    const [created] = await db
      .insert(savedReportsTable)
      .values({
        organizationId: orgId,
        createdByUserId: userId,
        ...parsed.data,
      })
      .returning();
    res.status(201).json({ report: created });
  } catch (err) {
    next(err);
  }
});

router.patch("/reporting/saved/:id", async (req, res, next) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: "Invalid saved report ID." });
      return;
    }
    const parsed = parseSavedReportPayload((req.body ?? {}) as Record<string, unknown>);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const orgId = getTenantOrgId(req);
    const [updated] = await db
      .update(savedReportsTable)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(and(eq(savedReportsTable.id, id), eq(savedReportsTable.organizationId, orgId)))
      .returning();
    if (!updated) {
      res.status(404).json({ error: "Saved report not found." });
      return;
    }
    res.json({ report: updated });
  } catch (err) {
    next(err);
  }
});

router.delete("/reporting/saved/:id", async (req, res, next) => {
  try {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: "Invalid saved report ID." });
      return;
    }
    const orgId = getTenantOrgId(req);
    const [deleted] = await db
      .delete(savedReportsTable)
      .where(and(eq(savedReportsTable.id, id), eq(savedReportsTable.organizationId, orgId)))
      .returning();
    if (!deleted) {
      res.status(404).json({ error: "Saved report not found." });
      return;
    }
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

export default router;
