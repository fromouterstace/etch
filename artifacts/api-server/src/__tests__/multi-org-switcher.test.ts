import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import {
  clientsTable,
  db,
  organizationMembershipsTable,
  systemUsersTable,
} from "@workspace/db";
import app from "../app.js";
import {
  createTestOrganization,
  createTestSession,
} from "./helpers/test-auth.js";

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

describe("Multi-Org Switcher & Shared Client Independence Across Tenants", () => {
  it("switches active organization via POST /api/auth/switch-organization, blocks non-member orgs, and allows the same client across multiple orgs", async () => {
    const { org: orgA, cleanup: cleanupA } = await createTestOrganization("Alpha Stone");
    const { org: orgB, cleanup: cleanupB } = await createTestOrganization("Beta Stone");
    const { org: orgC, cleanup: cleanupC } = await createTestOrganization("Gamma Stone");
    const session = await createTestSession({ organizationId: orgA.id, role: "owner" });

    // Grant the same user a visible seat + membership in Org B as well (NOT Org C)
    const [seatB] = await db
      .insert(systemUsersTable)
      .values({
        organizationId: orgB.id,
        userCode: `EXEC_TB_${orgB.id}`,
        fullName: "Test Beta Admin",
        team: "EXEC",
        initials: "TB",
        role: "ADM",
        canApproveDeletionKey: "finance_admin",
        isActive: true,
      })
      .returning();
    const [memB] = await db
      .insert(organizationMembershipsTable)
      .values({
        organizationId: orgB.id,
        userId: session.userId,
        systemUserId: seatB!.id,
        role: "admin",
        isActive: true,
      })
      .returning();

    try {
      // 1. /api/auth/user lists both Org A and Org B
      const auth1 = await fetch(`${baseUrl}/api/auth/user`, { headers: session.headers });
      const auth1Body = (await auth1.json()) as {
        organization: { id: number };
        organizations: Array<{ id: number; role: string }>;
      };
      assert.equal(auth1Body.organization.id, orgA.id);
      assert.equal(auth1Body.organizations.length, 2);

      // 2. Create client "Studio Luxe" in Org A
      const clientARes = await fetch(`${baseUrl}/api/clients`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Studio Luxe", email: "hello@studioluxe.example", tags: ["designer"] }),
      });
      assert.equal(clientARes.status, 201);

      // 3. Reject switching to Org C (not a member)
      const forbiddenSwitch = await fetch(`${baseUrl}/api/auth/switch-organization`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: orgC.id }),
      });
      assert.equal(forbiddenSwitch.status, 403);

      // 4. Switch to Org B and capture etch_active_org cookie
      const switchRes = await fetch(`${baseUrl}/api/auth/switch-organization`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: orgB.id }),
      });
      assert.equal(switchRes.status, 200);
      const setCookie = switchRes.headers.get("set-cookie") ?? "";
      const orgCookiePair = setCookie.split(";")[0]!;
      const orgBHeaders = {
        Cookie: `${session.cookieHeader}; ${orgCookiePair}`,
        "X-CSRF-Token": session.csrfToken,
      };

      // 5. Same client "Studio Luxe" can be created independently in Org B with zero collision
      const clientBRes = await fetch(`${baseUrl}/api/clients`, {
        method: "POST",
        headers: { ...orgBHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Studio Luxe", email: "hello@studioluxe.example", tags: ["architect"] }),
      });
      assert.equal(clientBRes.status, 201);

      const listB = (await (await fetch(`${baseUrl}/api/clients`, { headers: orgBHeaders })).json()) as {
        clients: Array<{
          name: string;
          tags: string[];
        }>;
      };
      assert.equal(listB.clients.length, 1);
      assert.deepEqual(listB.clients[0]?.tags, ["architect"]);
    } finally {
      await db.delete(clientsTable).where(eq(clientsTable.organizationId, orgA.id));
      await db.delete(clientsTable).where(eq(clientsTable.organizationId, orgB.id));
      if (memB) {
        await db.delete(organizationMembershipsTable).where(eq(organizationMembershipsTable.id, memB.id));
      }
      if (seatB) {
        await db.delete(systemUsersTable).where(eq(systemUsersTable.id, seatB.id));
      }
      await session.cleanup();
      await cleanupA();
      await cleanupB();
      await cleanupC();
    }
  });
});
