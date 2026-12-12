import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  movementMemosTable,
  salesInvoiceItemsTable,
  salesInvoicesTable,
  salesQuotesTable,
  slabsTable,
} from "@workspace/db";
import { createInvoiceBundle } from "./helpers/bundle-photo-fixture.js";
import { createTestOrganization } from "./helpers/test-auth.js";
import { runInvoiceRefundWindowSweep } from "../lib/refund-window-transitions.js";

const NOW = new Date("2026-12-11T20:00:00.000Z");

describe("Paid invoice refund-window transitions", () => {
  it("moves only fully paid invoices with an elapsed configured window from Sold to Final", async () => {
    const { org, cleanup: cleanupOrg } = await createTestOrganization("Refund Window Sweep");
    const inventory = await createInvoiceBundle(org.id);
    const slabs = await db
      .select({ id: slabsTable.id, qbrSlabId: slabsTable.qbrSlabId })
      .from(slabsTable)
      .where(eq(slabsTable.bundleId, inventory.bundleId));
    const cases = [
      { invoiceCode: "1RFW12112026TST", paidAt: new Date(NOW.getTime() - 2 * 60 * 60 * 1000), hours: 1, configured: true, status: "paid" },
      { invoiceCode: "2RFW12112026TST", paidAt: new Date(NOW.getTime() - 30 * 60 * 1000), hours: 1, configured: true, status: "paid" },
      { invoiceCode: "3RFW12112026TST", paidAt: new Date(NOW.getTime() - 2 * 60 * 60 * 1000), hours: null, configured: true, status: "paid" },
      { invoiceCode: "4RFW12112026TST", paidAt: new Date(NOW.getTime() - 2 * 60 * 60 * 1000), hours: 1, configured: true, status: "partially_paid" },
    ] as const;
    const created: Array<{ invoiceId: number; quoteId: number; slabId: number }> = [];

    try {
      for (const [index, testCase] of cases.entries()) {
        const [quote] = await db.insert(salesQuotesTable).values({
          organizationId: org.id,
          quoteCode: `RFW${index + 1}12112026`,
          clientName: "Refund Client",
          employeeInitials: "TST",
          salesRepUserId: "TST",
          stage: 4,
          subtotal: 100,
          totalAmount: 100,
          paidAt: testCase.paidAt,
        }).returning();
        const [invoice] = await db.insert(salesInvoicesTable).values({
          organizationId: org.id,
          sourceQuoteId: quote!.id,
          invoiceCode: testCase.invoiceCode,
          quoteCode: quote!.quoteCode,
          clientName: quote!.clientName,
          employeeInitials: "TST",
          salesRepUserId: "TST",
          status: testCase.status,
          subtotal: 100,
          totalAmount: 100,
          paidAt: testCase.paidAt,
          refundWindowHours: testCase.hours,
          refundWindowConfigured: testCase.configured,
        }).returning();
        const slab = slabs[index]!;
        await db.insert(salesInvoiceItemsTable).values({
          organizationId: org.id,
          invoiceId: invoice!.id,
          lineNumber: 1,
          lineType: "inventory",
          slabId: slab.id,
          slabQbrId: slab.qbrSlabId,
          description: "Test slab",
          amount: 100,
        });
        created.push({ invoiceId: invoice!.id, quoteId: quote!.id, slabId: slab.id });
      }
      await db.update(slabsTable).set({
        whId: 3, whLocationId: 0, whSlot: 0, denCode: "3.0.0", movementStage: 19,
      }).where(inArray(slabsTable.id, created.map((row) => row.slabId)));

      const moved = await runInvoiceRefundWindowSweep(NOW, org.id);
      const [finalSlab] = await db.select({ denCode: slabsTable.denCode }).from(slabsTable).where(eq(slabsTable.id, created[0]!.slabId));
      const [finalInvoice] = await db.select({ status: salesInvoicesTable.status }).from(salesInvoicesTable).where(eq(salesInvoicesTable.id, created[0]!.invoiceId));
      const [finalQuote] = await db.select({ stage: salesQuotesTable.stage }).from(salesQuotesTable).where(eq(salesQuotesTable.id, created[0]!.quoteId));
      const remainingSold = await db.select({ id: slabsTable.id }).from(slabsTable).where(and(
        inArray(slabsTable.id, created.slice(1).map((row) => row.slabId)),
        eq(slabsTable.denCode, "3.0.0"),
      ));
      const memos = await db.select({ id: movementMemosTable.id }).from(movementMemosTable).where(and(
        eq(movementMemosTable.organizationId, org.id),
        eq(movementMemosTable.performedBy, "SYSTEM_REFUND_WINDOW"),
      ));
      assert.deepEqual(
        { moved, denCode: finalSlab?.denCode, invoiceStatus: finalInvoice?.status, quoteStage: finalQuote?.stage, remainingSold: remainingSold.length, memoCount: memos.length },
        { moved: 1, denCode: "3.0.1", invoiceStatus: "closed", quoteStage: 5, remainingSold: 3, memoCount: 1 },
      );
    } finally {
      await db.delete(movementMemosTable).where(eq(movementMemosTable.organizationId, org.id));
      await db.delete(salesInvoiceItemsTable).where(eq(salesInvoiceItemsTable.organizationId, org.id));
      await db.delete(salesInvoicesTable).where(eq(salesInvoicesTable.organizationId, org.id));
      await db.delete(salesQuotesTable).where(eq(salesQuotesTable.organizationId, org.id));
      await inventory.cleanup();
      await cleanupOrg();
    }
  });
});
