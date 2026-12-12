import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildBusinessReport, buildReportingCsv, type ReportingDataset } from "../lib/reporting";

const NOW = new Date("2026-12-11T12:00:00.000Z");

function fixtureDataset(): ReportingDataset {
  return {
    organizationName: "Apex Stone",
    facilities: [
      { whId: 1, code: "WH1", name: "Port Warehouse", isShowroom: false },
      { whId: 2, code: "SHW", name: "Main Showroom", isShowroom: true },
    ],
    birthstones: [
      {
        id: 10,
        supplierId: "SUPA",
        supplierName: "Alpha Quarries",
        stoneClassName: "Quartzite",
        stoneSpeciesName: "Taj Mahal",
        stoneFinishName: "Polished",
        birthstoneCode: "SUPQTZTAJPOL",
        defaultPricePerSqFt: 100,
      },
    ],
    suppliers: [{ id: 1, supplierCode: "SUPA", name: "Alpha Quarries", country: "Brazil" }],
    supplierInvoices: [
      {
        id: 1,
        supplierCode: "SUPA",
        supplierName: "Alpha Quarries",
        containerNumber: "FCIU6384095",
        totalAmount: 10000,
        currency: "USD",
        movementStage: 6,
        createdAt: new Date("2026-11-20T10:00:00.000Z"),
      },
    ],
    containers: [
      {
        id: 1,
        containerNumber: "FCIU6384095-1",
        birthstoneId: 10,
        supplierInvoiceId: 1,
        whId: 1,
        movementStage: 8,
        status: 1,
        createdAt: new Date("2026-11-20T10:00:00.000Z"),
      },
    ],
    slabs: [
      {
        id: 1,
        containerId: 1,
        birthstoneId: 10,
        qbrSlabId: "1-001",
        sqFt: 60,
        salesQuotePrice: null,
        whId: 2,
        denCode: "2.1.0",
        movementStage: 15,
        activeQuoteId: null,
        status: 1,
        createdAt: new Date("2026-08-01T10:00:00.000Z"), // >90d aging
      },
      {
        id: 2,
        containerId: 1,
        birthstoneId: 10,
        qbrSlabId: "1-002",
        sqFt: 50,
        salesQuotePrice: 6000,
        whId: 3,
        denCode: "3.0.1",
        movementStage: 20,
        activeQuoteId: null,
        status: 1,
        createdAt: new Date("2026-11-25T10:00:00.000Z"),
      },
    ],
    quotes: [
      {
        id: 1,
        quoteCode: "Q-1001",
        invoiceCode: "INV-1001",
        clientName: "Modern Spaces",
        employeeInitials: "AB",
        salesRepUserId: "SALES_AB_REP",
        stage: 5,
        subtotal: 6500,
        discountTotal: 500,
        totalAmount: 6000,
        status: 1,
        quotedAt: new Date("2026-12-01T10:00:00.000Z"),
        invoicedAt: new Date("2026-12-02T10:00:00.000Z"),
        cancelledAt: null,
        paidAt: new Date("2026-12-05T10:00:00.000Z"),
        createdAt: new Date("2026-12-01T10:00:00.000Z"),
      },
      {
        id: 2,
        quoteCode: "Q-1002",
        invoiceCode: null,
        clientName: "Modern Spaces",
        employeeInitials: "AB",
        salesRepUserId: "SALES_AB_REP",
        stage: 1,
        subtotal: 4000,
        discountTotal: 0,
        totalAmount: 4000,
        status: 1,
        quotedAt: new Date("2026-12-08T10:00:00.000Z"),
        invoicedAt: null,
        cancelledAt: null,
        paidAt: null,
        createdAt: new Date("2026-12-08T10:00:00.000Z"),
      },
    ],
    invoices: [
      {
        id: 1,
        sourceQuoteId: 1,
        clientId: 1,
        clientName: "Modern Spaces",
        employeeInitials: "AB",
        salesRepUserId: "SALES_AB_REP",
        status: "paid",
        subtotal: 6500,
        discountTotal: 500,
        totalAmount: 6000,
        issuedAt: new Date("2026-12-02T10:00:00.000Z"),
        paidAt: new Date("2026-12-05T10:00:00.000Z"),
        createdAt: new Date("2026-12-02T10:00:00.000Z"),
      },
    ],
    payments: [
      {
        id: 1,
        salesInvoiceId: 1,
        salesQuoteId: 1,
        status: "paid",
        amount: 6000,
        paidAt: new Date("2026-12-05T10:00:00.000Z"),
        createdAt: new Date("2026-12-05T10:00:00.000Z"),
      },
    ],
    clients: [{ id: 1, nameKey: "modern spaces", name: "Modern Spaces", tags: ["architect"] }],
    memos: [
      {
        id: 1,
        entityType: "slab",
        entityRef: "1-001",
        fromStage: 14,
        toStage: 15,
        eventLabel: "Showroom Slotted",
        performedBy: "OPS_JD_MGR",
        isRollback: false,
        qaConfirmed: true,
        createdAt: new Date("2026-12-09T10:00:00.000Z"),
      },
      {
        id: 2,
        entityType: "slab",
        entityRef: "1-001",
        fromStage: 15,
        toStage: 14,
        eventLabel: "Rollback",
        performedBy: "OPS_JD_MGR",
        isRollback: true,
        qaConfirmed: false,
        createdAt: new Date("2026-12-10T10:00:00.000Z"),
      },
    ],
    users: [
      { userCode: "SALES_AB_REP", fullName: "Alex Brown", initials: "AB", role: "Sales Representative" },
      { userCode: "OPS_JD_MGR", fullName: "Jordan Doe", initials: "JD", role: "Warehouse Manager" },
    ],
  };
}

describe("business reporting engine", () => {
  it("computes executive revenue, pipeline, conversion, and inventory valuation", () => {
    const report = buildBusinessReport(fixtureDataset(), { range: "30d" }, NOW);
    assert.equal(report.executive.collectedRevenue, 6000);
    assert.equal(report.executive.openPipelineValue, 4000);
    assert.equal(report.executive.conversionRatePct, 50);
    assert.equal(report.executive.avgDaysToClose, 4);
    assert.equal(report.executive.inventoryRetailValue, 6000); // 60 sqFt * $100
    assert.equal(report.executive.onHandSlabsCount, 1);
    assert.equal(report.executive.soldSlabsCount, 1);
  });

  it("uses invoice and payment snapshots instead of mutable quote totals for revenue", () => {
    const dataset = fixtureDataset();
    dataset.quotes[0]!.totalAmount = 99_999;
    const report = buildBusinessReport(dataset, { range: "30d" }, NOW);
    assert.equal(report.executive.collectedRevenue, 6000);
    assert.equal(report.sales.salesReps[0]?.collectedRevenue, 6000);
    assert.equal(report.sales.topClients[0]?.collectedRevenue, 6000);
  });

  it("uses dynamic organization facility labels and tracks 90+ day aging slabs", () => {
    const report = buildBusinessReport(fixtureDataset(), { range: "90d" }, NOW);
    const showroom = report.inventory.facilityBreakdown.find((f) => f.whId === 2);
    assert.equal(showroom?.code, "SHW");
    assert.equal(showroom?.name, "Main Showroom (SHW)");
    const aging90 = report.inventory.agingBuckets.find((b) => b.key === "90+");
    assert.equal(aging90?.slabCount, 1);
    assert.equal(report.inventory.slowMovingSlabs[0]?.qbrSlabId, "1-001");
  });

  it("aggregates sales rep performance, client segments, supplier scorecard, and ops velocity", () => {
    const report = buildBusinessReport(fixtureDataset(), { range: "30d" }, NOW);
    assert.equal(report.sales.salesReps[0]?.repName, "Alex Brown");
    assert.equal(report.sales.clientSegments[0]?.segment, "architect");
    assert.equal(report.suppliers.scorecard[0]?.containerCount, 1);
    assert.equal(report.suppliers.scorecard[0]?.retailMultiple, 1.2); // (6000 + 6000) / 10000
    assert.equal(report.operations.rollbackRatePct, 50);
    assert.equal(report.operations.qaRatePct, 50);
  });

  it("generates valid CSV exports for each reporting section", () => {
    const report = buildBusinessReport(fixtureDataset(), { range: "30d" }, NOW);
    const execCsv = buildReportingCsv(report, "executive");
    const supCsv = buildReportingCsv(report, "suppliers");
    assert.match(execCsv.filename, /^etch-executive-30d-2026-12-11\.csv$/);
    assert.match(execCsv.csv, /"Collected Revenue \(USD\)","6000"/);
    assert.match(supCsv.csv, /"Alpha Quarries"/);
  });
});
