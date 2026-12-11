import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import app from "../app.js";
import {
  extractInvoiceReconciliationTarget,
  verifySquareWebhookSignature,
  verifyStripeWebhookSignature,
} from "../lib/payment-webhooks.js";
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

describe("Payment Webhook Signature Verification — Pure Unit Rules", () => {
  it("verifies valid Square HMAC-SHA256 signatures and rejects tampered payloads", () => {
    const key = "sq_sig_key_test";
    const url = "https://etch.example/api/webhooks/payments/square/tcf";
    const body = JSON.stringify({ type: "payment.updated", data: { object: { payment: { status: "COMPLETED" } } } });
    const sig = createHmac("sha256", key).update(url + body, "utf8").digest("base64");

    assert.equal(verifySquareWebhookSignature({ rawBody: body, signatureHeader: sig, notificationUrl: url, signatureKey: key }), true);
    assert.equal(verifySquareWebhookSignature({ rawBody: body + " ", signatureHeader: sig, notificationUrl: url, signatureKey: key }), false);
    assert.equal(verifySquareWebhookSignature({ rawBody: body, signatureHeader: sig, notificationUrl: url, signatureKey: "wrong" }), false);
  });

  it("verifies valid Stripe t,v1 webhook signatures and rejects expired timestamps", () => {
    const secret = "whsec_test_secret";
    const nowSec = 1_765_440_000;
    const body = JSON.stringify({ type: "checkout.session.completed" });
    const v1 = createHmac("sha256", secret).update(`${nowSec}.${body}`, "utf8").digest("hex");
    const header = `t=${nowSec},v1=${v1}`;

    assert.equal(verifyStripeWebhookSignature({ rawBody: body, signatureHeader: header, webhookSecret: secret, nowSec }), true);
    assert.equal(verifyStripeWebhookSignature({ rawBody: body, signatureHeader: header, webhookSecret: secret, nowSec: nowSec + 600 }), false);
    assert.equal(verifyStripeWebhookSignature({ rawBody: body + "x", signatureHeader: header, webhookSecret: secret, nowSec }), false);
  });

  it("extracts invoice reconciliation targets for completed Square and Stripe events", () => {
    const sq = extractInvoiceReconciliationTarget("square", {
      type: "payment.updated",
      data: { object: { payment: { id: "pay_sq_1", status: "COMPLETED", note: "Sales Invoice INV-TCF-001 (Alice)" } } },
    });
    assert.equal(sq.isPaid, true);
    assert.equal(sq.invoiceCode, "INV-TCF-001");
    assert.equal(sq.externalPaymentId, "pay_sq_1");

    const st = extractInvoiceReconciliationTarget("stripe_connect", {
      type: "checkout.session.completed",
      data: { object: { id: "cs_1", payment_intent: "pi_1", payment_status: "paid", metadata: { invoice_code: "INV-TCF-002" } } },
    });
    assert.equal(st.isPaid, true);
    assert.equal(st.invoiceCode, "INV-TCF-002");
    assert.equal(st.externalPaymentId, "pi_1");
  });
});

describe("API Contract — Tenant Billing, Email Provider & Webhook Auth", () => {
  it("encrypts per-tenant email provider secrets and never leaks plaintext keys", async () => {
    const { org, cleanup: cleanupOrg } = await createTestOrganization("Lone Star Marble");
    const session = await createTestSession({ organizationId: org.id, role: "owner" });

    try {
      const putRes = await fetch(`${baseUrl}/api/settings/email-provider`, {
        method: "PUT",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "resend",
          fromName: "Lone Star Marble",
          fromEmail: "quotes@lonestarmarble.example",
          apiKey: "re_secret_1234567890",
        }),
      });
      const body = (await putRes.json()) as {
        provider: string;
        fromEmail: string;
        hasCredentials: boolean;
        credentialHint: string | null;
      };
      assert.equal(putRes.status, 200);
      assert.equal(body.provider, "resend");
      assert.equal(body.hasCredentials, true);
      assert.equal(JSON.stringify(body).includes("re_secret_1234567890"), false);
    } finally {
      await session.cleanup();
      await cleanupOrg();
    }
  });

  it("rejects unsigned payment webhooks with 401 and serves billing subscription/plans for authenticated tenants", async () => {
    const session = await createTestSession({ organizationId: 1, role: "owner" });
    try {
      const [badWebhook, plansRes, subRes] = await Promise.all([
        fetch(`${baseUrl}/api/webhooks/payments/stripe/tcf`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "stripe-signature": "t=1,v1=invalid" },
          body: JSON.stringify({ type: "checkout.session.completed" }),
        }),
        fetch(`${baseUrl}/api/billing/plans`, { headers: session.headers }),
        fetch(`${baseUrl}/api/billing/subscription`, { headers: session.headers }),
      ]);

      assert.equal(badWebhook.status, 401);
      assert.equal(plansRes.status, 200);
      assert.equal(subRes.status, 200);
    } finally {
      await session.cleanup();
    }
  });
});
