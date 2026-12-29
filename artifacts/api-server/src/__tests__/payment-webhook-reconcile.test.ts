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
import { encryptCredentials } from "../lib/payment-providers.js";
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

  it("moves a paid invoice's slabs to Sold Den 3.0.0", async () => {
    const { org, cleanup } = await createTestOrganization("Webhook Tenant");
    const inventory = await createInvoiceBundle(org.id);
    try {
      const [slab] = await db.select().from(slabsTable).where(eq(slabsTable.bundleId, inventory.bundleId));
      const invoiceCode = await createIssuedInvoice(org.id, slab!.id);
      await db.insert(paymentProviderConfigsTable).values({
        organizationId: org.id, organizationKey: org.slug, provider: "stripe_connect",
        encryptedCredentials: encryptCredentials({ webhookSecret: secret }),
      });

      const response = await deliverPaidEvent(org.slug, invoiceCode);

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
  });
});
