import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canSetSalesGoals,
  computeSalesDashboardMetrics,
  isSalesRepUser,
  resolveSalesDashboardWindow,
  salesRepSlug,
} from "../lib/sales-dashboard.js";

describe("Sales Rep Dashboard — ownership, goals and monthly KPIs", () => {
  it("counts open quotes, monthly quoted/invoiced revenue, paid revenue, and decided wins", () => {
    const metrics = computeSalesDashboardMetrics(
      [
        { stage: 1, status: 1, totalAmount: 100, quotedAt: "2026-12-02T00:00:00Z", invoicedAt: null, cancelledAt: null, paidAt: null, createdAt: "2026-12-02T00:00:00Z" },
        { stage: 3, status: 1, totalAmount: 80, invoiceCode: "INV-2", quotedAt: "2026-11-30T00:00:00Z", invoicedAt: null, cancelledAt: null, paidAt: null, createdAt: "2026-12-03T00:00:00Z" },
        { stage: 4, status: -1, totalAmount: 150, invoiceCode: "INV-1", quotedAt: "2026-11-30T00:00:00Z", invoicedAt: "2026-12-04T00:00:00Z", cancelledAt: null, paidAt: "2026-12-05T00:00:00Z", createdAt: "2026-11-30T00:00:00Z" },
        { stage: 0, status: 1, totalAmount: 50, quotedAt: "2026-11-30T00:00:00Z", invoicedAt: null, cancelledAt: "2026-12-06T00:00:00Z", paidAt: null, createdAt: "2026-11-30T00:00:00Z" },
        { stage: -1, status: 1, totalAmount: 20, quotedAt: null, invoicedAt: null, cancelledAt: null, paidAt: null, createdAt: "2026-12-03T00:00:00Z" },
      ],
      "2026-12",
      null,
      new Date("2026-12-08T00:00:00Z"),
    );

    assert.deepEqual(metrics, {
      openQuoteCount: 3,
      openQuoteValue: 200,
      quotedRevenue: 100,
      invoicedRevenue: 230,
      closedRevenue: 150,
      wonCount: 1,
      lostCount: 1,
      winPercentage: 50,
      quotesCount: 1,
      invoicesCount: 2,
      averageDealSize: 150,
      avgOpenQuoteSize: 66.67,
      avgOpenQuoteAgeDays: 5.5,
      avgOpenInvoiceAgeDays: 5,
      pipelineCoverage: null,
      remainingRevenueGoal: null,
    });
  });

  it("computes pipeline coverage ratio against remaining revenue quota (including quoted revenue fallback)", () => {
    const fixedNow = new Date("2026-12-13T00:00:00Z");
    const closedMetrics = computeSalesDashboardMetrics(
      [
        { stage: 1, status: 1, totalAmount: 90000, quotedAt: "2026-12-05T00:00:00Z", invoicedAt: null, cancelledAt: null, paidAt: null, createdAt: "2026-12-05T00:00:00Z" },
        { stage: 4, status: -1, totalAmount: 20000, invoiceCode: "INV-9", quotedAt: "2026-12-01T00:00:00Z", invoicedAt: "2026-12-02T00:00:00Z", cancelledAt: null, paidAt: "2026-12-03T00:00:00Z", createdAt: "2026-12-01T00:00:00Z" },
      ],
      "2026-12",
      50000,
      fixedNow,
    );
    assert.equal(closedMetrics.remainingRevenueGoal, 30000);
    assert.equal(closedMetrics.pipelineCoverage, 3);
    assert.equal(closedMetrics.avgOpenQuoteAgeDays, 8);

    const quotedGoalMetrics = computeSalesDashboardMetrics(
      [
        { stage: 1, status: 1, totalAmount: 3600, quotedAt: "2026-12-10T00:00:00Z", invoicedAt: null, cancelledAt: null, paidAt: null, createdAt: "2026-12-10T00:00:00Z" },
      ],
      "2026-12",
      { kpi: "quoted_revenue", target: 75000 },
      fixedNow,
    );
    assert.equal(quotedGoalMetrics.remainingRevenueGoal, 71400);
    assert.equal(quotedGoalMetrics.pipelineCoverage, 0.05);
  });

  it("resolves individual sales pages and restricts goal setting to Sales Leaders and Directors", () => {
    const director = { team: "SALES", role: "DIR" };
    const leader = { team: "SALES", role: "Sales Leader" };

    assert.deepEqual(
      [salesRepSlug("Stacy Bradford"), isSalesRepUser(director), canSetSalesGoals(leader), canSetSalesGoals({ team: "WH", role: "LEAD" })],
      ["stacy-bradford", true, true, false],
    );
  });

  it("resolves 30d, 60d, 90d, and custom date windows deterministically", () => {
    const fixedNow = new Date("2026-12-13T12:00:00Z");
    const w30 = resolveSalesDashboardWindow({ range: "30d", now: fixedNow });
    const w60 = resolveSalesDashboardWindow({ range: "60d", now: fixedNow });
    const w90 = resolveSalesDashboardWindow({ range: "90d", now: fixedNow });
    const wCustom = resolveSalesDashboardWindow({ range: "custom", from: "2026-10-01", to: "2026-11-15", now: fixedNow });

    assert.equal(w30.from, "2026-11-14");
    assert.equal(w60.from, "2026-10-15");
    assert.equal(w90.from, "2026-09-15");
    assert.equal(wCustom.label, "2026-10-01 to 2026-11-15");
  });
});
