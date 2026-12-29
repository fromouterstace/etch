import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import app from "../app.js";
import { createTestSession, type TestSessionHandle } from "./helpers/test-auth.js";

let server: http.Server;
let baseUrl = "";
let session: TestSessionHandle;

const nativeFetch = globalThis.fetch;
function authedFetch(url: string, init?: RequestInit) {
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
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
  session = await createTestSession({ organizationId: 1, role: "owner", systemUserId: 1 });
});

after(async () => {
  await session.cleanup();
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

describe("API Contract — Health & Auth Boundaries", () => {
  it("reports healthy status from GET /api for deployment probes", async () => {
    const res = await nativeFetch(`${baseUrl}/api`);
    const body = (await res.json()) as { status: string };

    assert.equal(res.status, 200);
    assert.equal(body.status, "ok");
  });

  it("reports healthy status from GET /api/healthz", async () => {
    const res = await nativeFetch(`${baseUrl}/api/healthz`);
    const body = (await res.json()) as { status: string };

    assert.equal(res.status, 200);
    assert.equal(body.status, "ok");
  });

  it("returns unauthenticated null user from GET /api/auth/user without session cookie", async () => {
    const res = await nativeFetch(`${baseUrl}/api/auth/user`);
    const body = (await res.json()) as { user: unknown };

    assert.equal(res.status, 200);
    assert.equal(body.user, null);
  });
});

const fetch = authedFetch;

describe("API Contract — Internal System-User Seats", () => {
  it("prevents Warehouse and Operations operators from creating system-user seats", async () => {
    const users = (await (await fetch(`${baseUrl}/api/governance/users`)).json()) as Array<{ id: number; userCode: string; isActive: boolean }>;
    const operationsSeat = users.find((user) => user.userCode === "OPS_KD_MGR");
    assert.ok(operationsSeat, "the seeded Operations Manager is available for a creation-permission check");
    if (!operationsSeat.isActive) {
      const activation = await fetch(`${baseUrl}/api/governance/users/${operationsSeat.id}/reactivate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ changedBy: "EXEC_TC_OWN" }),
      });
      assert.equal(activation.status, 200);
    }

    try {
      for (const createdBy of ["WH_JM_LEAD", "OPS_KD_MGR"]) {
        const response = await fetch(`${baseUrl}/api/governance/users`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            firstName: "Seat",
            lastName: "Example",
            email: "seat@example.invalid",
            team: "SALES",
            role: "REP",
            createdBy,
          }),
        });
        const result = (await response.json()) as { error: string };

        assert.equal(response.status, 403, `${createdBy} cannot create a system-user seat`);
        assert.match(result.error, /Sales Leaders and Directors/);
      }
    } finally {
      if (!operationsSeat.isActive) {
        await fetch(`${baseUrl}/api/governance/users/${operationsSeat.id}/deactivate`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ changedBy: "EXEC_TC_OWN" }),
        });
      }
    }
  });

  it("keeps a Warehouse seat active when a Sales Director tries to deactivate it", async () => {
    const usersResponse = await fetch(`${baseUrl}/api/governance/users`);
    const users = (await usersResponse.json()) as Array<{ id: number; team: string; isActive: boolean }>;
    const warehouseSeat = users.find((user) => user.team === "WH" && user.isActive);
    assert.ok(warehouseSeat, "the seeded Warehouse seat is available for a non-mutating permission check");

    const response = await fetch(`${baseUrl}/api/governance/users/${warehouseSeat.id}/deactivate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ changedBy: "SALES_SB_DIR" }),
    });
    const reactivateResponse = await fetch(`${baseUrl}/api/governance/users/${warehouseSeat.id}/reactivate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ changedBy: "SALES_SB_DIR" }),
    });
    const seatsAfter = (await (await fetch(`${baseUrl}/api/governance/users`)).json()) as typeof users;

    assert.equal(response.status, 403);
    assert.equal(reactivateResponse.status, 403, "Sales Directors cannot reactivate seats outside Sales");
    assert.equal(seatsAfter.find((user) => user.id === warehouseSeat.id)?.isActive, true);
  });

  it("rejects edits to a Warehouse seat from a Sales Director", async () => {
    const usersResponse = await fetch(`${baseUrl}/api/governance/users`);
    const users = (await usersResponse.json()) as Array<{ id: number; team: string; isActive: boolean }>;
    const warehouseSeat = users.find((user) => user.team === "WH" && user.isActive);
    assert.ok(warehouseSeat, "the seeded Warehouse seat is available for a non-mutating permission check");

    const response = await fetch(`${baseUrl}/api/governance/users/${warehouseSeat.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        firstName: "Changed",
        middleName: null,
        lastName: "Name",
        email: "changed-name@example.com",
        team: "WH",
        role: "LEAD",
        updatedBy: "SALES_SB_DIR",
      }),
    });

    assert.equal(response.status, 403);
  });

  it("allows Warehouse and Operations operators to manage a seat across teams", async () => {
    const beforeUsers = (await (await fetch(`${baseUrl}/api/governance/users`)).json()) as Array<{ id: number; userCode: string; isActive: boolean }>;
    const operationsSeat = beforeUsers.find((user) => user.userCode === "OPS_KD_MGR");
    assert.ok(operationsSeat, "the seeded Operations Manager is available for a permission check");
    if (!operationsSeat.isActive) {
      const activateResponse = await fetch(`${baseUrl}/api/governance/users/${operationsSeat.id}/reactivate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ changedBy: "EXEC_TC_OWN" }),
      });
      assert.equal(activateResponse.status, 200, "an Owner can activate the Operations Manager for this test");
    }

    const createdResponse = await fetch(`${baseUrl}/api/governance/users`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        firstName: "Cross",
        lastName: "Team",
        email: "cross-team-seat-test@example.invalid",
        team: "SALES",
        role: "REP",
        createdBy: "EXEC_TC_OWN",
      }),
    });
    const created = (await createdResponse.json()) as { id: number; userCode: string };
    assert.equal(createdResponse.status, 201);

    try {
      const editResponse = await fetch(`${baseUrl}/api/governance/users/${created.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          firstName: "Cross",
          middleName: null,
          lastName: "TeamUpdated",
          email: "cross-team-seat-test@example.invalid",
          team: "SALES",
          role: "REP",
          updatedBy: "WH_JM_LEAD",
        }),
      });
      const operationsEditResponse = await fetch(`${baseUrl}/api/governance/users/${created.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          firstName: "Cross",
          middleName: null,
          lastName: "TeamFinal",
          email: "cross-team-seat-test@example.invalid",
          team: "SALES",
          role: "REP",
          updatedBy: "OPS_KD_MGR",
        }),
      });
      const deactivateResponse = await fetch(`${baseUrl}/api/governance/users/${created.id}/deactivate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ changedBy: "WH_JM_LEAD" }),
      });
      const reactivateResponse = await fetch(`${baseUrl}/api/governance/users/${created.id}/reactivate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ changedBy: "OPS_KD_MGR" }),
      });
      const opsDeactivateResponse = await fetch(`${baseUrl}/api/governance/users/${created.id}/deactivate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ changedBy: "OPS_KD_MGR" }),
      });
      const warehouseReactivateResponse = await fetch(`${baseUrl}/api/governance/users/${created.id}/reactivate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ changedBy: "WH_JM_LEAD" }),
      });

      assert.equal(editResponse.status, 200, "Warehouse Leads can edit seats across teams");
      assert.equal(operationsEditResponse.status, 200, "Operations Managers can edit seats across teams");
      assert.equal(deactivateResponse.status, 200, "Warehouse Leads can reversibly deactivate seats across teams");
      assert.equal(reactivateResponse.status, 200, "Operations Managers can reactivate seats across teams");
      assert.equal(opsDeactivateResponse.status, 200, "Operations Managers can reversibly deactivate seats across teams");
      assert.equal(warehouseReactivateResponse.status, 200, "Warehouse Leads can reactivate seats across teams");
    } finally {
      const users = (await (await fetch(`${baseUrl}/api/governance/users`)).json()) as Array<{ id: number; isActive: boolean }>;
      const seat = users.find((user) => user.id === created.id);
      if (seat?.isActive) {
        await fetch(`${baseUrl}/api/governance/users/${created.id}/deactivate`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ changedBy: "EXEC_TC_OWN" }),
        });
      }
      await fetch(`${baseUrl}/api/governance/users/${created.id}`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ deletedBy: "EXEC_TC_OWN", confirmUserCode: created.userCode }),
      });
      if (!operationsSeat.isActive) {
        const currentUsers = (await (await fetch(`${baseUrl}/api/governance/users`)).json()) as Array<{ id: number; userCode: string }>;
        const currentOperationsSeat = currentUsers.find((user) => user.userCode === operationsSeat.userCode);
        if (currentOperationsSeat) {
          await fetch(`${baseUrl}/api/governance/users/${currentOperationsSeat.id}/deactivate`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ changedBy: "EXEC_TC_OWN" }),
          });
        }
      }
    }
  });

  it("prevents operators from deactivating their selected seat", async () => {
    const usersResponse = await fetch(`${baseUrl}/api/governance/users`);
    const users = (await usersResponse.json()) as Array<{ id: number; userCode: string; isActive: boolean }>;
    const warehouseSeat = users.find((user) => user.userCode === "WH_JM_LEAD");
    assert.ok(warehouseSeat, "the seeded Warehouse operator is available for a self-deactivation check");

    const response = await fetch(`${baseUrl}/api/governance/users/${warehouseSeat.id}/deactivate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ changedBy: warehouseSeat.userCode }),
    });

    assert.equal(response.status, 403, "the currently selected operator cannot deactivate their own seat");
  });

  it("restricts permanent seat deletion to Finance Admins and Owners", async () => {
    const usersResponse = await fetch(`${baseUrl}/api/governance/users`);
    const users = (await usersResponse.json()) as Array<{ id: number; team: string; isActive: boolean; userCode: string }>;
    const salesSeat = users.find((user) => user.team === "SALES" && user.isActive);
    assert.ok(salesSeat, "the seeded Sales seat is available for a non-mutating permission check");

    const response = await fetch(`${baseUrl}/api/governance/users/${salesSeat.id}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ deletedBy: "WH_JM_LEAD", confirmUserCode: salesSeat.userCode }),
    });

    assert.equal(response.status, 403);
  });

  it("requires deactivation before permanent seat deletion", async () => {
    const usersResponse = await fetch(`${baseUrl}/api/governance/users`);
    const users = (await usersResponse.json()) as Array<{ id: number; team: string; isActive: boolean; userCode: string }>;
    const salesSeat = users.find((user) => user.team === "SALES" && user.isActive);
    assert.ok(salesSeat, "the seeded Sales seat is available for a non-mutating lifecycle check");

    const response = await fetch(`${baseUrl}/api/governance/users/${salesSeat.id}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ deletedBy: "EXEC_TC_OWN", confirmUserCode: salesSeat.userCode }),
    });

    assert.equal(response.status, 409);
  });

  it("permanently removes an unused inactive profile after code confirmation", async () => {
    const createResponse = await fetch(`${baseUrl}/api/governance/users`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        firstName: "Seat",
        lastName: "Cleanup",
        email: "seat-cleanup-test@example.invalid",
        team: "SALES",
        role: "REP",
        createdBy: "EXEC_TC_OWN",
      }),
    });
    const created = (await createResponse.json()) as { id: number; userCode: string };
    assert.equal(createResponse.status, 201);

    const deactivateResponse = await fetch(`${baseUrl}/api/governance/users/${created.id}/deactivate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ changedBy: "EXEC_TC_OWN" }),
    });
    assert.equal(deactivateResponse.status, 200);

    const deleteResponse = await fetch(`${baseUrl}/api/governance/users/${created.id}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ deletedBy: "FIN_AR_ADM", confirmUserCode: created.userCode }),
    });
    assert.equal(deleteResponse.status, 204);
  });
});

describe("API Contract — Inventory SSOT & Den Parity Invariants", () => {
  it("returns no orphaned 0-slab active bundles from GET /api/bundles", async () => {
    const res = await fetch(`${baseUrl}/api/bundles`);
    const bundles = (await res.json()) as Array<{ id: number; qbrBundleId: string; slabCount: number }>;

    assert.equal(res.status, 200);
    const orphans = bundles.filter((b) => b.slabCount === 0);
    assert.equal(
      orphans.length,
      0,
      `Active bundles must not be orphaned with 0 slabs; found: ${orphans.map((b) => b.qbrBundleId).join(", ")}`,
    );
  });

  it("maintains whId-to-denCode prefix parity across every active slab in GET /api/slabs", async () => {
    const res = await fetch(`${baseUrl}/api/slabs`);
    const slabs = (await res.json()) as Array<{ qbrSlabId: string; whId: number; denCode: string }>;

    assert.equal(res.status, 200);
    const mismatched = slabs.filter((s) => Number(s.denCode.split(".")[0]) !== s.whId);
    assert.equal(
      mismatched.length,
      0,
      `Every slab's whId must match its denCode prefix; mismatched: ${mismatched.map((s) => `${s.qbrSlabId}@${s.denCode}(wh=${s.whId})`).join(", ")}`,
    );
  });

  it("formats supplierPackingListRef deterministically on GET /api/suppliers/:name/performance", async () => {
    const listRes = await fetch(`${baseUrl}/api/suppliers`);
    const suppliers = (await listRes.json()) as Array<{ supplierCode: string }>;
    const thr = suppliers.find((s) => s.supplierCode === "THR");
    if (!thr) return;

    const perfRes = await fetch(`${baseUrl}/api/suppliers/THR/performance`);
    const perf = (await perfRes.json()) as {
      invoices: Array<{
        supplierInvoiceRef: string | null;
        packingList: { supplierPackingListRef: string | null } | null;
      }>;
    };

    assert.equal(perfRes.status, 200);
    const withPl = perf.invoices.find((i) => i.packingList);
    if (withPl?.packingList) {
      assert.match(
        withPl.packingList.supplierPackingListRef ?? "",
        /^[A-Z0-9]+_\d+\.\d+\.[A-Z]{3}$/,
        "supplierPackingListRef must follow <CONTAINER>_<ORD>.<N>.<SUP> format",
      );
    }
  });

  it("rejects invalid bundle advance requests with 400 and missing bundles with 404", async () => {
    const badRes = await fetch(`${baseUrl}/api/bundles/999999/advance`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    const missingRes = await fetch(`${baseUrl}/api/bundles/999999/advance`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ performedBy: "TEST_QA_USR" }),
    });

    assert.equal(badRes.status, 400, "Missing performedBy must return 400");
    assert.equal(missingRes.status, 404, "Unknown bundle ID must return 404");
  });

  it("serves all 23 Zone 0 canonical stages from GET /api/standards/stages with zero legacy 1.11-1.13/2.11-2.13 patterns", async () => {
    const res = await fetch(`${baseUrl}/api/standards/stages`);
    const stages = (await res.json()) as Array<{ stage: number; denPattern: string }>;

    assert.equal(res.status, 200);
    assert.equal(stages.length, 23, "Lifecycle must expose all 23 stages (-2..20)");
    const legacy = stages.filter((s) => /^(1|2)\.(11|12|13)(\.|$)/.test(s.denPattern));
    assert.equal(legacy.length, 0, `Legacy virtual Den patterns found: ${legacy.map((s) => s.denPattern).join(", ")}`);
  });

  it("maintains whId-to-denCode prefix parity and zero legacy virtual Dens across GET /api/dens/map", async () => {
    const res = await fetch(`${baseUrl}/api/dens/map`);
    const mapData = (await res.json()) as {
      warehouses: Array<{ whId: number; name: string }>;
      slots: Array<{ denCode: string; whId: number }>;
    };

    assert.equal(res.status, 200);
    assert.deepEqual(mapData.warehouses.map((w) => w.whId), [0, 1, 2, 3]);
    const badSlot = mapData.slots.find(
      (s) => Number(s.denCode.split(".")[0]) !== s.whId || /^(1|2)\.(11|12|13)(\.|$)/.test(s.denCode),
    );
    assert.equal(badSlot, undefined, `Invalid Den slot returned by /api/dens/map: ${JSON.stringify(badSlot)}`);
  });
});
