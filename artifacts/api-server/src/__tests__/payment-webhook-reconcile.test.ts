import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import {
  db,
  movementMemosTable,
  paymentProviderConfigsTable,
  paymentTransactionsTable,
  salesInvoiceItemsTable,
  salesInvoicesTable,
  salesQuotesTable,
  slabsTable,
} from "@workspace/db";
import app from "../app.js";
import { encryptCredentials, PAYMENT_PROVIDER_REGISTRY } from "../lib/payment-providers.js";
import { createInvoiceBundle } from "./helpers/bundle-photo-fixture.js";
import { createTestOrganization } from "./helpers/test-auth.js";

const secret = `whsec_${randomBytes(16).toString("hex")}`;
let server: Server;
let baseUrl = "";

async function createIssuedInvoice(organizationId: number, slabId: number) {
  const invoiceCode = "112112026TST";
  const sale = { organizationId, clientName: "Webhook Client", employeeInitials: "TST", salesRepUserId: "TST", subtotal: 100, totalAmount: 100 };
  const [quote] = await db.insert(salesQuotesTable)
    .values({ ...sale, quoteCode: "TST121120261", stage: 3 }).returning();
  const [invoice] = await db.insert(salesInvoicesTable)
    .values({ ...sale, sourceQuoteId: quote!.id, invoiceCode, quoteCode: quote!.quoteCode, status: "issued" }).returning();
  await db.insert(salesInvoiceItemsTable).values({
    organizationId, invoiceId: invoice!.id, lineNumber: 1, lineType: "inventory", slabId, description: "Test slab", amount: 100,
  });
  return invoiceCode;
}

function deliverPaidEvent(orgSlug: string, invoiceCode: string) {
  const body = JSON.stringify({
    type: "checkout.session.completed",
    data: { object: { id: "cs_test_1", payment_status: "paid", metadata: { invoice_code: invoiceCode } } },
  });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return fetch(`${baseUrl}/api/webhooks/payments/stripe/${orgSlug}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "stripe-signature": `t=${timestamp},v1=${signature}` },
    body,
  });
}

/** Creates a Square payment link against a stand-in Square API and returns the note Square would copy to the payment. */
async function squareNoteForLink(description: string) {
  const realFetch = globalThis.fetch;
  let note = "";
  globalThis.fetch = async (_input, init) => {
    note = (JSON.parse(String(init?.body)) as { payment_note: string }).payment_note;
    return Response.json({ payment_link: { id: "plink_1", url: "https://square.link/test" } });
  };
  try {
    await PAYMENT_PROVIDER_REGISTRY.square.createInvoicePaymentLink(
      { provider: "square", mode: "sandbox", accountId: "LOC1", enabled: true, credentials: { accessToken: "test-token" } } as never,
      { invoiceCode: "112112026TST", quoteCode: "TST121120261", clientName: "Webhook Client", clientEmail: null, totalAmountUsd: 100, cashTotalUsd: 97, description },
    );
  } finally {
    globalThis.fetch = realFetch;
  }
  return note;
}

function deliverSquarePayment(orgSlug: string, note: string) {
  const path = `/api/webhooks/payments/square/${orgSlug}`;
  const body = JSON.stringify({ type: "payment.updated", data: { object: { payment: { id: "sq_pay_1", status: "COMPLETED", note } } } });
  const notificationUrl = `${baseUrl.replace("http://", "https://")}${path}`;
  const signature = createHmac("sha256", secret).update(`${notificationUrl}${body}`).digest("base64");
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-Proto": "https", "x-square-hmacsha256-signature": signature },
    body,
  });
}

async function assertPaymentSellsSlab(
  provider: "stripe_connect" | "square",
  pay: (orgSlug: string, invoiceCode: string) => Promise<Response>,
) {
  const { org, cleanup } = await createTestOrganization("Webhook Tenant");
  const inventory = await createInvoiceBundle(org.id);
  try {
    const [slab] = await db.select().from(slabsTable).where(eq(slabsTable.bundleId, inventory.bundleId));
    const invoiceCode = await createIssuedInvoice(org.id, slab!.id);
    await db.insert(paymentProviderConfigsTable).values({
      organizationId: org.id, organizationKey: org.slug, provider,
      encryptedCredentials: encryptCredentials({ webhookSecret: secret, webhookSignatureKey: secret }),
    });

    const response = await pay(org.slug, invoiceCode);

    const [sold] = await db.select().from(slabsTable).where(eq(slabsTable.id, slab!.id));
    assert.deepEqual(
      { status: response.status, whId: sold!.whId, denCode: sold!.denCode, stage: sold!.movementStage },
      { status: 200, whId: 3, denCode: "3.0.0", stage: 19 },
    );
  } finally {
    for (const table of [movementMemosTable, paymentTransactionsTable, paymentProviderConfigsTable, salesInvoiceItemsTable, salesInvoicesTable, salesQuotesTable]) {
      await db.delete(table).where(eq(table.organizationId, org.id));
    }
    await inventory.cleanup();
    await cleanup();
  }
}

describe("Paid payment webhook reconciliation", () => {
  before(async () => {
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("moves a Stripe-paid invoice's slabs to Sold Den 3.0.0", () =>
    assertPaymentSellsSlab("stripe_connect", deliverPaidEvent));

  it("moves a Square-paid invoice's slabs to Sold Den 3.0.0 from our own payment link", () =>
    assertPaymentSellsSlab("square", async (orgSlug, invoiceCode) =>
      deliverSquarePayment(orgSlug, await squareNoteForLink(`Sales Invoice ${invoiceCode} (1 slab(s))`))));
});
