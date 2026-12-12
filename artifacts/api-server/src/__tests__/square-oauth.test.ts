import assert from "node:assert/strict";
import { after, before, describe, it, type TestContext } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { db, paymentProviderConfigsTable } from "@workspace/db";
import app from "../app.js";
import { buildSquareAuthorizeUrl, signSquareOAuthState, verifySquareOAuthState } from "../routes/square-oauth.js";
import { fetchPrimarySquareLocationId, getSquareOAuthConfig, refreshSquareCredentials } from "../lib/squareOAuth.js";
import { decryptCredentials } from "../lib/payment-providers.js";
import { createTestOrganization, createTestSession } from "./helpers/test-auth.js";

const CLOCK = Date.UTC(2026, 11, 12);
const stateInput = {
  organizationKey: "fixture-stone", organizationId: 701, userId: "fixture-owner",
  returnTo: "/onboarding?step=3" as const, mode: "sandbox" as const, now: CLOCK, nonce: "fixed-test-nonce",
};

describe("Square OAuth — Single-rule state and URL contracts", () => {
  it("preserves the user and tenant in a signed state", () => {
    const state = signSquareOAuthState(stateInput, "fixture-signing-key");
    const verified = verifySquareOAuthState(state, CLOCK, "fixture-signing-key");
    assert.equal(verified?.organizationId, 701);
    assert.equal(verified?.userId, "fixture-owner");
    assert.equal(verified?.returnTo, "/onboarding?step=3");
  });
  it("rejects a tampered state", () => {
    const state = signSquareOAuthState(stateInput, "fixture-signing-key");
    assert.equal(verifySquareOAuthState(`tampered${state}`, CLOCK, "fixture-signing-key"), null);
  });
  it("rejects state exactly at its expiration boundary", () => {
    const state = signSquareOAuthState(stateInput, "fixture-signing-key");
    assert.equal(verifySquareOAuthState(state, CLOCK + 15 * 60_000, "fixture-signing-key"), null);
  });
  it("keeps sandbox authorization on Square's sandbox host", () => {
    const url = new URL(buildSquareAuthorizeUrl({
      clientId: "sandbox-fixture", redirectUri: "https://example.test/api/oauth/square/callback",
      mode: "sandbox", state: "fixture-state",
    }));
    assert.equal(url.origin, "https://connect.squareupsandbox.com");
    assert.equal(url.searchParams.get("state"), "fixture-state");
    assert.ok(url.searchParams.get("scope")?.includes("PAYMENTS_WRITE"));
  });
});

describe("Square OAuth — Tenant-bound connection contracts", () => {
  let server: Server;
  let baseUrl: string;
  const nativeFetch = globalThis.fetch;

  before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.on("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); });

  async function fixture(role: "owner" | "member" = "owner") {
    const org = await createTestOrganization("Square OAuth Fixture");
    const session = await createTestSession({ organizationId: org.org.id, role });
    return {
      org: org.org, session,
      state: () => signSquareOAuthState({
        organizationId: org.org.id, organizationKey: org.org.slug,
        userId: session.userId, returnTo: "/onboarding?step=3", mode: "sandbox",
      }),
      cleanup: async () => { await session.cleanup(); await org.cleanup(); },
    };
  }
  function configure(t: TestContext) {
    const keys = ["SQUARE_OAUTH_SANDBOX_CLIENT_ID", "SQUARE_OAUTH_SANDBOX_CLIENT_SECRET"] as const;
    const old = keys.map((key) => process.env[key]);
    process.env.SQUARE_OAUTH_SANDBOX_CLIENT_ID = "sandbox-fixture-app";
    process.env.SQUARE_OAUTH_SANDBOX_CLIENT_SECRET = "fixture-app-secret";
    t.after(() => keys.forEach((key, i) => {
      if (old[i] === undefined) delete process.env[key]; else process.env[key] = old[i];
    }));
  }

  it("requires authentication before a callback can access any tenant", async () => {
    const res = await nativeFetch(`${baseUrl}/api/oauth/square/callback?code=fixture`, { redirect: "manual" });
    assert.equal(res.status, 401);
  });
  it("prevents a non-admin from starting a connection", async (t) => {
    const f = await fixture("member"); t.after(f.cleanup);
    const res = await nativeFetch(`${baseUrl}/api/oauth/square/start`, {
      headers: f.session.headers, redirect: "manual",
    });
    assert.equal(res.status, 403);
  });
  it("issues a browser-bound state and returns to onboarding", async (t) => {
    configure(t);
    const f = await fixture(); t.after(f.cleanup);
    const res = await nativeFetch(`${baseUrl}/api/oauth/square/start?mode=sandbox&returnTo=onboarding`, {
      headers: f.session.headers, redirect: "manual",
    });
    const target = new URL(res.headers.get("location")!);
    const state = target.searchParams.get("state")!;
    assert.equal(target.origin, "https://connect.squareupsandbox.com");
    assert.ok(res.headers.get("set-cookie")?.includes("HttpOnly"));
    assert.equal(verifySquareOAuthState(state)?.returnTo, "/onboarding?step=3");
  });
  it("rejects callback state without its matching browser cookie", async (t) => {
    const f = await fixture(); t.after(f.cleanup);
    const state = f.state();
    const res = await nativeFetch(`${baseUrl}/api/oauth/square/callback?code=fixture&state=${state}`, {
      headers: f.session.headers, redirect: "manual",
    });
    assert.ok(res.headers.get("location")?.includes("invalid_state"));
    assert.equal((await db.select().from(paymentProviderConfigsTable)
      .where(eq(paymentProviderConfigsTable.organizationId, f.org.id))).length, 0);
  });
  it("rejects state issued for another organization", async (t) => {
    const a = await fixture(); t.after(a.cleanup);
    const b = await fixture(); t.after(b.cleanup);
    const state = a.state();
    const res = await nativeFetch(`${baseUrl}/api/oauth/square/callback?code=fixture&state=${state}`, {
      headers: { Cookie: `${b.session.cookieHeader}; etch_square_state=${state}` }, redirect: "manual",
    });
    assert.ok(res.headers.get("location")?.includes("invalid_state"));
  });
  it("returns cancellation to onboarding without saving credentials", async (t) => {
    const f = await fixture(); t.after(f.cleanup);
    const state = f.state();
    const res = await nativeFetch(`${baseUrl}/api/oauth/square/callback?error=access_denied&state=${state}`, {
      headers: { Cookie: `${f.session.cookieHeader}; etch_square_state=${state}` }, redirect: "manual",
    });
    assert.equal(res.headers.get("location"), "/onboarding?step=3&square_oauth=denied");
    assert.equal((await db.select().from(paymentProviderConfigsTable)
      .where(eq(paymentProviderConfigsTable.organizationId, f.org.id))).length, 0);
  });
  it("saves encrypted tokens and an active location only for the initiating tenant", async (t) => {
    configure(t);
    const f = await fixture(); t.after(f.cleanup);
    const other = await fixture(); t.after(other.cleanup);
    t.mock.method(globalThis, "fetch", async (url: string) => {
      if (url.endsWith("/oauth2/token")) return Response.json({
        access_token: "fixture-access", refresh_token: "fixture-refresh",
        merchant_id: "fixture-merchant", expires_at: "2027-01-12T00:00:00Z",
      });
      if (url.endsWith("/v2/locations")) return Response.json({
        locations: [{ id: "fixture-location", name: "Fixture Store", status: "ACTIVE" }],
      });
      throw new Error("Unexpected external request");
    });
    const state = f.state();
    const res = await nativeFetch(`${baseUrl}/api/oauth/square/callback?code=fixture&state=${state}`, {
      headers: { Cookie: `${f.session.cookieHeader}; etch_square_state=${state}` }, redirect: "manual",
    });
    assert.equal(res.headers.get("location"), "/onboarding?step=3&square_oauth=connected");
    const [saved] = await db.select().from(paymentProviderConfigsTable)
      .where(eq(paymentProviderConfigsTable.organizationId, f.org.id));
    assert.equal(saved?.accountId, "fixture-location");
    assert.ok(saved?.encryptedCredentials && !saved.encryptedCredentials.includes("fixture-access"));
    assert.equal(decryptCredentials(saved!.encryptedCredentials!).refreshToken, "fixture-refresh");
    assert.equal((await db.select().from(paymentProviderConfigsTable)
      .where(eq(paymentProviderConfigsTable.organizationId, other.org.id))).length, 0);
  });
  it("keeps the provider unchanged when Square's token exchange fails", async (t) => {
    configure(t);
    const f = await fixture(); t.after(f.cleanup);
    t.mock.method(globalThis, "fetch", async () => Response.json({ errors: [] }, { status: 400 }));
    const state = f.state();
    const res = await nativeFetch(`${baseUrl}/api/oauth/square/callback?code=fixture&state=${state}`, {
      headers: { Cookie: `${f.session.cookieHeader}; etch_square_state=${state}` }, redirect: "manual",
    });
    assert.equal(res.headers.get("location"), "/onboarding?step=3&square_oauth=error");
    assert.equal((await db.select().from(paymentProviderConfigsTable)
      .where(eq(paymentProviderConfigsTable.organizationId, f.org.id))).length, 0);
  });
  it("refreshes an expiring OAuth token before payment use", async (t) => {
    configure(t);
    t.mock.method(globalThis, "fetch", async () => Response.json({
      access_token: "refreshed-access", refresh_token: "refreshed-refresh",
      expires_at: "2027-01-12T00:00:00Z",
    }));
    const result = await refreshSquareCredentials("sandbox", {
      accessToken: "old-access", refreshToken: "old-refresh", connectedVia: "oauth",
      expiresAt: new Date(CLOCK).toISOString(),
    }, CLOCK);
    assert.equal(result.accessToken, "refreshed-access");
    assert.equal(result.refreshToken, "refreshed-refresh");
  });
  it("does not report a connection when the seller has no active location", async (t) => {
    t.mock.method(globalThis, "fetch", async () => Response.json({
      locations: [{ id: "inactive-location", status: "INACTIVE" }],
    }));
    await assert.rejects(() => fetchPrimarySquareLocationId({
      apiBaseUrl: "https://connect.squareupsandbox.com", accessToken: "fixture-access",
    }), /No active Square location/);
  });
  it("does not enable sandbox OAuth using live application credentials", (t) => {
    const keys = ["SQUARE_OAUTH_CLIENT_ID", "SQUARE_OAUTH_CLIENT_SECRET",
      "SQUARE_OAUTH_SANDBOX_CLIENT_ID", "SQUARE_OAUTH_SANDBOX_CLIENT_SECRET"] as const;
    const old = keys.map((key) => process.env[key]);
    t.after(() => keys.forEach((key, i) => {
      if (old[i] === undefined) delete process.env[key]; else process.env[key] = old[i];
    }));
    process.env.SQUARE_OAUTH_CLIENT_ID = "live-fixture-app";
    process.env.SQUARE_OAUTH_CLIENT_SECRET = "fixture-secret";
    delete process.env.SQUARE_OAUTH_SANDBOX_CLIENT_ID;
    delete process.env.SQUARE_OAUTH_SANDBOX_CLIENT_SECRET;
    assert.equal(getSquareOAuthConfig("sandbox").configured, false);
  });
});
