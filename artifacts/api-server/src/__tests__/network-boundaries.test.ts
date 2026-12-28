import assert from "node:assert/strict";
import { test } from "node:test";
import { createGuardedFetch, isAllowedServerFetchUrl } from "../lib/outbound-guard.js";
import {
  fetchPublicText,
  isPublicIpAddress,
  normalizePublicHttpUrl,
  resolvePublicAddress,
  resolveSafePublicRedirect,
} from "../lib/safe-public-fetch.js";
import {
  isAllowedBrowserOrigin,
  parseAllowedBrowserOrigins,
  shouldBlockBrowserRequest,
} from "../lib/browser-origin-policy.js";

test("public IP checks reject private, reserved, loopback, and mapped ranges", () => {
  for (const address of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "192.168.1.2", "::1", "fc00::1", "::ffff:8.8.8.8"]) {
    assert.equal(isPublicIpAddress(address), false, address);
  }
  assert.equal(isPublicIpAddress("8.8.8.8"), true);
  assert.equal(isPublicIpAddress("2001:4860:4860::8888"), true);
});

test("public URL normalization rejects local hosts, credentials, and nonstandard ports", () => {
  assert.equal(normalizePublicHttpUrl("http://localhost/private"), null);
  assert.equal(normalizePublicHttpUrl("http://2130706433/admin"), null);
  assert.equal(normalizePublicHttpUrl("https://user:pass@example.com"), null);
  assert.equal(normalizePublicHttpUrl("https://example.com:8443"), null);
  assert.equal(normalizePublicHttpUrl("https://stone.example/inventory")?.protocol, "https:");
});

test("DNS resolution rejects any private answer and pins an all-public result", async () => {
  await assert.rejects(
    resolvePublicAddress("inventory.example", async () => [
      { address: "8.8.8.8", family: 4 },
      { address: "10.0.0.5", family: 4 },
    ]),
    /public addresses/,
  );
  const resolved = await resolvePublicAddress("inventory.example", async () => [
    { address: "8.8.8.8", family: 4 },
  ]);
  assert.equal(resolved.address, "8.8.8.8");
});

test("server fetch allows configured integrations and blocks unknown hosts and redirects", async () => {
  assert.equal(isAllowedServerFetchUrl("https://api.stripe.com/v1/account"), true);
  assert.equal(isAllowedServerFetchUrl("https://portal.slabware.com/FullInventory.aspx"), true);
  assert.equal(isAllowedServerFetchUrl("https://portal.slabware.com/FullInventory.aspx/ObterListaBundles"), true);
  assert.equal(isAllowedServerFetchUrl("https://portal.slabware.com/FullInventory.aspx/DetalheBundleNovo"), true);
  assert.equal(isAllowedServerFetchUrl("https://portal.slabware.com/unrelated"), false);
  assert.equal(isAllowedServerFetchUrl("https://evilslabware.com/FullInventory.aspx"), false);
  assert.equal(isAllowedServerFetchUrl("https://evil.example/collect"), false);
  let called = 0;
  const guarded = createGuardedFetch(async () => {
    called += 1;
    return new Response(null, { status: 302, headers: { location: "https://evil.example/" } });
  });
  await assert.rejects(guarded("https://api.stripe.com/v1/account"), /redirects are blocked/);
  assert.equal(called, 1);

  const guardedSlabware = createGuardedFetch(async () => new Response(null, { status: 200 }));
  await guardedSlabware("https://portal.slabware.com/FullInventory.aspx/ObterListaBundles", { method: "POST" });
  await assert.rejects(
    guardedSlabware("https://portal.slabware.com/FullInventory.aspx/ObterListaBundles"),
    /method allowlist/,
  );
  await assert.rejects(
    guardedSlabware("https://portal.slabware.com/FullInventory.aspx?redirect=https://example.com"),
    /host allowlist/,
  );
});

test("browser origin policy allows same-origin and exact configured origins only", () => {
  const allowed = parseAllowedBrowserOrigins("https://client.example");
  assert.equal(isAllowedBrowserOrigin("https://client.example", "cross-site", allowed), true);
  assert.equal(isAllowedBrowserOrigin("https://evil.example", "cross-site", allowed), false);
  assert.equal(isAllowedBrowserOrigin("https://app.example", "same-origin", allowed), true);
  assert.equal(isAllowedBrowserOrigin("https://app.example", null, allowed, "https://app.example"), true);
  assert.equal(shouldBlockBrowserRequest("POST", "https://evil.example", "cross-site", allowed), true);
  assert.equal(shouldBlockBrowserRequest("POST", null, null, allowed), false);
});

test("public URL redirects reject private targets and HTTPS downgrades", () => {
  const source = new URL("https://inventory.example/start");
  assert.throws(() => resolveSafePublicRedirect(source, "http://127.0.0.1/admin"), /blocked destination/);
  assert.throws(() => resolveSafePublicRedirect(source, "https://169.254.169.254/latest/meta-data"), /blocked destination/);
  assert.equal(resolveSafePublicRedirect(source, "../inventory").href, "https://inventory.example/inventory");
});

test("dynamic fetch rejects a loopback URL before opening a socket", async () => {
  await assert.rejects(fetchPublicText("http://127.0.0.1:8080/admin"), /public HTTP\(S\) website/);
});
