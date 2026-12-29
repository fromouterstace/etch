import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import {
  db,
  organizationMembershipsTable,
  systemUsersTable,
  usersTable,
} from "@workspace/db";
import app from "../app.js";
import {
  resolveUserAuthTenantState,
  resolveTenantContextForUser,
} from "../middlewares/tenantMiddleware.js";
import {
  createTestOrganization,
  createTestSession,
} from "./helpers/test-auth.js";

let server: Server;
let baseUrl = "";

before(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe("Tenant Membership & Seat Guardrails — DB, Runtime & Cache Contracts", () => {
  it("enforces DB constraint rejecting active memberships without a linked system_users seat", async () => {
    const { org, cleanup } = await createTestOrganization("Seat Constraint Co");
    const userId = `ghost-check-${randomBytes(4).toString("hex")}`;
    await db.insert(usersTable).values({
      id: userId,
      email: `${userId}@example.test`,
      firstName: "Ghost",
      lastName: "User",
    });

    try {
      await assert.rejects(
        () =>
          db.insert(organizationMembershipsTable).values({
            organizationId: org.id,
            userId,
            systemUserId: null,
            role: "owner",
            isActive: true,
          }),
        (err: unknown) => {
          const e = err as { message?: string; cause?: { message?: string } };
          return /organization_memberships_active_requires_seat/.test(
            `${e?.message ?? ""} ${e?.cause?.message ?? ""}`,
          );
        },
        "PostgreSQL must reject active memberships when system_user_id is NULL",
      );
    } finally {
      await db.delete(usersTable).where(eq(usersTable.id, userId));
      await cleanup();
    }
  });

  it("revokes tenant resolution and org visibility when a member's system_users seat is deactivated", async () => {
    const { org, cleanup } = await createTestOrganization("Inactive Seat Co");
    const session = await createTestSession({ organizationId: org.id, role: "owner" });

    try {
      const beforeCtx = await resolveTenantContextForUser(session.userId);
      assert.equal(beforeCtx?.organizationId, org.id);

      await db
        .update(systemUsersTable)
        .set({ isActive: false })
        .where(eq(systemUsersTable.id, beforeCtx!.systemUserId!));

      const [afterCtx, { organizations: visibleOrgs }] = await Promise.all([
        resolveTenantContextForUser(session.userId),
        resolveUserAuthTenantState(session.userId),
      ]);
      assert.equal(afterCtx, null, "Deactivated seat must return null tenant context");
      assert.equal(visibleOrgs.length, 0, "Deactivated seat must not list any active organizations");
    } finally {
      await session.cleanup();
      await cleanup();
    }
  });

  it("blocks a second userId sharing the same email (case-insensitive) from creating a second org", async () => {
    const { org, cleanup } = await createTestOrganization("One Email Co");
    const nonce = randomBytes(4).toString("hex");
    const sharedEmail = `owner-${nonce}@single-tenant.example`;
    const firstSession = await createTestSession({
      organizationId: org.id,
      role: "owner",
      email: sharedEmail,
    });
    const secondSession = await createTestSession({
      organizationId: org.id,
      role: "owner",
      email: sharedEmail.toUpperCase(),
      skipMembership: true,
    });

    try {
      const res = await fetch(`${baseUrl}/api/onboarding/organization`, {
        method: "POST",
        headers: { ...secondSession.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName: `Duplicate Email Org ${nonce}`,
          websiteUrl: `https://dup-${nonce}.example`,
        }),
      });
      assert.equal(res.status, 409, "Same email across accounts must be blocked with HTTP 409");
    } finally {
      await firstSession.cleanup();
      await secondSession.cleanup();
      await cleanup();
    }
  });

  it("emits Cache-Control: private, no-store and Vary: Cookie on authenticated tenant APIs", async () => {
    const { org, cleanup } = await createTestOrganization("No Store Header Co");
    const session = await createTestSession({ organizationId: org.id, role: "owner" });

    try {
      const res = await fetch(`${baseUrl}/api/onboarding/status`, { headers: session.headers });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "private, no-store");
      assert.ok(
        (res.headers.get("vary") ?? "").toLowerCase().includes("cookie"),
        "Authenticated tenant routes must vary on Cookie",
      );
    } finally {
      await session.cleanup();
      await cleanup();
    }
  });
});
