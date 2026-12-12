import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import app from "../app.js";
import {
  buildSocialAuthorizeUrl,
  createPkcePair,
} from "../lib/socialOAuth.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe("Social OAuth (Google & Microsoft) — Pure URL & PKCE Unit Rules", () => {
  it("builds a PKCE S256 Google authorization URL with select_account prompt", () => {
    const { codeChallenge } = createPkcePair();
    const url = new URL(
      buildSocialAuthorizeUrl({
        provider: "google",
        clientId: "google-client-123",
        redirectUri: "https://etch.rocks/api/auth/google/callback",
        state: "state-abc",
        codeChallenge,
      }),
    );
    assert.equal(url.origin, "https://accounts.google.com");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    assert.equal(url.searchParams.get("state"), "state-abc");
    assert.equal(url.searchParams.get("prompt"), "select_account");
  });

  it("builds a PKCE S256 Microsoft /common/v2.0 authorization URL supporting personal and Entra ID accounts", () => {
    const { codeChallenge } = createPkcePair();
    const url = new URL(
      buildSocialAuthorizeUrl({
        provider: "microsoft",
        clientId: "11111111-2222-3333-4444-555555555555",
        redirectUri: "https://etch.rocks/api/auth/microsoft/callback",
        state: "state-xyz",
        codeChallenge,
      }),
    );
    assert.equal(url.origin, "https://login.microsoftonline.com");
    assert.equal(url.pathname, "/common/oauth2/v2.0/authorize");
    assert.equal(url.searchParams.get("response_type"), "code");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    assert.equal(url.searchParams.get("prompt"), "select_account");
    const scopes = (url.searchParams.get("scope") ?? "").split(/\s+/);
    assert.ok(scopes.includes("openid"));
    assert.ok(scopes.includes("profile"));
    assert.ok(scopes.includes("email"));
    assert.ok(scopes.includes("User.Read"));
  });
});

describe("Social OAuth Routes — Providers, Microsoft Authorize & Callback Contract", () => {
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

  it("exposes configured Google and Microsoft provider flags on GET /api/auth/providers without secrets", async () => {
    const res = await fetch(`${baseUrl}/api/auth/providers`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.deepEqual(Object.keys(body).sort(), ["google", "microsoft"]);
    assert.equal(typeof body.google, "boolean");
    assert.equal(typeof body.microsoft, "boolean");
    if (process.env.MICROSOFT_OAUTH_CLIENT_ID && process.env.MICROSOFT_OAUTH_CLIENT_SECRET) {
      assert.equal(body.microsoft, true);
    }
  });

  it("redirects GET /api/auth/microsoft with PKCE cookies and a UUID client_id", async () => {
    if (!process.env.MICROSOFT_OAUTH_CLIENT_ID || !process.env.MICROSOFT_OAUTH_CLIENT_SECRET) {
      return;
    }
    const res = await fetch(`${baseUrl}/api/auth/microsoft?returnTo=/onboarding`, {
      redirect: "manual",
    });
    assert.equal(res.status, 302);
    const location = res.headers.get("location") ?? "";
    const url = new URL(location);
    assert.equal(url.origin, "https://login.microsoftonline.com");
    assert.equal(url.pathname, "/common/oauth2/v2.0/authorize");
    assert.match(
      url.searchParams.get("client_id") ?? "",
      UUID_REGEX,
      "MICROSOFT_OAUTH_CLIENT_ID must be an Entra Application UUID, not a client secret",
    );
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");

    const setCookies = res.headers.getSetCookie().join("; ");
    assert.ok(setCookies.includes("social_microsoft_state="));
    assert.ok(setCookies.includes("social_microsoft_verifier="));
    assert.ok(setCookies.includes("social_microsoft_return_to=%2Fonboarding"));
    assert.ok(setCookies.toLowerCase().includes("httponly"));
  });

  it("sanitizes unsafe external returnTo URLs on GET /api/auth/microsoft", async () => {
    if (!process.env.MICROSOFT_OAUTH_CLIENT_ID || !process.env.MICROSOFT_OAUTH_CLIENT_SECRET) {
      return;
    }
    const res = await fetch(`${baseUrl}/api/auth/microsoft?returnTo=https://evil.example/phish`, {
      redirect: "manual",
    });
    assert.equal(res.status, 302);
    const setCookies = res.headers.getSetCookie().join("; ");
    assert.ok(!setCookies.includes("evil.example"));
    assert.ok(setCookies.includes("social_microsoft_return_to=%2F"));
  });

  it("rejects Google and Microsoft callbacks without a matching CSRF state cookie", async () => {
    const gRes = await fetch(`${baseUrl}/api/auth/google/callback?code=fake&state=wrong`, {
      redirect: "manual",
    });
    const mRes = await fetch(`${baseUrl}/api/auth/microsoft/callback?code=fake&state=wrong`, {
      redirect: "manual",
    });
    assert.equal(gRes.status, 302);
    assert.equal(mRes.status, 302);
    assert.ok((gRes.headers.get("location") ?? "").includes("/login?auth_error="));
    assert.ok((mRes.headers.get("location") ?? "").includes("/login?auth_error="));
  });

  it("redirects safely to /login?auth_error when Microsoft returns an OAuth error", async () => {
    const res = await fetch(
      `${baseUrl}/api/auth/microsoft/callback?error=access_denied&error_description=User+cancelled`,
      { redirect: "manual" },
    );
    assert.equal(res.status, 302);
    const loc = res.headers.get("location") ?? "";
    assert.ok(loc.startsWith("/login?auth_error="));
  });
});
