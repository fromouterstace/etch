import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { db, sessionsTable, userActivityEventsTable, usersTable } from "@workspace/db";

// Placeholder credentials so the callback runs without real provider secrets; no request leaves the machine.
process.env.GOOGLE_OAUTH_CLIENT_ID ||= "test-google-client";
process.env.GOOGLE_OAUTH_CLIENT_SECRET ||= "test-google-secret";

const { default: app } = await import("../app.js");

const suffix = randomBytes(6).toString("hex");
const email = `test-session-${suffix}@example.test`;
const realFetch = globalThis.fetch;
let server: Server;
let baseUrl = "";

/** Answers the identity provider locally and passes app requests through. */
const providerStub: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === "127.0.0.1") return realFetch(input, init);
  if (url.pathname.endsWith("/.well-known/openid-configuration")) {
    const issuer = url.href.replace("/.well-known/openid-configuration", "");
    return Response.json({ issuer, end_session_endpoint: `${issuer}/session/end` });
  }
  return Response.json({
    access_token: "stub-token",
    sub: `sub-${suffix}`,
    email,
    email_verified: true,
    given_name: "Test",
    family_name: "Operator",
  });
};

async function signIn(previousCookie?: string) {
  const cookies = ["social_google_state=s1", "social_google_verifier=v1", previousCookie].filter(Boolean);
  const response = await fetch(`${baseUrl}/api/auth/google/callback?code=c1&state=s1`, {
    redirect: "manual",
    headers: { Cookie: cookies.join("; ") },
  });
  const setCookie = response.headers.getSetCookie().find((value) => value.startsWith("sid=")) ?? "";
  const pair = setCookie.split(";")[0] ?? "";
  return { setCookie, pair, sid: pair.slice("sid=".length) };
}

async function signedInUser(cookie: string) {
  const response = await fetch(`${baseUrl}/api/auth/user`, { headers: { Cookie: cookie } });
  return ((await response.json()) as { user: { email: string } | null }).user;
}

describe("Browser session security", () => {
  before(async () => {
    globalThis.fetch = providerStub;
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    globalThis.fetch = realFetch;
    const [user] = await db.select().from(usersTable).where(eq(usersTable.email, email));
    if (user) {
      await db.delete(userActivityEventsTable).where(eq(userActivityEventsTable.userId, user.id));
      await db.delete(usersTable).where(eq(usersTable.id, user.id));
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("issues the login cookie as HttpOnly, Secure and SameSite=Lax", async () => {
    const session = await signIn();
    assert.match(session.setCookie, /; HttpOnly/i);
    assert.match(session.setCookie, /; Secure/i);
    assert.match(session.setCookie, /; SameSite=Lax/i);
    await db.delete(sessionsTable).where(eq(sessionsTable.sid, session.sid));
  });

  it("revokes the previous session when the same browser signs in again", async () => {
    const first = await signIn();
    const second = await signIn(first.pair);
    assert.notEqual(second.sid, first.sid);
    assert.equal(await signedInUser(first.pair), null);
    assert.equal((await signedInUser(second.pair))?.email, email);
    await db.delete(sessionsTable).where(eq(sessionsTable.sid, second.sid));
  });

  it("rejects an expired session", async () => {
    const session = await signIn();
    await db.update(sessionsTable).set({ expire: new Date(0) }).where(eq(sessionsTable.sid, session.sid));
    assert.equal(await signedInUser(session.pair), null);
  });

  it("revokes the session on logout", async () => {
    const session = await signIn();
    const current = await fetch(`${baseUrl}/api/auth/user`, { headers: { Cookie: session.pair } });
    await fetch(`${baseUrl}/api/logout`, {
      method: "POST",
      headers: { Cookie: session.pair, "X-CSRF-Token": current.headers.get("x-csrf-token") ?? "" },
    });
    assert.equal(await signedInUser(session.pair), null);
  });
});
