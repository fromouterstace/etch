import { Router, type IRouter, type Request } from "express";
import { and, eq } from "drizzle-orm";
import {
  db,
  slabsTable,
  containersTable,
  birthstonesTable,
  suppliersTable,
  supplierInvoicesTable,
  salesQuotesTable,
  salesInvoicesTable,
  paymentTransactionsTable,
  clientsTable,
  movementMemosTable,
  systemUsersTable,
} from "@workspace/db";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { getOrCreateOrganizationFacilities } from "../lib/facilities";
import {
  buildBusinessReport,
  buildReportingCsv,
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

  const [
    facilities,
    slabs,
    containers,
    birthstones,
    suppliers,
    supplierInvoices,
    quotes,
    invoices,
    payments,
    clients,
    memos,
    users,
  ] = await Promise.all([
    getOrCreateOrganizationFacilities(orgId, orgName),
    db
      .select()
      .from(slabsTable)
      .where(and(eq(slabsTable.organizationId, orgId), eq(slabsTable.status, 1))),
    db
      .select()
      .from(containersTable)
      .where(and(eq(containersTable.organizationId, orgId), eq(containersTable.status, 1))),
    db.select().from(birthstonesTable).where(eq(birthstonesTable.organizationId, orgId)),
    db.select().from(suppliersTable).where(eq(suppliersTable.organizationId, orgId)),
    db.select().from(supplierInvoicesTable).where(eq(supplierInvoicesTable.organizationId, orgId)),
    db
      .select()
      .from(salesQuotesTable)
      .where(and(eq(salesQuotesTable.organizationId, orgId), eq(salesQuotesTable.status, 1))),
    db
      .select()
      .from(salesInvoicesTable)
      .where(eq(salesInvoicesTable.organizationId, orgId)),
    db
      .select()
      .from(paymentTransactionsTable)
      .where(and(
        eq(paymentTransactionsTable.organizationId, orgId),
        eq(paymentTransactionsTable.status, "paid"),
      )),
    db
      .select()
      .from(clientsTable)
      .where(and(eq(clientsTable.organizationId, orgId), eq(clientsTable.status, 1))),
    db.select().from(movementMemosTable).where(eq(movementMemosTable.organizationId, orgId)),
    db.select().from(systemUsersTable).where(eq(systemUsersTable.organizationId, orgId)),
  ]);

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
      containers,
      birthstones,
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

export default router;
