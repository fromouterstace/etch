import assert from "node:assert/strict";
import test from "node:test";
import type { Request, Response } from "express";
import { rateLimit } from "express-rate-limit";

test("standard rate limiter rejects requests beyond its configured limit", async () => {
  const middleware = rateLimit({
    windowMs: 60_000,
    limit: 1,
    standardHeaders: true,
    legacyHeaders: false,
  });
  const req = {
    ip: "192.0.2.12",
    method: "GET",
    path: "/login",
    headers: {},
    app: { get: () => false },
  } as unknown as Request;
  let statusCode = 0;
  const res = {
    setHeader() { return this; },
    status(code: number) { statusCode = code; return this; },
    send() { return this; },
  } as unknown as Response;
  let nextCalls = 0;
  const next = () => { nextCalls += 1; };

  await middleware(req, res, next);
  await middleware(req, res, next);

  assert.equal(nextCalls, 1);
  assert.equal(statusCode, 429);
});
