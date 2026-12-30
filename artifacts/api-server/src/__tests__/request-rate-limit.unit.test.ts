import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryFixedWindowRateLimiter } from "../middlewares/requestRateLimitMiddleware";

test("fixed-window limiter blocks requests beyond its configured limit", () => {
  const limiter = new InMemoryFixedWindowRateLimiter(2, 60_000);

  assert.equal(limiter.consume("client", 1_000).allowed, true);
  assert.equal(limiter.consume("client", 2_000).allowed, true);
  assert.equal(limiter.consume("client", 3_000).allowed, false);
});

test("fixed-window limiter resets the client count at the window boundary", () => {
  const limiter = new InMemoryFixedWindowRateLimiter(1, 60_000);

  assert.equal(limiter.consume("client", 1_000).allowed, true);
  assert.equal(limiter.consume("client", 60_999).allowed, false);
  assert.equal(limiter.consume("client", 61_000).allowed, true);
});

test("fixed-window limiter keeps its key cache bounded", () => {
  const limiter = new InMemoryFixedWindowRateLimiter(1, 60_000, 2);

  limiter.consume("first", 1_000);
  limiter.consume("second", 1_000);
  limiter.consume("third", 1_000);

  assert.equal(limiter.consume("third", 2_000).allowed, false);
});
