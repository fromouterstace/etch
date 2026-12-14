import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { db, quoteLineItemsTable, salesQuotesTable } from "@workspace/db";
import app from "../app.js";
import { buildQuoteCode } from "../lib/nqt-standards.js";
import { resolveTenantContextForUser } from "../middlewares/tenantMiddleware.js";
import { computeQuotePricing } from "../routes/sales-quote-builder.js";
import {
  createTestOrganization,
  createTestSession,
  type TestSessionHandle,
} from "./helpers/test-auth.js";

let server: Server;
let baseUrl = "";
let session: TestSessionHandle;

before(async () => {
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
  session = await createTestSession({ organizationId: 1, role: "owner", systemUserId: 1 });
});

after(async () => {
  await session.cleanup();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe("Quote Pricing Regression — Post-Discount Tax & Fee Math", () => {
  it("applies sales tax to post-discount subtotal and processing fee to subtotal plus tax", () => {
    const pricing = computeQuotePricing({
      subtotal: 9685.92,
      discountMode: "amount",
      discountValue: 226,
      salesTaxRatePercent: 8.25,
      paymentProcessingFeePercent: 3.0,
    });

    assert.equal(pricing.taxableSubtotal, 9459.92);
    assert.equal(pricing.salesTaxAmount, 780.44);
    assert.equal(pricing.cashTotal, 10240.36);
    assert.equal(pricing.processingFeeAmount, 307.21);
    assert.equal(pricing.totalAmount, 10547.57);
  });

  it("clamps flat discounts exceeding subtotal to zero taxable total", () => {
    const pricing = computeQuotePricing({
      subtotal: 500,
      discountMode: "amount",
      discountValue: 900,
      salesTaxRatePercent: 8.25,
      paymentProcessingFeePercent: 3.0,
    });

    assert.equal(pricing.discountAmount, 500);
    assert.equal(pricing.taxableSubtotal, 0);
    assert.equal(pricing.totalAmount, 0);
  });
});

describe("API Contract — Quotes, Settings, Secret Masking & Observability", () => {
  it("saves and resolves each tenant's IANA time zone", async () => {
    const { org, cleanup } = await createTestOrganization("Tenant Time Zone");
    const tenant = await createTestSession({ organizationId: org.id, role: "admin" });
    try {
      const res = await fetch(`${baseUrl}/api/settings/organization`, {
        method: "PATCH",
        headers: { ...tenant.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ timeZone: "America/Los_Angeles" }),
      });
      const body = (await res.json()) as { timeZone: string };
      assert.equal(res.status, 200);
      assert.equal(body.timeZone, "America/Los_Angeles");
      assert.equal(
        (await resolveTenantContextForUser(tenant.userId))?.organizationTimeZone,
        "America/Los_Angeles",
      );
    } finally {
      await tenant.cleanup();
      await cleanup();
    }
  });

  it("rejects invalid tenant time zones", async () => {
    const res = await fetch(`${baseUrl}/api/settings/organization`, {
      method: "PATCH",
      headers: { ...session.headers, "Content-Type": "application/json" },
      body: JSON.stringify({ timeZone: "Mars/Olympus_Mons" }),
    });
    assert.equal(res.status, 400);
  });

  it("generates a draft quote code using the selected tenant's time zone", async () => {
    const { org, cleanup } = await createTestOrganization("Tenant Quote Time Zone");
    const tenant = await createTestSession({ organizationId: org.id, role: "admin" });
    let quoteId: number | null = null;
    try {
      const settingsRes = await fetch(`${baseUrl}/api/settings/organization`, {
        method: "PATCH",
        headers: { ...tenant.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ timeZone: "America/Los_Angeles" }),
      });
      const settings = (await settingsRes.json()) as { timeZone: string };
      assert.equal(settingsRes.status, 200);
      assert.equal(settings.timeZone, "America/Los_Angeles");
      const context = await resolveTenantContextForUser(tenant.userId);
      const res = await fetch(`${baseUrl}/api/quotes/draft`, {
        method: "POST",
        headers: { ...tenant.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ salesRepUserId: context!.userCode }),
      });
      const body = (await res.json()) as {
        quote: { id: number; quoteCode: string; employeeInitials: string; createdAt: string };
      };
      assert.equal(res.status, 201);
      quoteId = body.quote.id;
      assert.equal(
        body.quote.quoteCode,
        buildQuoteCode(body.quote.employeeInitials, 1, new Date(body.quote.createdAt), "America/Los_Angeles"),
      );
      const cancelled = await fetch(`${baseUrl}/api/quotes/${quoteId}/cancel-draft`, {
        method: "POST",
        headers: { ...tenant.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ performedBy: context!.userCode }),
      });
      assert.equal(cancelled.status, 200);
      assert.equal(((await cancelled.json()) as { cancelled: boolean }).cancelled, true);
      const [cancelledQuote] = await db
        .select({ stage: salesQuotesTable.stage, status: salesQuotesTable.status })
        .from(salesQuotesTable)
        .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, org.id)));
      assert.equal(cancelledQuote?.stage, 0);
      assert.equal(cancelledQuote?.status, -1);
    } finally {
      if (quoteId !== null) {
        await db.delete(quoteLineItemsTable).where(eq(quoteLineItemsTable.quoteId, quoteId));
        await db.delete(salesQuotesTable).where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, org.id)));
      }
      await tenant.cleanup();
      await cleanup();
    }
  });

  it("rejects invalid quote IDs with 400 and missing quotes with 404 on POST /api/quotes/:id/payment-link", async () => {
    const badRes = await fetch(`${baseUrl}/api/quotes/abc/payment-link`, {
      method: "POST",
      headers: session.headers,
    });
    const missingRes = await fetch(`${baseUrl}/api/quotes/999999/payment-link`, {
      method: "POST",
      headers: session.headers,
    });

    assert.equal(badRes.status, 400);
    assert.equal(missingRes.status, 404);
  });

  it("never exposes encryptedCredentials or raw tokens from GET /api/settings/payment-provider", async () => {
    const res = await fetch(`${baseUrl}/api/settings/payment-provider`, {
      headers: session.headers,
    });
    const body = (await res.json()) as { config: Record<string, unknown>; catalog: unknown[] };

    assert.equal(res.status, 200);
    assert.equal("encryptedCredentials" in body.config, false);
    assert.equal("credentials" in body.config, false);
  });

  it("rejects out-of-range tax and processing fee rates on PATCH /api/settings", async () => {
    const negRes = await fetch(`${baseUrl}/api/settings`, {
      method: "PATCH",
      headers: { ...session.headers, "Content-Type": "application/json" },
      body: JSON.stringify({ salesTaxRatePercent: -1 }),
    });
    const overRes = await fetch(`${baseUrl}/api/settings`, {
      method: "PATCH",
      headers: { ...session.headers, "Content-Type": "application/json" },
      body: JSON.stringify({ paymentProcessingFeePercent: 120 }),
    });

    assert.equal(negRes.status, 400);
    assert.equal(overRes.status, 400);
  });

  it("saves a tenant's refund window as whole hours", async () => {
    const { org, cleanup } = await createTestOrganization("Refund Hours");
    const tenant = await createTestSession({ organizationId: org.id, role: "admin" });
    try {
      const res = await fetch(`${baseUrl}/api/settings`, {
        method: "PATCH",
        headers: { ...tenant.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ refundWindowHours: 72 }),
      });
      const body = (await res.json()) as { refundWindowHours: number | null; refundWindowConfigured: boolean };
      assert.equal(res.status, 200);
      assert.deepEqual(
        { hours: body.refundWindowHours, configured: body.refundWindowConfigured },
        { hours: 72, configured: true },
      );
    } finally {
      await tenant.cleanup();
      await cleanup();
    }
  });

  it("stores an explicit no-refund policy as null", async () => {
    const { org, cleanup } = await createTestOrganization("No Refund");
    const tenant = await createTestSession({ organizationId: org.id, role: "admin" });
    try {
      const res = await fetch(`${baseUrl}/api/settings`, {
        method: "PATCH",
        headers: { ...tenant.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ refundWindowHours: null }),
      });
      const body = (await res.json()) as { refundWindowHours: number | null; refundWindowConfigured: boolean };
      assert.equal(res.status, 200);
      assert.deepEqual(
        { hours: body.refundWindowHours, configured: body.refundWindowConfigured },
        { hours: null, configured: true },
      );
    } finally {
      await tenant.cleanup();
      await cleanup();
    }
  });

  it("rejects fractional refund windows", async () => {
    const res = await fetch(`${baseUrl}/api/settings`, {
      method: "PATCH",
      headers: { ...session.headers, "Content-Type": "application/json" },
      body: JSON.stringify({ refundWindowHours: 1.5 }),
    });
    assert.equal(res.status, 400);
  });

  it("preserves Site Count Completeness (OTW+HOU+TCF+SOLD === total) and emits movement memos", async () => {
    const [slabsRes, memosRes] = await Promise.all([
      fetch(`${baseUrl}/api/slabs`, { headers: session.headers }),
      fetch(`${baseUrl}/api/movements`, { headers: session.headers }),
    ]);
    const slabs = (await slabsRes.json()) as Array<{ whId: number }>;
    const memos = (await memosRes.json()) as Array<{ entityRef: string; eventLabel: string }>;

    const counted = slabs.filter((s) => s.whId >= 0 && s.whId <= 3).length;
    assert.equal(counted, slabs.length, "Every active slab must belong to whId 0..3 (OTW/HOU/TCF/SOLD)");
    assert.equal(memosRes.status, 200);
    assert.equal(Array.isArray(memos), true);
  });
});
