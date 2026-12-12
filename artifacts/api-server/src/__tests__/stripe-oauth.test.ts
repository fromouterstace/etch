import assert from "node:assert/strict";
import { after, before, describe, it, type TestContext } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { db, paymentProviderConfigsTable } from "@workspace/db";
import app from "../app.js";
import { decryptCredentials, encryptCredentials, PAYMENT_PROVIDER_REGISTRY } from "../lib/payment-providers.js";
import {
  buildStripeAuthorizeUrl,
  getStripeOAuthConfig,
} from "../lib/stripeOAuth.js";
import { signStripeOAuthState, verifyStripeOAuthState } from "../routes/stripe-oauth.js";
import { createTestOrganization, createTestSession, type TestSessionHandle } from "./helpers/test-auth.js";

const NOW = Date.UTC(2026, 11, 12);
const fixtureState = {
  organizationKey: "fixture-stone", organizationId: 702, userId: "fixture-owner",
  returnTo: "/onboarding?step=3" as const, mode: "live" as const, now: NOW, nonce: "fixed-test-nonce",
};

describe("Stripe Connect OAuth — pure URL, mode, and state contracts", () => {
  it("builds a Stripe Connect authorize URL for the live client", () => {
    const url = new URL(buildStripeAuthorizeUrl({
      clientId: "ca_live_fixture",
      redirectUri: "https://example.test/api/oauth/stripe/callback",
      state: "fixture-state",
    }));
    assert.equal(url.origin, "https://connect.stripe.com");
    assert.equal(url.searchParams.get("scope"), "read_write");
    assert.equal(url.searchParams.get("state"), "fixture-state");
  });
  it("rejects tampered or expired tenant-bound state", () => {
    const state = signStripeOAuthState(fixtureState, "fixture-signing-key");
    assert.equal(verifyStripeOAuthState(state, NOW, "fixture-signing-key")?.organizationId, 702);
    assert.equal(verifyStripeOAuthState(`tampered${state}`, NOW, "fixture-signing-key"), null);
    assert.equal(verifyStripeOAuthState(state, NOW + 15 * 60_000, "fixture-signing-key"), null);
  });
  it("does not mix test and live OAuth credentials", (t) => {
    configureStripeSecrets(t);
    assert.equal(getStripeOAuthConfig("live").clientId, "ca_live_fixture");
    assert.equal(getStripeOAuthConfig("sandbox").clientId, "ca_test_fixture");
    assert.equal(getStripeOAuthConfig("sandbox").platformSecretKey, "sk_test_fixture");
  });
});

describe("Stripe Connect OAuth — tenant-bound API contracts", () => {
  let server: Server;
  let baseUrl = "";
  const nativeFetch = globalThis.fetch;

  before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.on("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); });

  async function fixture(role: "owner" | "member" = "owner") {
    const org = await createTestOrganization("Stripe OAuth Fixture");
    const session = await createTestSession({ organizationId: org.org.id, role });
    return {
      org: org.org,
      session,
      state: (mode: "live" | "sandbox" = "live") => signStripeOAuthState({
        organizationId: org.org.id, organizationKey: org.org.slug,
        userId: session.userId, returnTo: "/onboarding?step=3", mode,
      }),
      cleanup: async () => { await session.cleanup(); await org.cleanup(); },
    };
  }

  async function callback(state: string, session: TestSessionHandle, code = "fixture-code") {
    return nativeFetch(`${baseUrl}/api/oauth/stripe/callback?code=${code}&state=${state}`, {
      headers: { Cookie: `${session.cookieHeader}; etch_stripe_state=${state}` },
      redirect: "manual",
    });
  }

  it("requires authentication on the status endpoint", async () => {
    const response = await nativeFetch(`${baseUrl}/api/oauth/stripe/status`);
    assert.equal(response.status, 401);
  });
  it("blocks a non-admin from starting OAuth", async (t) => {
    configureStripeSecrets(t);
    const f = await fixture("member"); t.after(f.cleanup);
    const response = await nativeFetch(`${baseUrl}/api/oauth/stripe/start?mode=live`, {
      headers: f.session.headers, redirect: "manual",
    });
    assert.equal(response.status, 403);
  });
  it("returns mode-specific setup status and callback URL", async (t) => {
    configureStripeSecrets(t);
    const f = await fixture(); t.after(f.cleanup);
    const response = await nativeFetch(`${baseUrl}/api/oauth/stripe/status?mode=live`, {
      headers: f.session.headers,
    });
    const status = await response.json() as { configured: boolean; callbackUrl: string };
    assert.equal(status.configured, true);
    assert.equal(new URL(status.callbackUrl).pathname, "/api/oauth/stripe/callback");
  });
  it("starts OAuth with a browser-bound state", async (t) => {
    configureStripeSecrets(t);
    const f = await fixture(); t.after(f.cleanup);
    const response = await nativeFetch(`${baseUrl}/api/oauth/stripe/start?mode=live&returnTo=onboarding`, {
      headers: f.session.headers, redirect: "manual",
    });
    const target = new URL(response.headers.get("location")!);
    assert.equal(target.searchParams.get("client_id"), "ca_live_fixture");
    assert.ok(response.headers.get("set-cookie")?.includes("HttpOnly"));
    assert.equal(verifyStripeOAuthState(target.searchParams.get("state")!)?.returnTo, "/onboarding?step=3");
  });
  it("rejects callback state issued for a different organization", async (t) => {
    const owner = await fixture(); t.after(owner.cleanup);
    const other = await fixture(); t.after(other.cleanup);
    const state = owner.state();
    const response = await nativeFetch(`${baseUrl}/api/oauth/stripe/callback?code=fixture&state=${state}`, {
      headers: { Cookie: `${other.session.cookieHeader}; etch_stripe_state=${state}` },
      redirect: "manual",
    });
    assert.ok(response.headers.get("location")?.includes("stripe_oauth=error"));
  });
  it("rejects callback state used by a different user in the same organization", async (t) => {
    const owner = await fixture(); t.after(owner.cleanup);
    const otherUser = await createTestSession({ organizationId: owner.org.id, role: "owner" });
    t.after(otherUser.cleanup);
    const state = owner.state();
    const response = await nativeFetch(`${baseUrl}/api/oauth/stripe/callback?code=fixture&state=${state}`, {
      headers: { Cookie: `${otherUser.cookieHeader}; etch_stripe_state=${state}` },
      redirect: "manual",
    });
    assert.ok(response.headers.get("location")?.includes("stripe_oauth=error"));
  });
  it("rejects a valid signed state without the matching browser cookie", async (t) => {
    const f = await fixture(); t.after(f.cleanup);
    const state = f.state();
    const response = await nativeFetch(`${baseUrl}/api/oauth/stripe/callback?code=fixture&state=${state}`, {
      headers: f.session.headers, redirect: "manual",
    });
    assert.ok(response.headers.get("location")?.includes("stripe_oauth=error"));
    assert.equal((await db.select().from(paymentProviderConfigsTable)
      .where(eq(paymentProviderConfigsTable.organizationId, f.org.id))).length, 0);
  });
  it("saves only the connected account identifier and encrypted metadata", async (t) => {
    configureStripeSecrets(t);
    const f = await fixture(); t.after(f.cleanup);
    t.mock.method(globalThis, "fetch", async () => Response.json({
      stripe_user_id: "acct_connectedfixture", livemode: true, scope: "read_write",
      access_token: "deprecated-token", refresh_token: "deprecated-refresh",
    }));
    const state = f.state();
    const response = await callback(state, f.session);
    assert.equal(response.headers.get("location"), "/onboarding?step=3&stripe_oauth=connected&stripe_mode=live");
    const [row] = await db.select().from(paymentProviderConfigsTable)
      .where(eq(paymentProviderConfigsTable.organizationId, f.org.id));
    const credentials = decryptCredentials(row?.encryptedCredentials);
    assert.equal(row?.accountId, "acct_connectedfixture");
    assert.equal(credentials.connectedVia, "oauth");
    assert.equal(credentials.accessToken, undefined);
  });
  it("does not save an account returned in the wrong mode", async (t) => {
    configureStripeSecrets(t);
    const f = await fixture(); t.after(f.cleanup);
    t.mock.method(globalThis, "fetch", async () => Response.json({
      stripe_user_id: "acct_testfixture", livemode: false, scope: "read_write",
    }));
    const response = await callback(f.state("live"), f.session);
    assert.ok(response.headers.get("location")?.includes("stripe_oauth=error"));
    assert.equal((await db.select().from(paymentProviderConfigsTable)
      .where(eq(paymentProviderConfigsTable.organizationId, f.org.id))).length, 0);
  });
  it("revokes only the current tenant's linked Stripe account on disconnect", async (t) => {
    configureStripeSecrets(t);
    const f = await fixture(); t.after(f.cleanup);
    await db.insert(paymentProviderConfigsTable).values({
      organizationId: f.org.id, organizationKey: f.org.slug, provider: "stripe_connect",
      mode: "live", displayName: "Stripe (Connected account)", accountId: "acct_tenantfixture",
      encryptedCredentials: encryptCredentials({ connectedVia: "oauth" }),
      enabled: true, updatedBy: "TEST",
    });
    let requestBody = "";
    t.mock.method(globalThis, "fetch", async (_input: string | URL | Request, init?: RequestInit) => {
      requestBody = String(init?.body ?? "");
      return Response.json({ stripe_user_id: "acct_tenantfixture" });
    });
    const response = await nativeFetch(`${baseUrl}/api/oauth/stripe/disconnect`, {
      method: "POST", headers: f.session.headers,
    });
    const result = await response.json() as { disconnected: boolean; deauthorized: boolean };
    const [row] = await db.select().from(paymentProviderConfigsTable)
      .where(eq(paymentProviderConfigsTable.organizationId, f.org.id));
    assert.equal(result.deauthorized, true);
    assert.match(requestBody, /stripe_user_id=acct_tenantfixture/);
    assert.equal(row?.provider, "manual_cash");
    assert.equal(row?.accountId, null);
  });
  it("creates checkout sessions with the tenant connected-account header", async (t) => {
    configureStripeSecrets(t);
    let requestHeaders: Record<string, string> | undefined;
    t.mock.method(globalThis, "fetch", async (_input: string | URL | Request, init?: RequestInit) => {
      requestHeaders = init?.headers as Record<string, string> | undefined;
      return Response.json({ id: "cs_fixture", url: "https://checkout.stripe.test/session" });
    });
    const result = await PAYMENT_PROVIDER_REGISTRY.stripe_connect.createInvoicePaymentLink({
      provider: "stripe_connect", mode: "live", displayName: null,
      accountId: "acct_tenant_fixture", credentials: { connectedVia: "oauth" }, enabled: true,
    }, {
      invoiceCode: "INV-100", quoteCode: "Q-100", clientName: "Fixture Client",
      clientEmail: null, totalAmountUsd: 100, cashTotalUsd: 97,
      description: "Granite slab",
    });
    assert.equal(result.status, "created");
    assert.equal(requestHeaders?.["Stripe-Account"], "acct_tenant_fixture");
    assert.equal(requestHeaders?.Authorization, "Bearer sk_live_fixture");
  });
});

function configureStripeSecrets(t: TestContext): void {
  const keys = [
    "STRIPE_CONNECT_LIVE_CLIENT_ID", "STRIPE_PLATFORM_LIVE_SECRET_KEY",
    "STRIPE_CONNECT_TEST_CLIENT_ID", "STRIPE_PLATFORM_TEST_SECRET_KEY",
  ] as const;
  const oldValues = keys.map((key) => process.env[key]);
  process.env.STRIPE_CONNECT_LIVE_CLIENT_ID = "ca_live_fixture";
  process.env.STRIPE_PLATFORM_LIVE_SECRET_KEY = "sk_live_fixture";
  process.env.STRIPE_CONNECT_TEST_CLIENT_ID = "ca_test_fixture";
  process.env.STRIPE_PLATFORM_TEST_SECRET_KEY = "sk_test_fixture";
  t.after(() => keys.forEach((key, index) => {
    const old = oldValues[index];
    if (old === undefined) delete process.env[key];
    else process.env[key] = old;
  }));
}
