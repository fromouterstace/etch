import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import {
  db,
  platformAdminAuditEventsTable,
  platformAdminRolesTable,
  platformAnnouncementsTable,
  platformFeatureFlagsTable,
  platformJobRunsTable,
  platformQuotaOverridesTable,
  platformRateLimitWindowsTable,
  tenantFeatureFlagOverridesTable,
  userActivityEventsTable,
} from "@workspace/db";
import app from "../app.js";
import { computeRolloutBucket, evaluateFeatureFlag } from "../lib/platformOperations.js";
import { SUPER_ADMIN_EMAIL } from "../lib/superAdmin.js";
import { createTestOrganization, createTestSession } from "./helpers/test-auth.js";

describe("Platform Feature Flags — Pure Precedence, Rollout & Kill Switch", () => {
  it("forces any matching kill switch to disable the flag regardless of user enablement", () => {
    const result = evaluateFeatureFlag({
      flagKey: "ai_beta",
      userId: "u-1",
      organizationId: 10,
      rules: [
        { flagKey: "ai_beta", scopeType: "global", organizationId: null, userId: null, enabled: true, killSwitch: true, rolloutPercent: 100 },
        { flagKey: "ai_beta", scopeType: "user", organizationId: null, userId: "u-1", enabled: true, killSwitch: false, rolloutPercent: 100 },
      ],
    });
    assert.equal(result.enabled, false);
    assert.equal(result.reason, "kill_switch");
  });

  it("applies user rule over organization rule over global rule", () => {
    const rules = [
      { flagKey: "new_nav", scopeType: "global" as const, organizationId: null, userId: null, enabled: false, killSwitch: false, rolloutPercent: 100 },
      { flagKey: "new_nav", scopeType: "organization" as const, organizationId: 5, userId: null, enabled: true, killSwitch: false, rolloutPercent: 100 },
      { flagKey: "new_nav", scopeType: "user" as const, organizationId: null, userId: "u-override", enabled: false, killSwitch: false, rolloutPercent: 100 },
    ];
    assert.equal(evaluateFeatureFlag({ flagKey: "new_nav", organizationId: 5, userId: "u-regular", rules }).enabled, true);
    assert.equal(evaluateFeatureFlag({ flagKey: "new_nav", organizationId: 5, userId: "u-override", rules }).enabled, false);
  });

  it("evaluates gradual rollouts deterministically from the SHA-256 subject bucket", () => {
    const bucket = computeRolloutBucket("gradual_feature", "user-42");
    const included = evaluateFeatureFlag({
      flagKey: "gradual_feature",
      userId: "user-42",
      rules: [{ flagKey: "gradual_feature", scopeType: "global", organizationId: null, userId: null, enabled: true, killSwitch: false, rolloutPercent: bucket + 1 }],
    });
    const excluded = evaluateFeatureFlag({
      flagKey: "gradual_feature",
      userId: "user-42",
      rules: [{ flagKey: "gradual_feature", scopeType: "global", organizationId: null, userId: null, enabled: true, killSwitch: false, rolloutPercent: bucket }],
    });
    assert.equal(included.enabled, true);
    assert.equal(excluded.enabled, false);
    assert.equal(excluded.reason, "rollout_excluded");
  });
});

describe("Platform Product Controls & Operations — API Safeguards", () => {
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

  it("enforces roles, required reasons, flags, quota/rate overrides, announcements, metrics, jobs, and health", async () => {
    const { org, cleanup } = await createTestOrganization("Ops Controls Stone");
    const master = await createTestSession({ organizationId: 1 });
    const support = await createTestSession({ organizationId: org.id });
    const reason = `Ops task test ${org.id}`;
    await db.insert(platformAdminRolesTable).values([
      { userId: master.userId, email: `${master.userId}@example.test`, role: "master_admin", assignedBy: SUPER_ADMIN_EMAIL },
      { userId: support.userId, email: `${support.userId}@example.test`, role: "support", assignedBy: SUPER_ADMIN_EMAIL },
    ]);
    const masterJson = { ...master.headers, "Content-Type": "application/json" };
    const supportJson = { ...support.headers, "Content-Type": "application/json" };
    const createdFlagIds: number[] = [];
    const createdAnnouncementIds: number[] = [];
    const createdJobIds: number[] = [];

    try {
      // Missing reason rejected
      const noReason = await fetch(`${baseUrl}/api/super-admin/operations/health`, { headers: master.headers });
      assert.equal(noReason.status, 400);

      // Support role can read health/metrics but cannot mutate flags
      const supportHealth = await fetch(`${baseUrl}/api/super-admin/operations/health?reason=${encodeURIComponent(reason)}`, { headers: support.headers });
      assert.equal(supportHealth.status, 200);
      const healthBody = (await supportHealth.json()) as {
        app: { status: string };
        database: { status: string };
        lastDeploy: { status: string; timestamp: string | null };
        lastMigration: { status: string; timestamp: string | null };
      };
      assert.equal(healthBody.app.status, "ok");
      assert.equal(healthBody.database.status, "ok");
      assert.ok(["known", "unknown"].includes(healthBody.lastDeploy.status));
      assert.ok(["known", "unknown"].includes(healthBody.lastMigration.status));

      const supportDatabaseRole = await fetch(
        `${baseUrl}/api/super-admin/operations/database-role?reason=${encodeURIComponent(reason)}`,
        { headers: support.headers },
      );
      assert.equal(supportDatabaseRole.status, 403);

      const masterDatabaseRole = await fetch(
        `${baseUrl}/api/super-admin/operations/database-role?reason=${encodeURIComponent(reason)}`,
        { headers: master.headers },
      );
      assert.equal(masterDatabaseRole.status, 200);
      const roleBody = (await masterDatabaseRole.json()) as {
        role: string;
        isSuperuser: boolean;
        bypassesRls: boolean;
        checkedAt: string;
      };
      assert.ok(roleBody.role.length > 0);
      assert.equal(typeof roleBody.isSuperuser, "boolean");
      assert.equal(typeof roleBody.bypassesRls, "boolean");
      assert.ok(Number.isFinite(Date.parse(roleBody.checkedAt)));

      const supportWriteFlag = await fetch(`${baseUrl}/api/super-admin/operations/feature-flags`, {
        method: "PUT",
        headers: supportJson,
        body: JSON.stringify({ flagKey: `beta_${org.id}`, scopeType: "global", enabled: true, rolloutPercent: 50, reason }),
      });
      assert.equal(supportWriteFlag.status, 403);

      // Master admin creates org flag and evaluates it
      const savedFlagRes = await fetch(`${baseUrl}/api/super-admin/operations/feature-flags`, {
        method: "PUT",
        headers: masterJson,
        body: JSON.stringify({
          flagKey: `beta_${org.id}`,
          scopeType: "organization",
          organizationId: org.id,
          enabled: true,
          killSwitch: false,
          rolloutPercent: 100,
          reason,
        }),
      });
      assert.equal(savedFlagRes.status, 200);
      const savedFlag = (await savedFlagRes.json()) as { flag: { id: number } };
      createdFlagIds.push(savedFlag.flag.id);

      const evalRes = await fetch(
        `${baseUrl}/api/super-admin/operations/feature-flags/evaluate?flagKey=${encodeURIComponent(`beta_${org.id}`)}&organizationId=${org.id}&reason=${encodeURIComponent(reason)}`,
        { headers: master.headers },
      );
      assert.equal(evalRes.status, 200);
      assert.equal(((await evalRes.json()) as { enabled: boolean }).enabled, true);

      // Quota & rate-limit override: 1 req/min returns 429 on second operational request
      const overrideRes = await fetch(`${baseUrl}/api/super-admin/operations/quota-overrides/${org.id}`, {
        method: "PUT",
        headers: masterJson,
        body: JSON.stringify({ maxSeats: 42, requestsPerMinute: 1, reason }),
      });
      assert.equal(overrideRes.status, 200);

      const firstTenantReq = await fetch(`${baseUrl}/api/billing/usage`, { headers: support.headers });
      assert.equal(firstTenantReq.status, 200);
      const usageBody = (await firstTenantReq.json()) as { limits: { maxSeats: number } };
      assert.equal(usageBody.limits.maxSeats, 42);

      const secondTenantReq = await fetch(`${baseUrl}/api/billing/usage`, { headers: support.headers });
      assert.equal(secondTenantReq.status, 429);

      // Announcement lifecycle + public active endpoint
      const annRes = await fetch(`${baseUrl}/api/super-admin/operations/announcements`, {
        method: "POST",
        headers: masterJson,
        body: JSON.stringify({
          title: `Maintenance ${org.id}`,
          message: "Scheduled maintenance tonight at 11pm CT.",
          severity: "warning",
          active: true,
          reason,
        }),
      });
      assert.equal(annRes.status, 201);
      const createdAnn = (await annRes.json()) as { announcement: { id: number } };
      createdAnnouncementIds.push(createdAnn.announcement.id);

      const activeAnnRes = await fetch(`${baseUrl}/api/announcements/active`);
      assert.equal(activeAnnRes.status, 200);
      const activeAnn = (await activeAnnRes.json()) as { announcements: Array<{ id: number }> };
      assert.ok(activeAnn.announcements.some((a) => a.id === createdAnn.announcement.id));

      // Operational metrics endpoint returns structured time range
      const metricsRes = await fetch(`${baseUrl}/api/super-admin/operations/metrics?range=7d&reason=${encodeURIComponent(reason)}`, { headers: master.headers });
      assert.equal(metricsRes.status, 200);
      const metricsBody = (await metricsRes.json()) as { rangeDays: number; signups: { organizations: number }; errors: { total5xxInRange: number } };
      assert.equal(metricsBody.rangeDays, 7);
      assert.ok(metricsBody.signups.organizations >= 1);
      assert.equal(typeof metricsBody.errors.total5xxInRange, "number");

      // Safe-retry constraint: unsafe failed job is rejected with 409; safe failed job retries cleanly
      const [unsafeRun] = await db.insert(platformJobRunsTable).values({
        jobKey: "stripe_backfill_sync",
        status: "failed",
        safeRetry: false,
        attempts: 1,
        initiatedBy: "test",
        errorSummary: "Simulated failure",
      }).returning({ id: platformJobRunsTable.id });
      createdJobIds.push(unsafeRun!.id);

      const unsafeRetry = await fetch(`${baseUrl}/api/super-admin/operations/jobs/${unsafeRun!.id}/retry`, {
        method: "POST",
        headers: masterJson,
        body: JSON.stringify({ reason }),
      });
      assert.equal(unsafeRetry.status, 409);

      const [safeRun] = await db.insert(platformJobRunsTable).values({
        jobKey: "invoice_refund_window_sweep",
        status: "failed",
        safeRetry: true,
        attempts: 1,
        initiatedBy: "test",
        errorSummary: "Simulated transient DB error",
      }).returning({ id: platformJobRunsTable.id });
      createdJobIds.push(safeRun!.id);

      const safeRetry = await fetch(`${baseUrl}/api/super-admin/operations/jobs/${safeRun!.id}/retry`, {
        method: "POST",
        headers: masterJson,
        body: JSON.stringify({ reason }),
      });
      assert.equal(safeRetry.status, 200);
      const retriedBody = (await safeRetry.json()) as { run: { id: number; status: string } };
      createdJobIds.push(retriedBody.run.id);
      assert.equal(retriedBody.run.status, "succeeded");

      // Pricing endpoint guardrails: support can read, cannot update; invalid payload returns 400
      const pricingListRes = await fetch(
        `${baseUrl}/api/super-admin/operations/pricing?reason=${encodeURIComponent(reason)}`,
        { headers: support.headers },
      );
      assert.equal(pricingListRes.status, 200);
      const pricingBody = (await pricingListRes.json()) as { plans: unknown[]; liveStripeConnected: boolean };
      assert.ok(Array.isArray(pricingBody.plans));
      assert.equal(typeof pricingBody.liveStripeConnected, "boolean");

      const supportPricingWrite = await fetch(`${baseUrl}/api/super-admin/operations/pricing/update`, {
        method: "POST",
        headers: supportJson,
        body: JSON.stringify({ productId: "prod_test", unitAmountCents: 9900, currency: "usd", interval: "month", reason }),
      });
      assert.equal(supportPricingWrite.status, 403);

      const invalidPricingWrite = await fetch(`${baseUrl}/api/super-admin/operations/pricing/update`, {
        method: "POST",
        headers: masterJson,
        body: JSON.stringify({ productId: "prod_test", unitAmountCents: -10, currency: "usd", interval: "month", reason }),
      });
      assert.equal(invalidPricingWrite.status, 400);

      // Verify audit trail recorded all mutations with the required reason
      const audit = await db.select().from(platformAdminAuditEventsTable).where(eq(platformAdminAuditEventsTable.reason, reason));
      const actions = audit.map((e) => e.action);
      assert.ok(actions.includes("ops.feature_flag_upsert"));
      assert.ok(actions.includes("ops.quota_override_upsert"));
      assert.ok(actions.includes("ops.announcement_create"));
      assert.ok(actions.includes("ops.job_retry"));
    } finally {
      for (const id of createdFlagIds) {
        await db.delete(platformFeatureFlagsTable).where(eq(platformFeatureFlagsTable.id, id));
        await db.delete(tenantFeatureFlagOverridesTable).where(eq(tenantFeatureFlagOverridesTable.id, id));
      }
      for (const id of createdAnnouncementIds) await db.delete(platformAnnouncementsTable).where(eq(platformAnnouncementsTable.id, id));
      for (const id of createdJobIds) await db.delete(platformJobRunsTable).where(eq(platformJobRunsTable.id, id));
      await db.delete(platformRateLimitWindowsTable).where(eq(platformRateLimitWindowsTable.organizationId, org.id));
      await db.delete(platformQuotaOverridesTable).where(eq(platformQuotaOverridesTable.organizationId, org.id));
      await db.delete(platformAdminAuditEventsTable).where(eq(platformAdminAuditEventsTable.reason, reason));
      await db.delete(platformAdminRolesTable).where(eq(platformAdminRolesTable.userId, master.userId));
      await db.delete(platformAdminRolesTable).where(eq(platformAdminRolesTable.userId, support.userId));
      await master.cleanup();
      await support.cleanup();
      await cleanup();
    }

    // Zero leaked synthetic test data after cleanup
    const leakedActivity = await db
      .select()
      .from(userActivityEventsTable)
      .where(eq(userActivityEventsTable.userId, support.userId));
    assert.equal(leakedActivity.length, 0);
  });
});
