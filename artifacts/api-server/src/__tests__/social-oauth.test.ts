import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import app from "../app.js";
import {
  buildSocialAuthorizeUrl,
  createPkcePair,
} from "../lib/socialOAuth.js";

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
  });

  it("builds a PKCE S256 Microsoft /common/v2.0 authorization URL supporting personal and Entra ID accounts", () => {
    const { codeChallenge } = createPkcePair();
    const url = new URL(
      buildSocialAuthorizeUrl({
        provider: "microsoft",
        clientId: "ms-client-456",
        redirectUri: "https://etch.rocks/api/auth/microsoft/callback",
        state: "state-xyz",
        codeChallenge,
        tenantId: "common",
      }),
    );
    assert.equal(url.origin, "https://login.microsoftonline.com");
    assert.equal(url.pathname, "/common/oauth2/v2.0/authorize");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  });
});

describe("Social OAuth Routes — Providers & CSRF State Contract", () => {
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

  it("exposes configured Google and Microsoft provider flags on GET /api/auth/providers", async () => {
    const res = await fetch(`${baseUrl}/api/auth/providers`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { google: boolean; microsoft: boolean };
    assert.equal(typeof body.google, "boolean");
    assert.equal(typeof body.microsoft, "boolean");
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
});
