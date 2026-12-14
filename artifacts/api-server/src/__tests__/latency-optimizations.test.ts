import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sql } from "drizzle-orm";
import { ensureTenantRlsPolicies, withTenantTransaction } from "@workspace/db";
import { decryptCredentials, encryptCredentials } from "../lib/payment-providers";
import {
  getPlatformAccountStatus,
  invalidatePlatformAccountStatusCache,
} from "../lib/platformAccountControls";
import { invalidateRateLimitOverrideCache } from "../middlewares/rateLimitMiddleware";

describe("Latency Optimizations — Pure & Fast-Path Contracts", () => {
  it("restores pooled pg.Client query method without accumulating own-property wrappers across transactions", async () => {
    const seenClients = new Set<object>();
    for (let i = 0; i < 6; i++) {
      await withTenantTransaction(1, async (tx) => {
        const txLike = tx as unknown as { session?: { client?: object } };
        const client = txLike.session?.client;
        if (client) seenClients.add(client);
        await Promise.all([tx.execute(sql`SELECT 1`), tx.execute(sql`SELECT 2`)]);
      });
    }
    assert.ok(seenClients.size > 0, "Expected to inspect at least one pooled pg.Client");
    for (const client of seenClients) {
      assert.equal(
        Object.prototype.hasOwnProperty.call(client, "query"),
        false,
        "Expected pooled pg.Client not to retain an own-property query wrapper after transaction release",
      );
    }
  });

  it("memoizes scryptSync key derivation so repeated credential decryptions do not stall the event loop", () => {
    const secret = "latency-test-secret-key-v1";
    const blob = encryptCredentials({ apiKey: "sk_test_1234", mode: "sandbox" }, secret);

    const start = performance.now();
    for (let i = 0; i < 25; i++) {
      const out = decryptCredentials(blob, secret);
      assert.equal(out.apiKey, "sk_test_1234");
    }
    const elapsedMs = performance.now() - start;
    assert.ok(
      elapsedMs < 50,
      `Expected 25 cached decryptCredentials calls to finish in <50ms, took ${elapsedMs.toFixed(1)}ms`,
    );
  });

  it("verifies already-installed tenant RLS policies in a single fast catalog pass", async () => {
    await ensureTenantRlsPolicies();
    const start = performance.now();
    await ensureTenantRlsPolicies();
    const elapsedMs = performance.now() - start;
    assert.ok(
      elapsedMs < 500,
      `Expected idempotent ensureTenantRlsPolicies() to finish in <500ms, took ${elapsedMs.toFixed(1)}ms`,
    );
  });

  it("caches platform account status reads and clears cleanly on invalidation", async () => {
    const syntheticUserId = "latency-cache-probe-nonexistent-user";
    invalidatePlatformAccountStatusCache(syntheticUserId);
    const first = await getPlatformAccountStatus(syntheticUserId);
    assert.equal(first, "active");

    const start = performance.now();
    const cached = await getPlatformAccountStatus(syntheticUserId);
    const elapsedMs = performance.now() - start;
    assert.equal(cached, "active");
    assert.ok(elapsedMs < 10, `Expected cached account status hit in <10ms, took ${elapsedMs.toFixed(2)}ms`);

    invalidatePlatformAccountStatusCache(syntheticUserId);
    invalidateRateLimitOverrideCache(999_999_999);
  });
});
