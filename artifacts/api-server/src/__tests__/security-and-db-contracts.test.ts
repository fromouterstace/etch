import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq, sql } from "drizzle-orm";
import {
  containersTable,
  db,
  organizationsTable,
  quoteLineItemsTable,
  salesQuotesTable,
  slabsTable,
  withTenantTransaction,
} from "@workspace/db";
import app from "../app.js";
import { createSession, deleteSession, getSession } from "../lib/auth.js";
import {
  createTestOrganization,
  createTestSession,
} from "./helpers/test-auth.js";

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

describe("Database Contracts — RLS Context & Cascade Integrity", () => {
  it("sets app.current_organization_id inside withTenantTransaction for PostgreSQL RLS enforcement", async () => {
    const { org, cleanup } = await createTestOrganization("RLS Context Stone");
    try {
      const setting = await withTenantTransaction(org.id, async (tx) => {
        const res = await tx.execute(sql`SELECT current_setting('app.current_organization_id', true) AS org_id`);
        return (res.rows[0] as { org_id: string } | undefined)?.org_id;
      });
      assert.equal(setting, String(org.id));
    } finally {
      await cleanup();
    }
  });

  it("cascades quote_line_items deletion when parent sales_quotes row is deleted (zero orphans)", async () => {
    const { org, cleanup } = await createTestOrganization("Cascade Stone");
    try {
      const [quote] = await db
        .insert(salesQuotesTable)
        .values({
          organizationId: org.id,
          quoteCode: `CAS_${org.id}_1`,
          clientName: "Cascade Buyer",
          employeeInitials: "CB",
          salesRepUserId: "SALES_CB_REP",
          stage: 1,
          subtotal: 1200,
          discountTotal: 0,
          totalAmount: 1200,
          status: 1,
        })
        .returning();

      await db.insert(quoteLineItemsTable).values({
        organizationId: org.id,
        quoteId: quote!.id,
        lineNumber: 1,
        lineType: "inventory",
        description: "Taj Mahal Slab",
        amount: 1200,
      });

      await db.delete(salesQuotesTable).where(eq(salesQuotesTable.id, quote!.id));
      const orphans = await db
        .select({ id: quoteLineItemsTable.id })
        .from(quoteLineItemsTable)
        .where(eq(quoteLineItemsTable.quoteId, quote!.id));
      assert.equal(orphans.length, 0);
    } finally {
      await cleanup();
    }
  });
});

describe("Security & Quota Edge Contracts", () => {
  it("rejects cookie-authenticated writes without the session CSRF token", async () => {
    const session = await createTestSession();
    try {
      const response = await fetch(`${baseUrl}/api/clients`, {
        method: "POST",
        headers: { Cookie: session.cookieHeader, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      assert.equal(response.status, 403);
      assert.match((await response.json() as { error: string }).error, /CSRF token/i);
    } finally {
      await session.cleanup();
    }
  });

  it("returns the CSRF token and accepts it on an authenticated write", async () => {
    const session = await createTestSession();
    try {
      const auth = await fetch(`${baseUrl}/api/auth/user`, { headers: session.headers });
      assert.equal(auth.headers.get("X-CSRF-Token"), session.csrfToken);
      const response = await fetch(`${baseUrl}/api/clients`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      assert.notEqual(response.status, 403);
    } finally {
      await session.cleanup();
    }
  });

  it("revokes the old session only after a replacement session is created", async () => {
    const previous = await createTestSession();
    let replacementSid: string | undefined;
    try {
      const previousData = await getSession(previous.sid);
      assert.ok(previousData);
      replacementSid = await createSession(previousData, previous.sid);
      assert.equal(await getSession(previous.sid), null);
      assert.ok(await getSession(replacementSid));
    } finally {
      if (replacementSid) await deleteSession(replacementSid);
      await previous.cleanup();
    }
  });

  it("blocks cross-tenant supplier invoice document downloads with HTTP 404", async () => {
    const { org: orgB, cleanup } = await createTestOrganization("Storage Isolated Stone");
    const sessionB = await createTestSession({ organizationId: orgB.id, role: "owner" });
    try {
      const res = await fetch(`${baseUrl}/api/storage/invoices/1/document`, {
        headers: sessionB.headers,
      });
      assert.equal(res.status, 404);
    } finally {
      await sessionB.cleanup();
      await cleanup();
    }
  });

  it("locks out operational API access immediately when an organization is suspended", async () => {
    const { org, cleanup } = await createTestOrganization("Suspended Stone");
    const session = await createTestSession({ organizationId: org.id, role: "owner" });
    try {
      await db
        .update(organizationsTable)
        .set({ status: "suspended" })
        .where(eq(organizationsTable.id, org.id));

      const clientsRes = await fetch(`${baseUrl}/api/clients`, { headers: session.headers });
      assert.equal(clientsRes.status, 403);

      const authRes = await fetch(`${baseUrl}/api/auth/user`, { headers: session.headers });
      const authBody = (await authRes.json()) as { organization: unknown };
      assert.equal(authBody.organization, null);
    } finally {
      await session.cleanup();
      await cleanup();
    }
  });

  it("rejects commit-invoice exceeding trial slab quota with HTTP 402 and writes zero inventory rows", async () => {
    const { org, cleanup } = await createTestOrganization("Slab Cap Stone");
    const session = await createTestSession({ organizationId: org.id, role: "owner" });
    try {
      const res = await fetch(`${baseUrl}/api/suppliers/commit-invoice`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          createNewSupplier: true,
          supplier: { supplierCode: "CAP", name: "Cap Supplier" },
          invoiceMeta: {
            vendorInvoiceNumber: "INV-CAP-1",
            containerNumber: "MSCU9999991",
            currency: "USD",
          },
          lineItems: [
            {
              rawDescription: "Taj Mahal Quartzite Polished 3cm",
              stoneClassId: "QTE",
              stoneClassName: "Quartzite",
              stoneSpeciesId: "TAJ",
              stoneSpeciesName: "Taj Mahal",
              stoneFinishId: "POL",
              stoneFinishName: "Polished",
              bundleCount: 26,
              totalSlabCount: 251, // exceeds 250-slab trial cap
              sqFtPerSlab: 60,
              pricePerSqFt: 45,
              confidence: 0.99,
              warnings: [],
            },
          ],
          performedBy: "SALES_OW_DIR",
        }),
      });
      assert.equal(res.status, 402);
      const body = (await res.json()) as { code: string };
      assert.equal(body.code, "SLAB_LIMIT_REACHED");

      const createdContainers = await db
        .select({ id: containersTable.id })
        .from(containersTable)
        .where(eq(containersTable.organizationId, org.id));
      const createdSlabs = await db
        .select({ id: slabsTable.id })
        .from(slabsTable)
        .where(eq(slabsTable.organizationId, org.id));
      assert.equal(createdContainers.length, 0);
      assert.equal(createdSlabs.length, 0);
    } finally {
      await session.cleanup();
      await cleanup();
    }
  });
});
