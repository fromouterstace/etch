import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import {
  clientsTable,
  db,
  organizationInvitationsTable,
  organizationsTable,
  organizationUsageEventsTable,
  systemUsersTable,
} from "@workspace/db";
import app from "../app.js";
import {
  evaluateQuota,
  isTrialExpired,
  PLAN_LIMITS,
  recordUsageEvent,
} from "../lib/usageQuotas.js";
import {
  createTestOrganization,
  createTestSession,
} from "./helpers/test-auth.js";

const CLOCK_NOW = new Date("2026-12-11T12:00:00Z");

describe("Usage Quotas — Pure Policy Rules", () => {
  it("flags an expired trial org without a Stripe subscription as expired", () => {
    const expired = isTrialExpired(
      {
        planTier: "trial",
        stripeSubscriptionId: null,
        trialEndsAt: new Date("2026-12-10T12:00:00Z"),
      },
      CLOCK_NOW,
    );
    assert.equal(expired, true);
  });

  it("never flags an org with an active Stripe subscription as trial-expired", () => {
    const expired = isTrialExpired(
      {
        planTier: "trial",
        stripeSubscriptionId: "sub_live_123",
        trialEndsAt: new Date("2026-12-01T00:00:00Z"),
      },
      CLOCK_NOW,
    );
    assert.equal(expired, false);
  });

  it("blocks quota additions that exceed the plan limit and allows unlimited plans", () => {
    const blocked = evaluateQuota({
      current: 5,
      delta: 1,
      limit: PLAN_LIMITS.trial.maxSeats,
      code: "SEAT_LIMIT_REACHED",
      resourceLabel: "Seat",
    });
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.code, "SEAT_LIMIT_REACHED");

    const unlimited = evaluateQuota({
      current: 500,
      delta: 10,
      limit: PLAN_LIMITS.enterprise.maxSeats,
      code: "SEAT_LIMIT_REACHED",
      resourceLabel: "Seat",
    });
    assert.equal(unlimited.allowed, true);
  });
});

describe("Usage Metering & Quota Enforcement — API Contract", () => {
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

  it("meters seats/AI ingests on GET /api/billing/usage, enforces seat limits, and enforces read-only mode on expired trials", async () => {
    const { org, cleanup } = await createTestOrganization("Quota Trial Stone");
    const session = await createTestSession({ organizationId: org.id, role: "owner" });

    try {
      // Seed 5 pending invitations to fill the trial seat cap (maxSeats = 5)
      await db.insert(organizationInvitationsTable).values(
        Array.from({ length: 5 }, (_, idx) => ({
          organizationId: org.id,
          email: `seat${idx}@quotatrial.example`,
          role: "member",
          team: "SALES",
          seatRole: "REP",
          tokenHash: `hash-quota-${org.id}-${idx}`,
          invitedByUserId: session.userId,
          expiresAt: new Date(Date.now() + 86_400_000),
        })),
      );
      await recordUsageEvent(org.id, "ai_invoice_ingest", 3, "test-invoice.pdf");

      // 1. GET /api/billing/usage reflects 5 seats and 3 monthly AI ingests
      const usageRes = await fetch(`${baseUrl}/api/billing/usage`, { headers: session.headers });
      assert.equal(usageRes.status, 200);
      const usageBody = (await usageRes.json()) as {
        planTier: string;
        usage: { seats: number; monthlyAiIngests: number };
      };
      assert.equal(usageBody.planTier, "trial");
      assert.equal(usageBody.usage.seats, 5);
      assert.equal(usageBody.usage.monthlyAiIngests, 3);

      // 2. Sending a 6th invitation is blocked with HTTP 402 SEAT_LIMIT_REACHED
      const blockedInviteRes = await fetch(`${baseUrl}/api/invitations`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "sixth@quotatrial.example", role: "member", team: "SALES" }),
      });
      assert.equal(blockedInviteRes.status, 402);
      const blockedInviteBody = (await blockedInviteRes.json()) as { code: string };
      assert.equal(blockedInviteBody.code, "SEAT_LIMIT_REACHED");

      // 3. Expire the trial -> operational writes return HTTP 402 TRIAL_EXPIRED while reads stay accessible
      await db
        .update(organizationsTable)
        .set({ trialEndsAt: new Date(Date.now() - 3600_000) })
        .where(eq(organizationsTable.id, org.id));

      const writeWhileExpired = await fetch(`${baseUrl}/api/clients`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Blocked Client" }),
      });
      assert.equal(writeWhileExpired.status, 402);
      const expiredBody = (await writeWhileExpired.json()) as { code: string };
      assert.equal(expiredBody.code, "TRIAL_EXPIRED");

      const readWhileExpired = await fetch(`${baseUrl}/api/billing/usage`, { headers: session.headers });
      assert.equal(readWhileExpired.status, 200);
    } finally {
      await db.delete(organizationUsageEventsTable).where(eq(organizationUsageEventsTable.organizationId, org.id));
      await db.delete(organizationInvitationsTable).where(eq(organizationInvitationsTable.organizationId, org.id));
      await db.delete(clientsTable).where(eq(clientsTable.organizationId, org.id));
      await db.delete(systemUsersTable).where(eq(systemUsersTable.organizationId, org.id));
      await session.cleanup();
      await cleanup();
    }
  });
});
