import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import {
  db,
  organizationsTable,
  platformAdminAuditEventsTable,
  platformAdminRolesTable,
  salesQuotesTable,
  superAdminSeoAuditsTable,
  userActivityEventsTable,
  usersTable,
} from "@workspace/db";
import app from "../app.js";
import { analyzeHtmlForSeoAeoGeo } from "../lib/seoAeoGeoAudit.js";
import {
  computeActiveUserMetrics,
  isAbandonedCart,
  isMasterAdminIdentity,
  isSyntheticTestUserId,
  SUPER_ADMIN_EMAIL,
} from "../lib/superAdmin.js";
import {
  createTestOrganization,
  createTestSession,
} from "./helpers/test-auth.js";

const NOW = new Date("2026-12-11T15:00:00Z");
const ADMIN_REASON = "Support case 12345";

describe("Super-Admin Analytics — Pure DAU/WAU/MAU & Abandoned Carts", () => {
  it("recognizes only the replacement master-admin email as the root identity", () => {
    assert.equal(SUPER_ADMIN_EMAIL, "etch.rocks.admin@gmail.com");
    assert.equal(isMasterAdminIdentity("ETCH.ROCKS.ADMIN@GMAIL.COM"), true);
    assert.equal(isMasterAdminIdentity("etch.rocks@gmail.com"), false);
  });

  it("computes overall and per-organization DAU, WAU, and MAU across 1d, 7d, and 30d windows", () => {
    const metrics = computeActiveUserMetrics(
      [
        { organizationId: 1, userId: "u1", activityDate: "2026-12-11" }, // today (DAU/WAU/MAU)
        { organizationId: 1, userId: "u2", activityDate: "2026-12-08" }, // 3d ago (WAU/MAU)
        { organizationId: 2, userId: "u1", activityDate: "2026-12-11" }, // same user in org 2
        { organizationId: 2, userId: "u3", activityDate: "2026-11-20" }, // 21d ago (MAU only)
        { organizationId: 2, userId: "u4", activityDate: "2026-10-01" }, // >30d ago (excluded)
      ],
      NOW,
    );

    assert.deepEqual(metrics.overall, { dau: 1, wau: 2, mau: 3 });
    assert.deepEqual(metrics.byOrganization.get(1), { dau: 1, wau: 2, mau: 2 });
    assert.deepEqual(metrics.byOrganization.get(2), { dau: 1, wau: 1, mau: 2 });
  });

  it("excludes synthetic test users from activity metrics", () => {
    const metrics = computeActiveUserMetrics(
      [
        { organizationId: 1, userId: "real-user-1", activityDate: "2026-12-11" },
        { organizationId: 1, userId: "test-user-fixture", activityDate: "2026-12-11" },
      ],
      NOW,
    );
    assert.equal(isSyntheticTestUserId("test-user-fixture"), true);
    assert.deepEqual(metrics.overall, { dau: 1, wau: 1, mau: 1 });
  });

  it("identifies open unpaid quotes older than 24h as abandoned carts and excludes paid/cancelled/fresh quotes", () => {
    const oldDate = new Date("2026-12-09T12:00:00Z");
    const freshDate = new Date("2026-12-11T10:00:00Z");

    assert.equal(
      isAbandonedCart({ status: 1, stage: 1, paidAt: null, cancelledAt: null, createdAt: oldDate }, NOW),
      true,
    );
    assert.equal(
      isAbandonedCart({ status: 1, stage: 1, paidAt: null, cancelledAt: null, createdAt: freshDate }, NOW),
      false,
    );
    assert.equal(
      isAbandonedCart({ status: 1, stage: 5, paidAt: oldDate, cancelledAt: null, createdAt: oldDate }, NOW),
      false,
    );
  });

  it("scores SEO, AEO, and GEO checks deterministically from HTML and site probes", () => {
    const html = `<!doctype html><html><head>
      <title>Texas Counter Fitters — Natural Stone Slab Showroom</title>
      <meta name="description" content="Browse live quartzite, marble, and granite slabs available for immediate hold in our showroom." />
      <link rel="canonical" href="https://example.com/showroom/tcf" />
      <meta property="og:title" content="TCF Showroom" />
      <meta property="og:description" content="Live stone slabs" />
      <script type="application/ld+json">{"@type":"LocalBusiness","name":"Texas Counter Fitters"}</script>
    </head><body><main><h1>Live Stone Inventory</h1><h2>How do slab holds work?</h2><p>${"stone ".repeat(130)}</p></main></body></html>`;

    const result = analyzeHtmlForSeoAeoGeo(html, {
      hasRobotsTxt: true,
      hasSitemapXml: true,
      hasLlmsTxt: true,
      httpStatus: 200,
    });
    assert.equal(result.seoScore, 100);
    assert.equal(result.aeoScore, 100);
    assert.equal(result.geoScore, 100);
  });
});

describe("Super-Admin Console — Auth Guard, Overview, Suspend, Export & Delete", () => {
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

  it("enforces role access, reasons, and appends audit events for admin actions", async () => {
    const { org: targetOrg, cleanup: cleanupTarget } = await createTestOrganization("Delinquent Stone");
    const { org: pendingOrg, cleanup: cleanupPending } = await createTestOrganization("Incomplete Signup");
    await db
      .update(organizationsTable)
      .set({ onboardingComplete: false })
      .where(eq(organizationsTable.id, pendingOrg.id));
    const normalSession = await createTestSession({ organizationId: targetOrg.id, role: "owner" });
    const superSession = await createTestSession({ organizationId: 1, role: "owner" });

    // The old boolean must not grant access; platform roles are the authorization source.
    await db
      .update(usersTable)
      .set({ isSuperAdmin: true })
      .where(eq(usersTable.id, superSession.userId));
    await db.insert(platformAdminRolesTable).values({
      userId: superSession.userId,
      email: `${superSession.userId}@example.test`,
      role: "master_admin",
      assignedBy: SUPER_ADMIN_EMAIL,
    });
    await db
      .update(usersTable)
      .set({ isSuperAdmin: true })
      .where(eq(usersTable.id, normalSession.userId));

    // Seed 1 today activity + 1 abandoned cart (>24h old) on targetOrg
    const today = new Date().toISOString().slice(0, 10);
    await db.insert(userActivityEventsTable).values({
      organizationId: targetOrg.id,
      userId: normalSession.userId,
      activityDate: today,
    });
    await db.insert(salesQuotesTable).values({
      organizationId: targetOrg.id,
      quoteCode: `ABANDON-${targetOrg.id}`,
      clientName: "Stalled Buyer",
      employeeInitials: "SB",
      salesRepUserId: "SALES_SB_REP",
      stage: 1,
      subtotal: 4200,
      discountTotal: 0,
      totalAmount: 4200,
      status: 1,
      createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000),
    });

    try {
      // 1. Normal user receives 403
      const forbidden = await fetch(`${baseUrl}/api/super-admin/overview`, {
        headers: normalSession.headers,
      });
      assert.equal(forbidden.status, 403);

      // 2. Super admin gets overview with DAU/WAU/MAU & abandoned carts
      const missingReason = await fetch(`${baseUrl}/api/super-admin/overview`, {
        headers: superSession.headers,
      });
      assert.equal(missingReason.status, 400);

      const overviewRes = await fetch(`${baseUrl}/api/super-admin/overview?reason=${encodeURIComponent(ADMIN_REASON)}`, {
        headers: superSession.headers,
      });
      assert.equal(overviewRes.status, 200);
      const overview = (await overviewRes.json()) as {
        summary: { dau: number; abandonedCartsCount: number; incompleteOrganizations: number };
        organizations: Array<{ id: number; dau: number; abandonedCartsCount: number; abandonedCartsValueUsd: number }>;
        incompleteSignups: Array<{
          id: number;
          slug: string;
          name: string;
          ownerEmail: string | null;
          ownerName: string | null;
        }>;
      };
      const row = overview.organizations.find((o) => o.id === targetOrg.id);
      assert.ok(row);
      assert.equal(row.dau, 0, "synthetic test-user activity must not count in operational metrics");
      assert.equal(row.abandonedCartsCount, 1);
      assert.equal(row.abandonedCartsValueUsd, 4200);
      assert.ok(!overview.organizations.some((o) => o.id === pendingOrg.id));
      const pendingRow = overview.incompleteSignups.find((org) => org.id === pendingOrg.id);
      assert.ok(pendingRow);
      assert.ok("ownerEmail" in pendingRow && "ownerName" in pendingRow);
      assert.ok(overview.summary.incompleteOrganizations >= 1);

      // 3. Suspend targetOrg
      const suspendRes = await fetch(`${baseUrl}/api/super-admin/organizations/${targetOrg.id}/status`, {
        method: "POST",
        headers: { ...superSession.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ status: "suspended", reason: ADMIN_REASON }),
      });
      assert.equal(suspendRes.status, 200);

      // 4. Export targetOrg data
      const exportRes = await fetch(`${baseUrl}/api/super-admin/organizations/${targetOrg.id}/export?reason=${encodeURIComponent(ADMIN_REASON)}`, {
        headers: superSession.headers,
      });
      assert.equal(exportRes.status, 200);
      const exported = (await exportRes.json()) as { organization: { id: number }; salesQuotes: unknown[] };
      assert.equal(exported.organization.id, targetOrg.id);
      assert.equal(exported.salesQuotes.length, 1);

      // 4.5. Reject a loopback SEO target instead of making the server fetch itself.
      const auditTarget = `${baseUrl}/api/healthz`;
      const auditsBefore = await db
        .select({ id: superAdminSeoAuditsTable.id })
        .from(superAdminSeoAuditsTable)
        .where(eq(superAdminSeoAuditsTable.targetUrl, auditTarget));
      const runAuditRes = await fetch(`${baseUrl}/api/super-admin/seo-audits/run`, {
        method: "POST",
        headers: { ...superSession.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: targetOrg.id, targetUrl: auditTarget, useClaude: false, reason: ADMIN_REASON }),
      });
      assert.equal(runAuditRes.status, 400);
      const auditError = (await runAuditRes.json()) as { error?: string };
      assert.match(auditError.error ?? "", /public website address/);
      const auditsAfter = await db
        .select({ id: superAdminSeoAuditsTable.id })
        .from(superAdminSeoAuditsTable)
        .where(eq(superAdminSeoAuditsTable.targetUrl, auditTarget));
      assert.equal(auditsAfter.length, auditsBefore.length, "blocked loopback targets must not be stored as audit results");
      // 5. Delete targetOrg with matching confirmSlug
      const deleteRes = await fetch(`${baseUrl}/api/super-admin/organizations/${targetOrg.id}`, {
        method: "DELETE",
        headers: { ...superSession.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ confirmSlug: targetOrg.slug, reason: ADMIN_REASON }),
      });
      assert.equal(deleteRes.status, 200);

      const remaining = await db
        .select({ id: organizationsTable.id })
        .from(organizationsTable)
        .where(eq(organizationsTable.id, targetOrg.id));
      assert.equal(remaining.length, 0);

      const auditEventsRes = await fetch(`${baseUrl}/api/super-admin/audit-events?reason=${encodeURIComponent(ADMIN_REASON)}&limit=100`, {
        headers: superSession.headers,
      });
      assert.equal(auditEventsRes.status, 200);
      const auditEvents = (await auditEventsRes.json()) as {
        events: Array<{ action: string; actorId: string; reason: string; targetId: string | null }>;
      };
      assert.ok(auditEvents.events.some((event) => event.action === "organization.status_change" && event.targetId === String(targetOrg.id)));
      assert.ok(auditEvents.events.some((event) => event.action === "organization.delete" && event.targetId === String(targetOrg.id)));
      assert.ok(auditEvents.events.every((event) => event.reason.length >= 5));
      const targetEvents = auditEvents.events.filter((event) => event.targetId === String(targetOrg.id));
      assert.ok(targetEvents.length >= 2);
      assert.ok(targetEvents.every((event) => event.actorId === superSession.userId));

      const immutableLogAttempt = await fetch(`${baseUrl}/api/super-admin/audit-events/1`, {
        method: "DELETE",
        headers: { ...superSession.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ reason: ADMIN_REASON }),
      });
      assert.equal(immutableLogAttempt.status, 404);
    } finally {
      for (const testOrg of [targetOrg, pendingOrg]) {
        const cleanupRes = await fetch(`${baseUrl}/api/super-admin/organizations/${testOrg.id}`, {
          method: "DELETE",
          headers: { ...superSession.headers, "Content-Type": "application/json" },
          body: JSON.stringify({ confirmSlug: testOrg.slug, reason: ADMIN_REASON }),
        });
        assert.ok([200, 404].includes(cleanupRes.status), `test organization cleanup returned HTTP ${cleanupRes.status}`);
      }
      await db.delete(platformAdminAuditEventsTable).where(eq(platformAdminAuditEventsTable.reason, ADMIN_REASON));
      await normalSession.cleanup();
      await superSession.cleanup();
      await cleanupTarget().catch(() => {});
      await cleanupPending().catch(() => {});
    }
  });

  it("lets support and read-only roles search accounts but denies their write actions", async () => {
    const { org, cleanup } = await createTestOrganization("Admin Lookup Stone");
    const support = await createTestSession({ organizationId: org.id });
    const reader = await createTestSession({ organizationId: org.id });
    const reason = `${ADMIN_REASON} ${support.userId}`;
    await db.insert(platformAdminRolesTable).values([
      { userId: support.userId, email: `${support.userId}@example.test`, role: "support", assignedBy: SUPER_ADMIN_EMAIL },
      { userId: reader.userId, email: `${reader.userId}@example.test`, role: "read_only", assignedBy: SUPER_ADMIN_EMAIL },
    ]);

    try {
      const search = await fetch(`${baseUrl}/api/super-admin/lookup?q=${encodeURIComponent(support.userId)}&reason=${encodeURIComponent(reason)}`, {
        headers: support.headers,
      });
      assert.equal(search.status, 200);
      const results = (await search.json()) as { users: Array<{ id: string; linkedAccounts: unknown[] }> };
      assert.equal(results.users[0]?.id, support.userId);
      assert.ok((results.users[0]?.linkedAccounts.length ?? 0) > 0);

      const orgSearch = await fetch(`${baseUrl}/api/super-admin/lookup?q=${org.id}&reason=${encodeURIComponent(reason)}`, {
        headers: support.headers,
      });
      assert.equal(orgSearch.status, 200);
      const orgResults = (await orgSearch.json()) as { organizations: Array<{ id: number }> };
      assert.ok(orgResults.organizations.some((result) => result.id === org.id));

      const domainSearch = await fetch(`${baseUrl}/api/super-admin/lookup?q=example.test&reason=${encodeURIComponent(reason)}`, {
        headers: support.headers,
      });
      assert.equal(domainSearch.status, 200);
      const domainResults = (await domainSearch.json()) as { users: Array<{ id: string }> };
      assert.ok(domainResults.users.some((result) => result.id === support.userId));

      const read = await fetch(`${baseUrl}/api/super-admin/overview?reason=${encodeURIComponent(reason)}`, {
        headers: reader.headers,
      });
      assert.equal(read.status, 200);
      const readOnlySearch = await fetch(`${baseUrl}/api/super-admin/lookup?q=${encodeURIComponent(reader.userId)}&reason=${encodeURIComponent(reason)}`, {
        headers: reader.headers,
      });
      assert.equal(readOnlySearch.status, 200);
      const readOnlyResults = (await readOnlySearch.json()) as { users: Array<{ id: string }> };
      assert.ok(readOnlyResults.users.some((result) => result.id === reader.userId));
      const deniedWrite = await fetch(`${baseUrl}/api/super-admin/organizations/${org.id}/status`, {
        method: "POST",
        headers: { ...reader.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ status: "suspended", reason }),
      });
      assert.equal(deniedWrite.status, 403);
    } finally {
      await db.delete(platformAdminAuditEventsTable).where(eq(platformAdminAuditEventsTable.reason, reason));
      await support.cleanup();
      await reader.cleanup();
      await cleanup();
    }
  });

  it("allows only master admins to change plans and extend trials, with required audit reasons", async () => {
    const { org, cleanup } = await createTestOrganization("Billing Controls Stone");
    const master = await createTestSession({ organizationId: 1 });
    const support = await createTestSession({ organizationId: org.id });
    const reason = `Billing test ${org.id}`;
    await db.insert(platformAdminRolesTable).values([
      { userId: master.userId, email: `${master.userId}@example.test`, role: "master_admin", assignedBy: SUPER_ADMIN_EMAIL },
      { userId: support.userId, email: `${support.userId}@example.test`, role: "support", assignedBy: SUPER_ADMIN_EMAIL },
    ]);
    const jsonHeaders = { ...master.headers, "Content-Type": "application/json" };

    try {
      const missingReason = await fetch(`${baseUrl}/api/super-admin/organization-billing?orgId=${org.id}`, { headers: master.headers });
      assert.equal(missingReason.status, 400);
      const billingRead = await fetch(`${baseUrl}/api/super-admin/organization-billing?orgId=${org.id}&reason=${encodeURIComponent(reason)}`, {
        headers: master.headers,
      });
      assert.equal(billingRead.status, 200);
      const denied = await fetch(`${baseUrl}/api/super-admin/organizations/${org.id}/plan`, {
        method: "POST",
        headers: { ...support.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ planTier: "pro", reason }),
      });
      assert.equal(denied.status, 403);
      const unconfirmedRefund = await fetch(`${baseUrl}/api/super-admin/organizations/${org.id}/refunds`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ invoiceId: "in_test_no_charge", reason }),
      });
      assert.equal(unconfirmedRefund.status, 400);
      const missingInvoice = await fetch(`${baseUrl}/api/super-admin/organizations/${org.id}/refunds`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ invoiceId: "in_test_no_charge", confirmation: "REFUND", reason }),
      });
      assert.equal(missingInvoice.status, 404);
      const extended = await fetch(`${baseUrl}/api/super-admin/organizations/${org.id}/trial-extension`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ days: 7, reason }),
      });
      assert.equal(extended.status, 200);
      const changed = await fetch(`${baseUrl}/api/super-admin/organizations/${org.id}/plan`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ planTier: "pro", reason }),
      });
      assert.equal(changed.status, 200);
      const audit = await db.select().from(platformAdminAuditEventsTable).where(eq(platformAdminAuditEventsTable.reason, reason));
      assert.deepEqual(audit.map((event) => event.action).sort(), [
        "billing.plan_change",
        "billing.trial_extend",
        "billing.view",
      ]);
    } finally {
      await db.delete(platformAdminAuditEventsTable).where(eq(platformAdminAuditEventsTable.reason, reason));
      await db.delete(platformAdminRolesTable).where(eq(platformAdminRolesTable.userId, master.userId));
      await db.delete(platformAdminRolesTable).where(eq(platformAdminRolesTable.userId, support.userId));
      await master.cleanup();
      await support.cleanup();
      await cleanup();
    }
  });
});
