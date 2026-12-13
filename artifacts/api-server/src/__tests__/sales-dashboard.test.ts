import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canSetSalesGoals,
  computeSalesDashboardMetrics,
  isSalesRepUser,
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
    });
  });

  it("resolves individual sales pages and restricts goal setting to Sales Leaders and Directors", () => {
    const director = { team: "SALES", role: "DIR" };
    const leader = { team: "SALES", role: "Sales Leader" };

    assert.deepEqual(
      [salesRepSlug("Stacy Bradford"), isSalesRepUser(director), canSetSalesGoals(leader), canSetSalesGoals({ team: "WH", role: "LEAD" })],
      ["stacy-bradford", true, true, false],
    );
  });
});
