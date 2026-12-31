import assert from "node:assert/strict";
import test from "node:test";
import type { Request, Response } from "express";
import { SESSION_COOKIE } from "../lib/auth-constants";
import { csrfProtectionMiddleware } from "../middlewares/csrfProtectionMiddleware";

function request(method: string, token?: string): Request {
  return {
    method,
    path: "/api/actions",
    user: {},
    headers: {},
    cookies: { [SESSION_COOKIE]: "session" },
    get: (name: string) => name.toLowerCase() === "x-csrf-token" ? token : undefined,
  } as unknown as Request;
}

function response(expectedToken?: string) {
  return {
    locals: { csrfToken: expectedToken },
    statusCode: 0,
    status(this: { statusCode: number }, code: number) {
      this.statusCode = code;
      return this;
    },
    json() {
      return this;
    },
  } as unknown as Response & { statusCode: number };
}

test("session-authenticated writes without the matching CSRF token are rejected", () => {
  const res = response("expected-token");
  let nextCalled = false;

  csrfProtectionMiddleware(request("POST"), res, () => { nextCalled = true; });

  assert.equal(res.statusCode, 403);
  assert.equal(nextCalled, false);
});

test("session-authenticated writes with the matching CSRF token continue", () => {
  const res = response("expected-token");
  let nextCalled = false;

  csrfProtectionMiddleware(request("POST", "expected-token"), res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
});

test("safe reads do not require the session CSRF token", () => {
  const res = response("expected-token");
  let nextCalled = false;

  csrfProtectionMiddleware(request("GET"), res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
});
