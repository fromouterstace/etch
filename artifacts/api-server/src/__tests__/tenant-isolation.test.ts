import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { appSettingsTable, clientsTable, db } from "@workspace/db";
import app from "../app.js";
import {
  createTestOrganization,
  createTestSession,
  type TestSessionHandle,
} from "./helpers/test-auth.js";

let server: Server;
let baseUrl = "";
let tcfSession: TestSessionHandle;

before(async () => {
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
  tcfSession = await createTestSession({ organizationId: 1, role: "owner", systemUserId: 1 });
});

after(async () => {
  await tcfSession.cleanup();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe("API Contract — Auth Lock-Down & Cross-Tenant Isolation", () => {
  it("blocks unauthenticated access to operational endpoints with HTTP 401", async () => {
    const endpoints = [
      "/api/slabs",
      "/api/clients",
      "/api/quotes",
      "/api/settings",
      "/api/governance/users",
    ];
    for (const path of endpoints) {
      const res = await fetch(`${baseUrl}${path}`);
      assert.equal(res.status, 401, `Expected 401 on unauthenticated ${path}, got ${res.status}`);
    }
  });

  it("keeps public endpoints accessible without a session cookie", async () => {
    const [health, authUser, showroom] = await Promise.all([
      fetch(`${baseUrl}/api/healthz`),
      fetch(`${baseUrl}/api/auth/user`),
      fetch(`${baseUrl}/api/public/onsite-inventory`),
    ]);

    assert.equal(health.status, 200);
    assert.equal(authUser.status, 200);
    assert.equal(showroom.status, 200);
  });

  it("returns verified organization and membership from GET /api/auth/user when signed in", async () => {
    const res = await fetch(`${baseUrl}/api/auth/user`, { headers: tcfSession.headers });
    const body = (await res.json()) as {
      user: { id: string } | null;
      organization: { slug: string } | null;
      membership: { role: string; userCode: string } | null;
    };

    assert.equal(res.status, 200);
    assert.equal(body.organization?.slug, "tcf");
    assert.equal(body.membership?.role, "owner");
  });

  it("isolates clients and settings strictly between two organizations", async () => {
    const { org: otherOrg, cleanup: cleanupOrg } = await createTestOrganization("Rival Marble LLC");
    const otherSession = await createTestSession({ organizationId: otherOrg.id, role: "owner" });
    let createdClientId: number | null = null;

    try {
      const createRes = await fetch(`${baseUrl}/api/clients`, {
        method: "POST",
        headers: { ...otherSession.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Tenant B Exclusive Client", tags: ["architect"] }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as { id: number };
      createdClientId = created.id;

      // TCF session cannot see Tenant B's client or patch it
      const tcfList = await fetch(`${baseUrl}/api/clients`, { headers: tcfSession.headers });
      const tcfClients = (await tcfList.json()) as { clients: Array<{ id: number }> };
      assert.equal(
        tcfClients.clients.some((c) => c.id === createdClientId),
        false,
        "Tenant A must never list Tenant B clients",
      );

      const crossPatch = await fetch(`${baseUrl}/api/clients/${createdClientId}`, {
        method: "PATCH",
        headers: { ...tcfSession.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Hijacked" }),
      });
      assert.equal(crossPatch.status, 404, "Tenant A must get 404 when patching Tenant B client");
    } finally {
      if (createdClientId != null) {
        await db.delete(clientsTable).where(eq(clientsTable.id, createdClientId));
      }
      await db.delete(appSettingsTable).where(eq(appSettingsTable.organizationId, otherOrg.id));
      await otherSession.cleanup();
      await cleanupOrg();
    }
  });
});
