import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import {
  clientsTable,
  db,
  organizationFacilitiesTable,
  paymentTransactionsTable,
  salesInvoicesTable,
  salesQuotesTable,
} from "@workspace/db";
import app from "../app.js";
import { createTestOrganization, createTestSession } from "./helpers/test-auth.js";

let server: Server;
let baseUrl = "";

before(async () => {
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe("API Contract — Business Reporting Overview & CSV Export", () => {
  it("reports tenant-scoped revenue from paid payment transactions with dynamic facility labels", async () => {
    const { org: orgA, cleanup: cleanupA } = await createTestOrganization("Report Ledger Org A");
    const { org: orgB, cleanup: cleanupB } = await createTestOrganization("Report Ledger Org B");
    const sessionA = await createTestSession({ organizationId: orgA.id, role: "owner" });
    const sessionB = await createTestSession({ organizationId: orgB.id, role: "owner" });
    const now = new Date();

    try {
      await db.insert(organizationFacilitiesTable).values([
        { organizationId: orgA.id, whId: 1, siteKey: "1", code: "DAL", name: "Dallas Hub", isShowroom: false, zoneCount: 4, baysPerZone: 8 },
        { organizationId: orgA.id, whId: 2, siteKey: "2", code: "ATX", name: "Austin Gallery", isShowroom: true, zoneCount: 4, baysPerZone: 8 },
      ]);

      const [clientA] = await db
        .insert(clientsTable)
        .values({
          organizationId: orgA.id,
          nameKey: "cedar builders",
          name: "Cedar Builders",
          tags: ["contractor"],
          status: 1,
        })
        .returning();

      const [quoteA] = await db
        .insert(salesQuotesTable)
        .values({
          organizationId: orgA.id,
          quoteCode: `Q-RPT-${orgA.id}`,
          invoiceCode: `INV-RPT-${orgA.id}`,
          clientId: clientA!.id,
          clientName: "Cedar Builders",
          employeeInitials: "AB",
          salesRepUserId: "SALES_AB_REP",
          stage: 4,
          subtotal: 99_999,
          discountTotal: 0,
          totalAmount: 99_999,
          status: 1,
          quotedAt: now,
          invoicedAt: now,
          paidAt: now,
        })
        .returning();

      const [invoiceA] = await db
        .insert(salesInvoicesTable)
        .values({
          organizationId: orgA.id,
          sourceQuoteId: quoteA!.id,
          clientId: clientA!.id,
          invoiceCode: `INV-RPT-${orgA.id}`,
          quoteCode: `Q-RPT-${orgA.id}`,
          clientName: "Cedar Builders",
          employeeInitials: "AB",
          salesRepUserId: "SALES_AB_REP",
          status: "paid",
          subtotal: 5200,
          discountTotal: 200,
          cashTotal: 5000,
          totalAmount: 5000,
          issuedAt: now,
          paidAt: now,
        })
        .returning();

      await db.insert(paymentTransactionsTable).values({
        organizationId: orgA.id,
        salesQuoteId: quoteA!.id,
        salesInvoiceId: invoiceA!.id,
        provider: "manual",
        paymentMethod: "wire",
        status: "paid",
        amount: 5000,
        paidAt: now,
      });

      const resA = await fetch(`${baseUrl}/api/reporting/overview?range=30d`, { headers: sessionA.headers });
      assert.equal(resA.status, 200);
      const reportA = (await resA.json()) as {
        executive: { collectedRevenue: number; grossSales: number; discountsGranted: number; paidDealsCount: number };
        inventory: { facilityBreakdown: Array<{ whId: number; code: string; name: string }> };
      };
      assert.equal(reportA.executive.collectedRevenue, 5000);
      assert.equal(reportA.executive.grossSales, 5200);
      assert.equal(reportA.executive.discountsGranted, 200);
      assert.equal(reportA.executive.paidDealsCount, 1);
      const showroomA = reportA.inventory.facilityBreakdown.find((f) => f.whId === 2);
      assert.equal(showroomA?.code, "ATX");

      const resB = await fetch(`${baseUrl}/api/reporting/overview?range=30d`, { headers: sessionB.headers });
      assert.equal(resB.status, 200);
      const reportB = (await resB.json()) as { executive: { collectedRevenue: number; paidDealsCount: number } };
      assert.equal(reportB.executive.collectedRevenue, 0);
      assert.equal(reportB.executive.paidDealsCount, 0);
    } finally {
      await db.delete(paymentTransactionsTable).where(eq(paymentTransactionsTable.organizationId, orgA.id));
      await db.delete(salesInvoicesTable).where(eq(salesInvoicesTable.organizationId, orgA.id));
      await db.delete(salesQuotesTable).where(eq(salesQuotesTable.organizationId, orgA.id));
      await db.delete(clientsTable).where(eq(clientsTable.organizationId, orgA.id));
      await sessionA.cleanup();
      await sessionB.cleanup();
      await cleanupA();
      await cleanupB();
    }
  });

  it("exports CSV for valid reporting sections and rejects unknown sections with 400", async () => {
    const { org, cleanup } = await createTestOrganization("Report Export Org");
    const session = await createTestSession({ organizationId: org.id, role: "owner" });

    try {
      const okRes = await fetch(`${baseUrl}/api/reporting/export?section=executive&range=30d`, {
        headers: session.headers,
      });
      assert.equal(okRes.status, 200);
      assert.match(okRes.headers.get("content-type") ?? "", /text\/csv/i);
      const csv = await okRes.text();
      assert.match(csv, /Collected Revenue \(USD\)/);

      const badRes = await fetch(`${baseUrl}/api/reporting/export?section=nonexistent`, {
        headers: session.headers,
      });
      assert.equal(badRes.status, 400);
    } finally {
      await session.cleanup();
      await cleanup();
    }
  });
});
