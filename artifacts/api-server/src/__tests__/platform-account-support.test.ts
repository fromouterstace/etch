import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import {
  db,
  organizationMembershipsTable,
  platformAdminAccountControlsTable,
  platformAdminAuditEventsTable,
  platformAdminImpersonationSessionsTable,
  platformAdminRolesTable,
} from "@workspace/db";
import app from "../app.js";
import { createTestOrganization, createTestSession } from "./helpers/test-auth.js";

const REASON = "Support request for account review";

async function assignRole(userId: string, email: string, role: "master_admin" | "support") {
  await db.insert(platformAdminRolesTable).values({ userId, email, role, assignedBy: "test" });
}

async function postJson(baseUrl: string, path: string, cookie: string, body: unknown) {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Platform account support actions", () => {
  let server: Server;
  let baseUrl = "";

  before(async () => {
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  });

  it("provides read-only impersonation with an audited start and end", async () => {
    const admin = await createTestSession({ skipMembership: true });
    const target = await createTestSession();
    await assignRole(admin.userId, `${admin.userId}@example.test`, "support");
    try {
      const started = await postJson(baseUrl, "/api/super-admin/impersonation/start", admin.cookieHeader, {
        targetUserId: target.userId, targetOrganizationId: target.organizationId, reason: REASON,
      });
      assert.equal(started.status, 201);
      const current = await fetch(`${baseUrl}/api/auth/user`, { headers: admin.headers });
      const viewed = await current.json() as { user: { id: string }; supportImpersonation: { actorUserId: string; targetUserId: string } };
      assert.equal(viewed.user.id, target.userId);
      assert.equal(viewed.supportImpersonation.actorUserId, admin.userId);
      assert.equal(viewed.supportImpersonation.targetUserId, target.userId);
      const blocked = await postJson(baseUrl, "/api/auth/switch-organization", admin.cookieHeader, {});
      assert.equal(blocked.status, 403);
      const ended = await postJson(baseUrl, "/api/super-admin/impersonation/stop", admin.cookieHeader, { reason: REASON });
      assert.equal(ended.status, 200);
      const restored = await (await fetch(`${baseUrl}/api/auth/user`, { headers: admin.headers })).json() as { user: { id: string }; supportImpersonation: null };
      assert.equal(restored.user.id, admin.userId);
      assert.equal(restored.supportImpersonation, null);
      const events = await db.select().from(platformAdminAuditEventsTable).where(eq(platformAdminAuditEventsTable.actorId, admin.userId));
      assert.ok(events.some((event) => event.action === "impersonation.start" && event.reason === REASON));
      assert.ok(events.some((event) => event.action === "impersonation.end" && event.reason === REASON));
    } finally {
      await admin.cleanup();
      await target.cleanup();
    }
  });

  it("ends and audits an active view when target access is suspended", async () => {
    const support = await createTestSession({ skipMembership: true });
    const master = await createTestSession({ skipMembership: true });
    const target = await createTestSession();
    await assignRole(support.userId, `${support.userId}@example.test`, "support");
    await assignRole(master.userId, `${master.userId}@example.test`, "master_admin");
    try {
      const started = await postJson(baseUrl, "/api/super-admin/impersonation/start", support.cookieHeader, {
        targetUserId: target.userId, targetOrganizationId: target.organizationId, reason: REASON,
      });
      assert.equal(started.status, 201);
      const suspended = await postJson(baseUrl, `/api/super-admin/accounts/${target.userId}/status`, master.cookieHeader, {
        status: "suspended", reason: REASON,
      });
      assert.equal(suspended.status, 200);
      const restored = await (await fetch(`${baseUrl}/api/auth/user`, { headers: support.headers })).json() as { user: { id: string }; supportImpersonation: null };
      assert.equal(restored.user.id, support.userId);
      assert.equal(restored.supportImpersonation, null);
      const rows = await db.select().from(platformAdminImpersonationSessionsTable).where(eq(platformAdminImpersonationSessionsTable.actorUserId, support.userId));
      assert.ok(rows.some((row) => row.targetUserId === target.userId && row.endedAt != null && row.endedReason === REASON));
    } finally {
      await support.cleanup();
      await master.cleanup();
      await target.cleanup();
    }
  });

  it("lets support suspend, unlock, verify, and revoke user sessions", async () => {
    const admin = await createTestSession({ skipMembership: true });
    const target = await createTestSession();
    await assignRole(admin.userId, `${admin.userId}@example.test`, "support");
    try {
      const suspended = await postJson(baseUrl, `/api/super-admin/accounts/${target.userId}/status`, admin.cookieHeader, { status: "suspended", reason: REASON });
      assert.equal(suspended.status, 200);
      assert.equal((await (await fetch(`${baseUrl}/api/auth/user`, { headers: target.headers })).json() as { user: unknown }).user, null);
      assert.equal((await postJson(baseUrl, `/api/super-admin/accounts/${target.userId}/unlock`, admin.cookieHeader, { reason: REASON })).status, 200);
      const deniedBan = await postJson(baseUrl, `/api/super-admin/accounts/${target.userId}/status`, admin.cookieHeader, { status: "banned", reason: REASON });
      assert.equal(deniedBan.status, 403);
      const verified = await postJson(baseUrl, `/api/super-admin/accounts/${target.userId}/email-verification`, admin.cookieHeader, { verified: true, reason: REASON });
      assert.equal(verified.status, 200);
      const control = await db.select().from(platformAdminAccountControlsTable).where(eq(platformAdminAccountControlsTable.userId, target.userId));
      assert.ok(control[0]?.emailVerifiedOverrideAt);
      assert.equal(control[0]?.status, "active");
      const secondSession = await createTestSession({ skipMembership: true });
      try {
        const reauth = await postJson(baseUrl, `/api/super-admin/accounts/${secondSession.userId}/reauthenticate`, admin.cookieHeader, { reason: REASON });
        assert.equal(reauth.status, 200);
        assert.equal((await (await fetch(`${baseUrl}/api/auth/user`, { headers: secondSession.headers })).json() as { user: unknown }).user, null);
      } finally {
        await secondSession.cleanup();
      }
    } finally {
      await admin.cleanup();
      await target.cleanup();
    }
  });

  it("soft-deletes accounts and restores them inside the 30-day window", async () => {
    const admin = await createTestSession({ skipMembership: true });
    const target = await createTestSession();
    await assignRole(admin.userId, `${admin.userId}@example.test`, "master_admin");
    try {
      const deleted = await postJson(baseUrl, `/api/super-admin/accounts/${target.userId}/delete`, admin.cookieHeader, {
        confirmEmail: `${target.userId}@example.test`, reason: REASON,
      });
      assert.equal(deleted.status, 200);
      const control = await db.select().from(platformAdminAccountControlsTable).where(eq(platformAdminAccountControlsTable.userId, target.userId));
      assert.equal(control[0]?.status, "deleted");
      assert.ok(control[0]?.recoverUntil && control[0].recoverUntil > new Date());
      assert.equal((await postJson(baseUrl, `/api/super-admin/accounts/${target.userId}/restore`, admin.cookieHeader, { reason: REASON })).status, 200);
      const restored = await db.select().from(platformAdminAccountControlsTable).where(eq(platformAdminAccountControlsTable.userId, target.userId));
      assert.equal(restored[0]?.status, "active");
      assert.equal(restored[0]?.recoverUntil, null);
    } finally {
      await admin.cleanup();
      await target.cleanup();
    }
  });

  it("merges memberships only after preview and supports safe recovery", async () => {
    const admin = await createTestSession({ skipMembership: true });
    const sourceOrg = await createTestOrganization("Merge source");
    const targetOrg = await createTestOrganization("Merge target");
    const source = await createTestSession({ organizationId: sourceOrg.org.id });
    const target = await createTestSession({ organizationId: targetOrg.org.id });
    await assignRole(admin.userId, `${admin.userId}@example.test`, "master_admin");
    try {
      const preview = await postJson(baseUrl, `/api/super-admin/accounts/${source.userId}/merge-preview`, admin.cookieHeader, {
        targetUserId: target.userId, reason: REASON,
      });
      const previewData = await preview.json() as { canMerge: boolean; confirmationPhrase: string };
      assert.equal(preview.status, 200);
      assert.equal(previewData.canMerge, true);
      const merged = await postJson(baseUrl, `/api/super-admin/accounts/${source.userId}/merge`, admin.cookieHeader, {
        targetUserId: target.userId, confirmationPhrase: previewData.confirmationPhrase, reason: REASON,
      });
      assert.equal(merged.status, 200);
      assert.equal((await db.select().from(organizationMembershipsTable).where(eq(organizationMembershipsTable.userId, source.userId))).length, 0);
      assert.equal((await postJson(baseUrl, `/api/super-admin/accounts/${source.userId}/restore`, admin.cookieHeader, { reason: REASON })).status, 200);
      assert.equal((await db.select().from(organizationMembershipsTable).where(eq(organizationMembershipsTable.userId, source.userId))).length, 1);
    } finally {
      await admin.cleanup();
      await source.cleanup();
      await target.cleanup();
      await sourceOrg.cleanup();
      await targetOrg.cleanup();
    }
  });
});
