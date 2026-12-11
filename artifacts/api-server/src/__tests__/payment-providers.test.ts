import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PAYMENT_PROVIDER_REGISTRY,
  decryptCredentials,
  encryptCredentials,
  isValidPaymentProviderId,
  listPaymentProviderCatalog,
  maskSecret,
} from "../lib/payment-providers.js";

const TEST_SECRET = "test-session-secret-for-payment-providers";

describe("Pluggable Payment Providers — Encryption, Masking & Adapter Registry", () => {
  it("encrypts and decrypts tenant payment credentials with AES-256-GCM and rejects tampering", () => {
    const blob = encryptCredentials({ accessToken: "EAAAl_sandbox_token_9876" }, TEST_SECRET);
    const decrypted = decryptCredentials(blob, TEST_SECRET);

    assert.equal(decrypted.accessToken, "EAAAl_sandbox_token_9876");
    assert.ok(!blob.includes("EAAAl_sandbox_token_9876"), "Ciphertext must never contain plaintext token");
    const [iv, tag, data] = blob.split(".");
    const flipped = (data![0] === "A" ? "B" : "A") + data!.slice(1);
    assert.throws(() => decryptCredentials(`${iv}.${tag}.${flipped}`, TEST_SECRET));
  });

  it("masks secrets to only their last four characters", () => {
    assert.equal(maskSecret("sk_live_12345678abcd"), "••••abcd");
    assert.equal(maskSecret("abc"), "••••");
    assert.equal(maskSecret(""), null);
  });

  it("exposes Square, Stripe Connect, Cash/Check/Wire, QuickBooks, and Authorize.Net in the catalog", () => {
    const ids = listPaymentProviderCatalog().map((p) => p.id);

    assert.equal(isValidPaymentProviderId("square"), true);
    assert.equal(isValidPaymentProviderId("stripe_connect"), true);
    assert.ok(ids.includes("manual_cash") && ids.includes("quickbooks") && ids.includes("authorize_net"));
  });

  it("returns manual_only for Cash / Check / Wire without requiring external credentials", async () => {
    const res = await PAYMENT_PROVIDER_REGISTRY.manual_cash.createInvoicePaymentLink(
      { provider: "manual_cash", mode: "sandbox", displayName: null, accountId: null, credentials: {}, enabled: true },
      {
        invoiceCode: "112102026SBR",
        quoteCode: "SBR121020261",
        clientName: "Stacy",
        clientEmail: "client@example.com",
        totalAmountUsd: 3599.85,
        cashTotalUsd: 3495,
        description: "1 slab",
      },
    );

    assert.equal(res.status, "manual_only");
    assert.equal(res.paymentUrl, null);
  });
});
