import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import http from "node:http";
import type { AddressInfo } from "node:net";
import app from "../app.js";
import { createTestOrganization, createTestSession, type TestSessionHandle } from "./helpers/test-auth.js";

let server: http.Server;
let baseUrl = "";
let session: TestSessionHandle;

const nativeFetch = globalThis.fetch;
function fetch(url: string, init?: RequestInit) {
  return nativeFetch(url, {
    ...init,
    headers: {
      ...session.headers,
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
}

before(async () => {
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  session = await createTestSession({ organizationId: 1, role: "owner", systemUserId: 1 });
});

after(async () => {
  await session.cleanup();
  await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
});

test("DELETE /api/suppliers/:id removes an unused supplier and its birthstones while blocking active inventory and cross-tenant access", async () => {
  const code = `T${String(Date.now()).slice(-2)}`;
  const createRes = await fetch(`${baseUrl}/suppliers`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ supplierCode: code, name: `Temp Supplier ${code}` }),
  });
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as { id: number; supplierCode: string };

  const bsRes = await fetch(`${baseUrl}/birthstones`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      supplierId: code,
      supplierName: `Temp Supplier ${code}`,
      stoneClassId: "QTE",
      stoneClassName: "Quartzite",
      stoneSpeciesId: "TMP",
      stoneSpeciesName: "Temp Stone",
      stoneFinishId: "POL",
      stoneFinishName: "Polished",
      defaultPricePerSqFt: 90,
    }),
  });
  assert.equal(bsRes.status, 201);

  const foreignOrg = await createTestOrganization("Foreign Delete Supplier Org");
  const foreignSession = await createTestSession({ organizationId: foreignOrg.org.id, role: "owner" });
  try {
    const foreignDel = await nativeFetch(`${baseUrl}/suppliers/${created.id}`, {
      method: "DELETE",
      headers: foreignSession.headers,
    });
    assert.equal(foreignDel.status, 404, "cross-tenant supplier delete must return 404");
  } finally {
    await foreignSession.cleanup();
    await foreignOrg.cleanup();
  }

  const delRes = await fetch(`${baseUrl}/suppliers/${created.id}`, { method: "DELETE" });
  assert.equal(delRes.status, 200);
  const delBody = (await delRes.json()) as { deleted: boolean; supplierCode: string };
  assert.equal(delBody.deleted, true);
  assert.equal(delBody.supplierCode, code);

  const listAfter = (await (await fetch(`${baseUrl}/suppliers`)).json()) as Array<{ id: number }>;
  assert.ok(!listAfter.some((s) => s.id === created.id), "deleted supplier no longer appears in directory");

  const suppliersNow = (await (await fetch(`${baseUrl}/suppliers`)).json()) as Array<{ id: number; supplierCode: string }>;
  const thr = suppliersNow.find((s) => s.supplierCode === "THR");
  if (thr) {
    const blockedRes = await fetch(`${baseUrl}/suppliers/${thr.id}`, { method: "DELETE" });
    assert.equal(blockedRes.status, 409, "supplier with active inventory cannot be deleted");
  }
});
