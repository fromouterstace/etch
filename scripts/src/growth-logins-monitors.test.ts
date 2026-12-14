import assert from "node:assert/strict";
import test from "node:test";
import {
  buildNewSignupsAlertPayload,
  diffNewOrganizations,
  diffNewUsers,
  inferAuthProvider,
} from "./new-signups-monitor-core.js";
import {
  buildLoginActivityPayload,
  detectProviderFromUserId,
  diffSessionLoginsAndLogouts,
  mapHttpAuthEvents,
} from "./logins-monitor-core.js";

test("diffNewUsers and diffNewOrganizations detect newly added records only", () => {
  const users = diffNewUsers(new Set(["u1"]), [
    { id: "u1", email: "old@tcf.com", firstName: "Old", lastName: "User", createdAt: "2026-12-13T00:00:00Z" },
    { id: "google:999", email: "new@tcf.com", firstName: "New", lastName: "User", createdAt: "2026-12-14T00:00:00Z" },
  ]);
  const orgs = diffNewOrganizations(new Set([1]), [
    { id: 1, name: "TCF", slug: "tcf", planTier: "enterprise", status: "active", ownerEmailDomain: "tcf.com", createdAt: "2026-12-13T00:00:00Z" },
    { id: 2, name: "Granite Co", slug: "granite-co", planTier: "trial", status: "active", ownerEmailDomain: "granite.co", createdAt: "2026-12-14T00:00:00Z" },
  ]);
  assert.equal(users.length, 1);
  assert.equal(orgs.length, 1);
  assert.equal(inferAuthProvider(users[0].id), "Google");
});

test("buildNewSignupsAlertPayload includes running user and organization counts", () => {
  const payload = buildNewSignupsAlertPayload(
    [{ id: "microsoft:42", email: "a@stone.io", firstName: "Ada", lastName: "L", createdAt: "2026-12-14T00:00:00Z" }],
    [{ id: 7, name: "Stone IO", slug: "stone-io", planTier: "trial", status: "active", ownerEmailDomain: "stone.io", createdAt: "2026-12-14T00:00:00Z" }],
    { sessionNewUsers: 3, sessionNewOrgs: 2, totalUsers: 35, totalOrgs: 18, todayUsers: 4, todayOrgs: 2 },
    { environment: "production", host: "etch.rocks", nowIso: "2026-12-14T00:00:00Z" },
  );
  assert.match(payload.embeds[0].title, /\+1 Org & \+1 User/);
  assert.match(payload.embeds[0].fields[0].value, /35.*total.*\+3.*since start/);
  assert.match(payload.embeds[0].fields[1].value, /18.*total.*\+2.*since start/);
});

test("diffSessionLoginsAndLogouts detects new logins and ended sessions", () => {
  const prev = new Map([
    ["sid-old", { sid: "sid-old", userId: "google:1", email: "a@tcf.com", name: "Alice", expireIso: "2026-12-15T00:00:00Z" }],
  ]);
  const curr = new Map([
    ["sid-new", { sid: "sid-new", userId: "microsoft:2", email: "b@tcf.com", name: "Bob", expireIso: "2026-12-15T00:00:00Z" }],
  ]);
  const events = diffSessionLoginsAndLogouts(prev, curr);
  assert.equal(events.length, 2);
  assert.equal(events[0].kind, "login");
  assert.equal(events[0].provider, "Microsoft");
  assert.equal(events[1].kind, "logout");
  assert.equal(events[1].provider, "Google");
});

test("mapHttpAuthEvents and buildLoginActivityPayload format login/logout embeds cleanly", () => {
  const mapped = mapHttpAuthEvents([
    { ts: "2026-12-14T00:00:00Z", kind: "login", ip: "203.0.113.10", path: "/api/auth/google/callback", email: "stacy@tcf.com" },
  ]);
  assert.equal(detectProviderFromUserId("", "/api/auth/google/callback"), "Google");
  const payload = buildLoginActivityPayload(mapped, 5, {
    environment: "production",
    host: "etch.rocks",
    nowIso: "2026-12-14T00:00:00Z",
  });
  assert.equal(payload.username, "etch. Logins Monitor");
  assert.match(payload.embeds[0].title, /1 Login/);
  assert.match(payload.embeds[0].description, /203\.0\.113\.10/);
});
