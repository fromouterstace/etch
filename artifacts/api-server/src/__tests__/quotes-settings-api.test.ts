import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  birthstonesTable,
  bundlesTable,
  containersTable,
  db,
  movementMemosTable,
  quoteLineItemsTable,
  salesQuotesTable,
  slabsTable,
} from "@workspace/db";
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

  it("releases held showroom slabs to their original bay and writes a Movement Memo on POST /api/quotes/:id/cancel-draft", async () => {
    const { org, cleanup } = await createTestOrganization("Draft Cancel Release");
    const tenant = await createTestSession({ organizationId: org.id, role: "admin" });
    let quoteId: number | null = null;
    let slabId: number | null = null;
    let bundleId: number | null = null;
    let containerId: number | null = null;
    let birthstoneId: number | null = null;
    try {
      const context = await resolveTenantContextForUser(tenant.userId);
      const repCode = context!.userCode;
      const [bs] = await db
        .insert(birthstonesTable)
        .values({
          organizationId: org.id,
          supplierId: "THR",
          supplierName: "Thor Granitos",
          stoneClassId: "QTE",
          stoneClassName: "Quartzite",
          stoneSpeciesId: "TAJ",
          stoneSpeciesName: "Taj Mahal",
          stoneFinishId: "POL",
          stoneFinishName: "Polished",
          birthstoneCode: "THRQTETAJPOL",
          defaultPricePerSqFt: 45,
        })
        .returning();
      birthstoneId = bs!.id;
      const [container] = await db
        .insert(containersTable)
        .values({
          organizationId: org.id,
          containerNumber: "FCIU6384095",
          vendorInvoiceNumber: "TH-0236/25",
          birthstoneId,
          qbrContainerId: "126.1.THRQTETAJPOL",
          whId: 2,
          denCode: "2.1.4",
          movementStage: 15,
          status: 1,
        })
        .returning();
      containerId = container!.id;
      const [bundle] = await db
        .insert(bundlesTable)
        .values({
          organizationId: org.id,
          containerId,
          bundleSeq: 1,
          qbrBundleId: "126.1.THRQTETAJPOL.1",
          qbrLeftRef: "126.1.THRQTETAJPOL.1",
          whId: 2,
          denCode: "2.1.4",
          movementStage: 15,
          status: 1,
        })
        .returning();
      bundleId = bundle!.id;
      const [slab] = await db
        .insert(slabsTable)
        .values({
          organizationId: org.id,
          bundleId,
          containerId,
          birthstoneId,
          slabSeq: 1,
          qbrSlabId: "126.1.THRQTETAJPOL.1.1",
          qbrRightRef: "126.1.THRQTETAJPOL.1.1",
          slabWidth: 120,
          slabHeight: 72,
          slabSqft: 60,
          slabSetRetailPrice: 2700,
          whId: 2,
          whLocationId: 1,
          whSlot: 4,
          denCode: "2.1.4",
          originalDenCode: "2.1.4",
          movementStage: 15,
          status: 1,
        })
        .returning();
      slabId = slab!.id;

      const draftRes = await fetch(`${baseUrl}/api/quotes/draft`, {
        method: "POST",
        headers: { ...tenant.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ salesRepUserId: repCode }),
      });
      const draftBody = (await draftRes.json()) as { quote: { id: number; quoteCode: string } };
      assert.equal(draftRes.status, 201);
      quoteId = draftBody.quote.id;

      const attachRes = await fetch(`${baseUrl}/api/quotes/${quoteId}/attach-slab`, {
        method: "POST",
        headers: { ...tenant.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ slabId, performedBy: repCode }),
      });
      assert.equal(attachRes.status, 200);

      const cancelRes = await fetch(`${baseUrl}/api/quotes/${quoteId}/cancel-draft`, {
        method: "POST",
        headers: { ...tenant.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ performedBy: repCode }),
      });
      const cancelBody = (await cancelRes.json()) as {
        cancelled: boolean;
        releasedSlabs: Array<{ slabId: number; qbrSlabId: string; restoredDen: string }>;
      };
      assert.equal(cancelRes.status, 200);
      assert.equal(cancelBody.cancelled, true);
      assert.deepEqual(cancelBody.releasedSlabs, [
        { slabId, qbrSlabId: "126.1.THRQTETAJPOL.1.1", restoredDen: "2.1.4" },
      ]);

      const [releasedSlab] = await db
        .select({
          activeQuoteId: slabsTable.activeQuoteId,
          denCode: slabsTable.denCode,
          whId: slabsTable.whId,
          movementStage: slabsTable.movementStage,
        })
        .from(slabsTable)
        .where(and(eq(slabsTable.id, slabId), eq(slabsTable.organizationId, org.id)));
      assert.deepEqual(releasedSlab, {
        activeQuoteId: null,
        denCode: "2.1.4",
        whId: 2,
        movementStage: 15,
      });

      const [cancelledQuote] = await db
        .select({ stage: salesQuotesTable.stage, status: salesQuotesTable.status })
        .from(salesQuotesTable)
        .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, org.id)));
      assert.deepEqual(cancelledQuote, { stage: 0, status: -1 });

      const memos = await db
        .select({
          toDen: movementMemosTable.toDen,
          toStage: movementMemosTable.toStage,
          eventLabel: movementMemosTable.eventLabel,
          performedBy: movementMemosTable.performedBy,
        })
        .from(movementMemosTable)
        .where(
          and(
            eq(movementMemosTable.organizationId, org.id),
            eq(movementMemosTable.entityType, "slab"),
            eq(movementMemosTable.entityId, slabId),
          ),
        );
      const releaseMemo = memos.find((m) => m.eventLabel.includes(`Cancelled Draft Sales Quote ${draftBody.quote.quoteCode}`));
      assert.ok(releaseMemo, "Cancelling a draft with a held slab must record a release Movement Memo");
      assert.equal(releaseMemo.toDen, "2.1.4");
      assert.equal(releaseMemo.toStage, 15);
      assert.equal(releaseMemo.performedBy, repCode);
    } finally {
      if (slabId !== null) {
        await db.delete(movementMemosTable).where(and(eq(movementMemosTable.organizationId, org.id), eq(movementMemosTable.entityId, slabId)));
      }
      if (quoteId !== null) {
        await db.delete(quoteLineItemsTable).where(eq(quoteLineItemsTable.quoteId, quoteId));
        await db.delete(salesQuotesTable).where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, org.id)));
      }
      if (slabId !== null) {
        await db.delete(slabsTable).where(and(eq(slabsTable.id, slabId), eq(slabsTable.organizationId, org.id)));
      }
      if (bundleId !== null) {
        await db.delete(bundlesTable).where(and(eq(bundlesTable.id, bundleId), eq(bundlesTable.organizationId, org.id)));
      }
      if (containerId !== null) {
        await db.delete(containersTable).where(and(eq(containersTable.id, containerId), eq(containersTable.organizationId, org.id)));
      }
      if (birthstoneId !== null) {
        await db.delete(birthstonesTable).where(and(eq(birthstonesTable.id, birthstoneId), eq(birthstonesTable.organizationId, org.id)));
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
