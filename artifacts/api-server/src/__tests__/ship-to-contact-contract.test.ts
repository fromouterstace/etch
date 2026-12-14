import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq } from "drizzle-orm";
import { clientsTable, db, shipToContactsTable } from "@workspace/db";
import app from "../app.js";
import { createTestOrganization, createTestSession, type TestSessionHandle } from "./helpers/test-auth.js";

let server: Server;
let baseUrl = "";
let session: TestSessionHandle;
let otherSession: TestSessionHandle;
let otherOrganization: Awaited<ReturnType<typeof createTestOrganization>>;
let otherClientId: number;
const createdShipToIds: number[] = [];

before(async () => {
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
  session = await createTestSession({ organizationId: 1, role: "owner" });
  otherOrganization = await createTestOrganization("Ship To Ownership Test");
  otherSession = await createTestSession({ organizationId: otherOrganization.org.id, role: "owner" });

  const clientResponse = await fetch(`${baseUrl}/api/clients`, {
    method: "POST",
    headers: { ...otherSession.headers, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Private Ship To Client", tags: [] }),
  });
  assert.equal(clientResponse.status, 201);
  otherClientId = ((await clientResponse.json()) as { id: number }).id;
});

after(async () => {
  for (const id of createdShipToIds) {
    await db.delete(shipToContactsTable).where(eq(shipToContactsTable.id, id));
  }
  if (otherClientId) {
    await db
      .delete(clientsTable)
      .where(and(eq(clientsTable.id, otherClientId), eq(clientsTable.organizationId, otherOrganization.org.id)));
  }
  await otherSession.cleanup();
  await otherOrganization.cleanup();
  await session.cleanup();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

describe("Ship To contact API contract", () => {
  it("requires name, company, email, and phone", async () => {
    const response = await fetch(`${baseUrl}/api/ship-to-contacts`, {
      method: "POST",
      headers: { ...session.headers, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Incomplete", company: "Stone Works", email: "ship@example.test" }),
    });
    assert.equal(response.status, 400);
  });

  it("accepts a valid Ship To contact without an address", async () => {
    const response = await fetch(`${baseUrl}/api/ship-to-contacts`, {
      method: "POST",
      headers: { ...session.headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Receiving Contact",
        company: "Stone Works",
        email: "receiving@example.test",
        phone: "512-555-0191",
      }),
    });
    assert.equal(response.status, 201);
    const body = (await response.json()) as { shipToContact: { id: number; address: string | null } };
    createdShipToIds.push(body.shipToContact.id);
    assert.equal(body.shipToContact.address, null);
  });

  it("rejects a client ID owned by another organization", async () => {
    const response = await fetch(`${baseUrl}/api/ship-to-contacts`, {
      method: "POST",
      headers: { ...session.headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: otherClientId,
        name: "Cross-Tenant Contact",
        company: "Stone Works",
        email: "cross-tenant@example.test",
        phone: "512-555-0192",
      }),
    });
    assert.equal(response.status, 404);
  });

  it("rejects malformed client IDs instead of creating an unlinked contact", async () => {
    const response = await fetch(`${baseUrl}/api/ship-to-contacts`, {
      method: "POST",
      headers: { ...session.headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: "not-a-number",
        name: "Invalid Parent Contact",
        company: "Stone Works",
        email: "invalid-parent@example.test",
        phone: "512-555-0193",
      }),
    });
    assert.equal(response.status, 400);
  });
});
