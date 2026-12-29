import assert from "node:assert/strict";
import { test } from "node:test";
import type { Response } from "express";
import {
  redirectToOAuthProvider,
  resolveTrustedAppOrigin,
  safeInternalPath,
} from "../lib/safe-redirect.js";

test("trusted app origins reject attacker-controlled Host and forwarded headers", () => {
  const env = {
    NODE_ENV: "production",
    REPLIT_DOMAINS: "etch.replit.app, etch.example.com",
  };
  assert.equal(resolveTrustedAppOrigin({
    forwardedHost: "etch.replit.app",
    forwardedProto: "https",
  }, env), "https://etch.replit.app");
  assert.equal(resolveTrustedAppOrigin({
    forwardedHost: "etch.replit.app.evil.example",
    forwardedProto: "https",
    host: "etch.replit.app",
  }, env), null);
  assert.equal(resolveTrustedAppOrigin({
    forwardedHost: "etch.replit.app:8443",
    forwardedProto: "https",
  }, env), null);
  assert.equal(resolveTrustedAppOrigin({
    forwardedHost: "etch.replit.app",
    forwardedProto: "http",
  }, env), null);
  assert.equal(resolveTrustedAppOrigin({
    forwardedHost: "preview.replit.dev",
    forwardedProto: "https",
  }, { NODE_ENV: "development", REPLIT_DEV_DOMAIN: "preview.replit.dev" }), "https://preview.replit.dev");
  assert.equal(resolveTrustedAppOrigin({
    host: "127.0.0.1:3456",
    protocol: "http",
  }, { NODE_ENV: "test" }), "http://127.0.0.1:3456");
});

test("safe internal returns block protocol-relative and backslash redirects", () => {
  assert.equal(safeInternalPath("/inventory?tab=slabs"), "/inventory?tab=slabs");
  assert.equal(safeInternalPath("//evil.example"), "/");
  assert.equal(safeInternalPath("https://evil.example/phish"), "/");
  assert.equal(safeInternalPath("/\\evil.example"), "/");
  assert.equal(safeInternalPath("/inventory\u0000"), "/");
});

test("OAuth provider redirects require the exact configured HTTPS origin", () => {
  const response = {
    statusCode: 0,
    locationValue: "",
    ended: false,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    location(value: string) {
      this.locationValue = value;
      return this;
    },
    end() {
      this.ended = true;
      return this;
    },
  };
  redirectToOAuthProvider(
    response as unknown as Response,
    "https://accounts.google.com/o/oauth2/v2/auth?client_id=test",
    "https://accounts.google.com",
  );
  assert.equal(response.statusCode, 302);
  assert.equal(response.locationValue, "https://accounts.google.com/o/oauth2/v2/auth?client_id=test");
  assert.equal(response.ended, true);

  const rejectedResponse = { ...response, statusCode: 0, locationValue: "", ended: false };
  redirectToOAuthProvider(
    rejectedResponse as unknown as Response,
    "https://evil.example/phish",
    "https://accounts.google.com",
  );
  assert.equal(rejectedResponse.statusCode, 502);
  assert.equal(rejectedResponse.locationValue, "");
});
