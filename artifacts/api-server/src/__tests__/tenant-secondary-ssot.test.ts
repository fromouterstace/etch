import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import {
  birthstonesTable,
  bundlesTable,
  containersTable,
  materialCodesTable,
  materialOrderCodesTable,
  materialOrdersTable,
  physicalContainersTable,
  db,
  stoneClassesTable,
  stoneFinishesTable,
  stoneSpeciesTable,
  stoneSuppliersTable,
  deletionRequestsTable,
  movementMemosTable,
  ordersTable,
  salesGoalsTable,
  slabsTable,
  supplierContactsTable,
  suppliersTable,
  systemUsersTable,
} from "@workspace/db";
import app from "../app.js";
import { createTestOrganization, createTestSession } from "./helpers/test-auth.js";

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

describe("API Contract — Secondary Tenant Isolation & Cross-Endpoint Rollup Parity", () => {
  it("stamps organizationId on supplier contacts and blocks cross-tenant POC mutations with 404", async () => {
    const { org: orgA, cleanup: cleanupA } = await createTestOrganization("POC Tenant A");
    const { org: orgB, cleanup: cleanupB } = await createTestOrganization("POC Tenant B");
    const sessionA = await createTestSession({ organizationId: orgA.id, role: "owner" });
    const sessionB = await createTestSession({ organizationId: orgB.id, role: "owner" });

    try {
      const [supA] = await db
        .insert(suppliersTable)
        .values({
          organizationId: orgA.id,
          supplierCode: `POC${orgA.id}`.slice(0, 8),
          name: `Supplier A ${orgA.id}`,
        })
        .returning();

      const addRes = await fetch(`${baseUrl}/api/suppliers/${encodeURIComponent(supA!.supplierCode)}/pocs`, {
        method: "POST",
        headers: { ...sessionA.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Maria Silva", email: "maria@example.test" }),
      });
      assert.equal(addRes.status, 201);
      const created = (await addRes.json()) as { id: number };

      const [stored] = await db
        .select()
        .from(supplierContactsTable)
        .where(eq(supplierContactsTable.id, created.id));
      assert.equal(stored?.organizationId, orgA.id);

      const crossAdd = await fetch(`${baseUrl}/api/suppliers/${encodeURIComponent(supA!.supplierCode)}/pocs`, {
        method: "POST",
        headers: { ...sessionB.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Intruder" }),
      });
      assert.equal(crossAdd.status, 404);

      const crossDel = await fetch(
        `${baseUrl}/api/suppliers/${encodeURIComponent(supA!.supplierCode)}/pocs/${created.id}`,
        { method: "DELETE", headers: sessionB.headers },
      );
      assert.equal(crossDel.status, 404);
    } finally {
      await db.delete(supplierContactsTable).where(eq(supplierContactsTable.organizationId, orgA.id));
      await db.delete(suppliersTable).where(eq(suppliersTable.organizationId, orgA.id));
      await sessionA.cleanup();
      await sessionB.cleanup();
      await cleanupA();
      await cleanupB();
    }
  });

  it("isolates governance deletion requests between organizations", async () => {
    const { org: orgA, cleanup: cleanupA } = await createTestOrganization("Governance Del Org A");
    const { org: orgB, cleanup: cleanupB } = await createTestOrganization("Governance Del Org B");
    const sessionA = await createTestSession({ organizationId: orgA.id, role: "owner" });
    const sessionB = await createTestSession({ organizationId: orgB.id, role: "owner" });

    try {
      await db.insert(deletionRequestsTable).values({
        organizationId: orgA.id,
        entityType: "slab",
        entityId: 99991,
        entityRef: "TEST-SLAB-99991",
        requestedBy: "OPS_TST_MGR",
        reason: "Damaged in transit",
        status: "pending_keys",
      });

      const listA = await fetch(`${baseUrl}/api/governance/deletions`, { headers: sessionA.headers });
      assert.equal(listA.status, 200);
      const rowsA = (await listA.json()) as Array<{ entityRef: string }>;
      assert.equal(rowsA.length, 1);
      assert.equal(rowsA[0]?.entityRef, "TEST-SLAB-99991");

      const listB = await fetch(`${baseUrl}/api/governance/deletions`, { headers: sessionB.headers });
      assert.equal(listB.status, 200);
      assert.deepEqual(await listB.json(), []);
    } finally {
      await db.delete(deletionRequestsTable).where(eq(deletionRequestsTable.organizationId, orgA.id));
      await sessionA.cleanup();
      await sessionB.cleanup();
      await cleanupA();
      await cleanupB();
    }
  });

  it("isolates sales rep dashboards by tenant and restricts goal updates to Sales Leaders and Directors", async () => {
    const { org: orgA, cleanup: cleanupA } = await createTestOrganization("Sales Goal Org A");
    const { org: orgB, cleanup: cleanupB } = await createTestOrganization("Sales Goal Org B");
    const sessionA = await createTestSession({ organizationId: orgA.id, role: "owner" });
    const sessionB = await createTestSession({ organizationId: orgB.id, role: "owner" });

    try {
      await db.insert(systemUsersTable).values([
        {
          organizationId: orgA.id,
          userCode: `SLS_REP_${orgA.id}`,
          fullName: "Elena Cruz",
          initials: "ECR",
          team: "Sales",
          role: "Sales Representative",
          isActive: true,
        },
        {
          organizationId: orgA.id,
          userCode: `SLS_DIR_${orgA.id}`,
          fullName: "Marcus Vance",
          initials: "MVA",
          team: "Sales",
          role: "Sales Director",
          isActive: true,
        },
      ]);

      const dashA = await fetch(`${baseUrl}/api/sales/elena-cruz/dashboard`, { headers: sessionA.headers });
      assert.equal(dashA.status, 200);

      const crossDashB = await fetch(`${baseUrl}/api/sales/elena-cruz/dashboard`, { headers: sessionB.headers });
      assert.equal(crossDashB.status, 404);

      const repForbidden = await fetch(`${baseUrl}/api/sales/elena-cruz/goal`, {
        method: "PUT",
        headers: { ...sessionA.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ month: "2026-12", amount: 50000, setBy: `SLS_REP_${orgA.id}` }),
      });
      assert.equal(repForbidden.status, 403);

      const dirAllowed = await fetch(`${baseUrl}/api/sales/elena-cruz/goal`, {
        method: "PUT",
        headers: { ...sessionA.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ month: "2026-12", amount: 75000, setBy: `SLS_DIR_${orgA.id}` }),
      });
      assert.equal(dirAllowed.status, 200);
      const goal = (await dirAllowed.json()) as { amount: number; setBy: string };
      assert.equal(goal.amount, 75000);
      assert.equal(goal.setBy, `SLS_DIR_${orgA.id}`);
    } finally {
      await sessionA.cleanup();
      await sessionB.cleanup();
      await db.delete(salesGoalsTable).where(eq(salesGoalsTable.organizationId, orgA.id));
      await db.delete(systemUsersTable).where(eq(systemUsersTable.organizationId, orgA.id));
      await cleanupA();
      await cleanupB();
    }
  });

  it("keeps slab count and square-foot rollups consistent across rollups, dashboard, dens map, and reporting", async () => {
    const { org, cleanup } = await createTestOrganization("Rollup Parity Org");
    const session = await createTestSession({ organizationId: org.id, role: "owner" });

    try {
      const [stone] = await db
        .insert(birthstonesTable)
        .values({
          organizationId: org.id,
          supplierId: "PRY",
          supplierName: "Parity Quarry",
          stoneClassId: "QTE",
          stoneClassName: "Quartzite",
          stoneSpeciesId: "TAJ",
          stoneSpeciesName: "Taj Mahal",
          stoneFinishId: "POL",
          stoneFinishName: "Polished",
          birthstoneCode: "PRYQTETAJPOL",
          defaultPricePerSqFt: 110,
        })
        .returning();

      const createRes = await fetch(`${baseUrl}/api/containers`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          containerNumber: "ABCD0000001",
          vendorInvoiceNumber: `PRY-INV-${org.id}`,
          birthstoneId: stone!.id,
          bundleCount: 2,
          slabsPerBundle: 3,
        }),
      });
      assert.equal(createRes.status, 201);
      const [materialOrder] = await db
        .select()
        .from(materialOrdersTable)
        .where(eq(materialOrdersTable.organizationId, org.id));
      const [physicalContainer] = await db
        .select()
        .from(physicalContainersTable)
        .where(eq(physicalContainersTable.organizationId, org.id));
      const linkedBundles = await db
        .select()
        .from(bundlesTable)
        .where(eq(bundlesTable.organizationId, org.id));
      const linkedSlabs = await db
        .select()
        .from(slabsTable)
        .where(eq(slabsTable.organizationId, org.id));
      assert.ok(materialOrder && /^\d+\.2\.PRYQTETAJPOL$/.test(materialOrder.materialOrderId));
      assert.equal(materialOrder.materialOrderCode, "PRYQTETAJPOL");
      assert.equal(physicalContainer.containerId, "ABCD0000001");
      assert.ok(linkedBundles.every((row) =>
        row.materialOrderRowId === materialOrder.id
        && row.physicalContainerRowId === physicalContainer.id));
      assert.ok(linkedSlabs.every((row) =>
        row.materialOrderRowId === materialOrder.id
        && row.physicalContainerRowId === physicalContainer.id));
      const [materialOrderListRes, physicalContainerListRes] = await Promise.all([
        fetch(`${baseUrl}/api/material-orders`, { headers: session.headers }),
        fetch(`${baseUrl}/api/physical-containers`, { headers: session.headers }),
      ]);
      assert.equal(materialOrderListRes.status, 200);
      assert.equal(physicalContainerListRes.status, 200);
      const materialOrderList = await materialOrderListRes.json() as Array<{ materialOrderId: string }>;
      const physicalContainerList = await physicalContainerListRes.json() as Array<{ containerId: string; materialOrders: unknown[] }>;
      assert.equal(materialOrderList[0]?.materialOrderId, materialOrder.materialOrderId);
      assert.equal(physicalContainerList[0]?.containerId, physicalContainer.containerId);
      assert.equal(physicalContainerList[0]?.materialOrders.length, 1);
      await db
        .update(slabsTable)
        .set({ whId: 2, denCode: "2.1.0", movementStage: 15 })
        .where(eq(slabsTable.organizationId, org.id));

      const [rollupsRes, summaryRes, densRes, reportRes] = await Promise.all([
        fetch(`${baseUrl}/api/inventory/rollups`, { headers: session.headers }),
        fetch(`${baseUrl}/api/dashboard/summary`, { headers: session.headers }),
        fetch(`${baseUrl}/api/dens/map`, { headers: session.headers }),
        fetch(`${baseUrl}/api/reporting/overview?range=all`, { headers: session.headers }),
      ]);
      assert.equal(rollupsRes.status, 200);
      assert.equal(summaryRes.status, 200);
      assert.equal(densRes.status, 200);
      assert.equal(reportRes.status, 200);

      const rollups = (await rollupsRes.json()) as { totalOrders: number; totalBundles: number; totalSlabs: number; totalSquareFeet: number };
      const summary = (await summaryRes.json()) as { totalSlabs: number; availableShowroomSlabs: number };
      const dens = (await densRes.json()) as { warehouses: Array<{ slabCount: number }> };
      const report = (await reportRes.json()) as { executive: { onHandSlabsCount: number; onHandSqFt: number } };

      const densSlabs = dens.warehouses.reduce((sum, w) => sum + w.slabCount, 0);

      assert.equal(rollups.totalOrders, 1);
      assert.equal(rollups.totalBundles, 2);
      assert.equal(rollups.totalSlabs, 6);
      assert.equal(summary.totalSlabs, rollups.totalSlabs);
      assert.equal(summary.availableShowroomSlabs, rollups.totalSlabs);
      assert.equal(densSlabs, rollups.totalSlabs);
      assert.equal(report.executive.onHandSlabsCount, rollups.totalSlabs);
      assert.equal(report.executive.onHandSqFt, rollups.totalSquareFeet);
    } finally {
      await db.delete(movementMemosTable).where(eq(movementMemosTable.organizationId, org.id));
      await db.delete(slabsTable).where(eq(slabsTable.organizationId, org.id));
      await db.delete(bundlesTable).where(eq(bundlesTable.organizationId, org.id));
      await db.delete(materialOrdersTable).where(eq(materialOrdersTable.organizationId, org.id));
      await db.delete(physicalContainersTable).where(eq(physicalContainersTable.organizationId, org.id));
      await db.delete(containersTable).where(eq(containersTable.organizationId, org.id));
      await db.delete(ordersTable).where(eq(ordersTable.organizationId, org.id));
      await db.delete(birthstonesTable).where(eq(birthstonesTable.organizationId, org.id));
      await db.delete(materialOrderCodesTable).where(eq(materialOrderCodesTable.organizationId, org.id));
      await db.delete(materialCodesTable).where(eq(materialCodesTable.organizationId, org.id));
      await db.delete(stoneSpeciesTable).where(eq(stoneSpeciesTable.organizationId, org.id));
      await db.delete(stoneFinishesTable).where(eq(stoneFinishesTable.organizationId, org.id));
      await db.delete(stoneClassesTable).where(eq(stoneClassesTable.organizationId, org.id));
      await db.delete(stoneSuppliersTable).where(eq(stoneSuppliersTable.organizationId, org.id));
      await session.cleanup();
      await cleanup();
    }
  });
});
