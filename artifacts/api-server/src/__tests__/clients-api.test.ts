import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { clientsTable, db, shipToContactsTable } from "@workspace/db";
import app from "../app.js";
import { createTestSession, type TestSessionHandle } from "./helpers/test-auth.js";

let server: Server;
let baseUrl = "";
let session: TestSessionHandle;
const createdIds: number[] = [];
const createdShipToIds: number[] = [];

before(async () => {
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
  session = await createTestSession({ organizationId: 1, role: "owner", systemUserId: 1 });
});

after(async () => {
  for (const id of createdShipToIds) {
    await db.delete(shipToContactsTable).where(eq(shipToContactsTable.id, id));
  }
  for (const id of createdIds) {
    await db.delete(clientsTable).where(eq(clientsTable.id, id));
  }
  await session.cleanup();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe("API Contract — Clients CRUD, Tags & Conflicts", () => {
  it("creates, updates tags/contact, and archives a client via /api/clients", async () => {
    const uniqueName = `Canon Test Client ${Date.now()}`;
    const createRes = await fetch(`${baseUrl}/api/clients`, {
      method: "POST",
      headers: { ...session.headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: uniqueName,
        email: "canon@example.com",
        phone: "512-555-0100",
        tags: ["realtor", "architect"],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { id: number; tags: string[] };
    createdIds.push(created.id);
    assert.deepEqual(created.tags, ["architect", "realtor"]);

    const patchRes = await fetch(`${baseUrl}/api/clients/${created.id}`, {
      method: "PATCH",
      headers: { ...session.headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: uniqueName,
        email: "updated@example.com",
        phone: "512-555-0199",
        tags: ["home owner", "designer"],
      }),
    });
    assert.equal(patchRes.status, 200);
    const updated = (await patchRes.json()) as { email: string; tags: string[] };
    assert.equal(updated.email, "updated@example.com");
    assert.deepEqual(updated.tags, ["home owner", "designer"]);

    const archiveRes = await fetch(`${baseUrl}/api/clients/archive`, {
      method: "POST",
      headers: { ...session.headers, "Content-Type": "application/json" },
      body: JSON.stringify({ name: uniqueName }),
    });
    assert.equal(archiveRes.status, 200);
  });

  it("rejects invalid client IDs with 400 and missing clients with 404 on PATCH /api/clients/:id", async () => {
    const badRes = await fetch(`${baseUrl}/api/clients/not-a-number`, {
      method: "PATCH",
      headers: { ...session.headers, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Any" }),
    });
    const missingRes = await fetch(`${baseUrl}/api/clients/999999`, {
      method: "PATCH",
      headers: { ...session.headers, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Any" }),
    });

    assert.equal(badRes.status, 400);
    assert.equal(missingRes.status, 404);
  });

  it("lists Ship To contacts linked to the requested client", async () => {
    const uniqueName = `Ship To Parent ${Date.now()}`;
    const clientRes = await fetch(`${baseUrl}/api/clients`, {
      method: "POST",
      headers: { ...session.headers, "Content-Type": "application/json" },
      body: JSON.stringify({ name: uniqueName, tags: [] }),
    });
    assert.equal(clientRes.status, 201);
    const client = (await clientRes.json()) as { id: number };
    createdIds.push(client.id);

    const createRes = await fetch(`${baseUrl}/api/ship-to-contacts`, {
      method: "POST",
      headers: { ...session.headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: client.id,
        name: "Receiving Contact",
        company: "Stone Works",
        email: "receiving@example.com",
        phone: "512-555-0191",
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { shipToContact: { id: number } };
    createdShipToIds.push(created.shipToContact.id);

    const listRes = await fetch(`${baseUrl}/api/ship-to-contacts?clientId=${client.id}`, {
      headers: session.headers,
    });
    assert.equal(listRes.status, 200);
    const listed = (await listRes.json()) as {
      shipToContacts: Array<{ id: number; clientId: number | null; name: string }>;
    };
    assert.ok(
      listed.shipToContacts.some(
        (contact) =>
          contact.id === created.shipToContact.id &&
          contact.clientId === client.id &&
          contact.name === "Receiving Contact",
      ),
    );

    const directoryRes = await fetch(`${baseUrl}/api/clients`, { headers: session.headers });
    assert.equal(directoryRes.status, 200);
    const directory = (await directoryRes.json()) as {
      clients: Array<{ id: number; shipToContacts: Array<{ id: number; name: string }> }>;
    };
    const directoryClient = directory.clients.find((entry) => entry.id === client.id);
    assert.ok(directoryClient?.shipToContacts.some((contact) => contact.id === created.shipToContact.id));
  });
});
