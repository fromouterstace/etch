import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq } from "drizzle-orm";
import {
  birthstonesTable,
  db,
  movementMemosTable,
  procurementPlanLinesTable,
  procurementPlansTable,
  suppliersTable,
} from "@workspace/db";
import app from "../app.js";
import { createTestOrganization, createTestSession, type TestSessionHandle } from "./helpers/test-auth.js";

let server: http.Server;
let baseUrl = "";
let session: TestSessionHandle;
let cleanupTestOrg: () => Promise<void>;
let testOrgId = 0;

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
  const created = await createTestOrganization("Container Plan Test Org");
  testOrgId = created.org.id;
  cleanupTestOrg = created.cleanup;
  session = await createTestSession({ organizationId: testOrgId, role: "owner" });

  await db.insert(suppliersTable).values([
    { organizationId: testOrgId, supplierCode: "TGM", name: "Test Granite Mill", country: "Brazil" },
    { organizationId: testOrgId, supplierCode: "VEX", name: "Vex Stone Export", country: "Italy" },
  ]);
  await db.insert(birthstonesTable).values([
    {
      organizationId: testOrgId,
      birthstoneCode: "TGMQTZTAJPOL",
      supplierId: "TGM",
      supplierName: "Test Granite Mill",
      stoneClassId: "QTZ",
      stoneClassName: "Quartzite",
      stoneSpeciesId: "TAJ",
      stoneSpeciesName: "Taj Mahal",
      stoneFinishId: "POL",
      stoneFinishName: "Polished",
      defaultPricePerSqFt: 42,
    },
    {
      organizationId: testOrgId,
      birthstoneCode: "TGMQTZMBLPOL",
      supplierId: "TGM",
      supplierName: "Test Granite Mill",
      stoneClassId: "QTZ",
      stoneClassName: "Quartzite",
      stoneSpeciesId: "MBL",
      stoneSpeciesName: "Mont Blanc",
      stoneFinishId: "POL",
      stoneFinishName: "Polished",
      defaultPricePerSqFt: 48,
    },
    {
      organizationId: testOrgId,
      birthstoneCode: "VEXMRBCALHON",
      supplierId: "VEX",
      supplierName: "Vex Stone Export",
      stoneClassId: "MRB",
      stoneClassName: "Marble",
      stoneSpeciesId: "CAL",
      stoneSpeciesName: "Calacatta",
      stoneFinishId: "HON",
      stoneFinishName: "Honed",
      defaultPricePerSqFt: 65,
    },
  ]);
});

after(async () => {
  await session.cleanup();
  await db.delete(movementMemosTable).where(eq(movementMemosTable.organizationId, testOrgId));
  await db.delete(procurementPlanLinesTable).where(eq(procurementPlanLinesTable.organizationId, testOrgId));
  await db.delete(procurementPlansTable).where(eq(procurementPlansTable.organizationId, testOrgId));
  await db.delete(birthstonesTable).where(eq(birthstonesTable.organizationId, testOrgId));
  await db.delete(suppliersTable).where(eq(suppliersTable.organizationId, testOrgId));
  await cleanupTestOrg();
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

const json = (value: unknown) => ({
  headers: { "content-type": "application/json" },
  body: JSON.stringify(value),
});

test("procurement plans save, reopen, and approve without creating inventory", async () => {
  const suppliers = await (await fetch(`${baseUrl}/suppliers`)).json() as Array<{ supplierCode: string }>;
  const materials = await (await fetch(`${baseUrl}/birthstones`)).json() as Array<{
    id: number;
    supplierId: string;
    defaultPricePerSqFt: number;
  }>;
  const supplier = suppliers.find((item) => item.supplierCode === "TGM");
  const catalog = materials.filter((item) => item.supplierId === "TGM");
  assert.ok(supplier && catalog.length >= 2, "TGM has multiple catalog materials");

  const marker = `VERIFY-PLAN-${process.pid}-${Date.now()}`;
  const hasMarkerInventory = async () => {
    const containers = (await (await fetch(`${baseUrl}/containers`)).json()) as Array<{ containerNumber?: string }>;
    return containers.some((c) => c.containerNumber === marker);
  };
  assert.equal(await hasMarkerInventory(), false);

  try {
    const create = await fetch(`${baseUrl}/procurement/plans`, {
      method: "POST",
      ...json({
        supplierCode: supplier.supplierCode,
        plannedContainerNumber: marker,
        etaDate: "2027-01-20",
        notes: "Integration test draft",
        performedBy: "TEST",
        lines: [
          { birthstoneId: catalog[0]!.id, bundleCount: 2, slabsPerBundle: 5, sqFtPerSlab: 60 },
          { birthstoneId: catalog[1]!.id, bundleCount: 1, slabsPerBundle: 4, sqFtPerSlab: 50 },
        ],
      }),
    });
    const created = await create.json() as {
      id: number;
      planCode: string;
      status: string;
      estimatedTotal: number;
      denCode: string;
      movementStage: number;
    };
    const expectedTotal = Math.round((
      2 * 5 * 60 * catalog[0]!.defaultPricePerSqFt +
      1 * 4 * 50 * catalog[1]!.defaultPricePerSqFt
    ) * 100) / 100;
    assert.equal(create.status, 201, "valid multi-material draft is saved");
    assert.equal(created.estimatedTotal, expectedTotal, "estimate uses supplier catalog prices");
    assert.equal(created.status, "draft");
    assert.equal(created.denCode, "0.0.0");
    assert.equal(created.movementStage, -2);

    const denMapRes = await fetch(`${baseUrl}/dens/map`);
    const denMap = (await denMapRes.json()) as {
      slots: Array<{ denCode: string; orders: Array<{ orderCode: string; containerNumber: string }> }>;
    };
    const slot000 = denMap.slots.find((s) => s.denCode === "0.0.0");
    assert.ok(
      slot000?.orders.some((o) => o.orderCode === created.planCode && o.containerNumber === marker),
      "Saved draft plan must appear in Den 0.0.0 on /api/dens/map",
    );

    const foreignOrg = await createTestOrganization("Foreign Stone Co");
    const otherOrgSession = await createTestSession({ organizationId: foreignOrg.org.id, role: "owner" });
    try {
      const foreignPatch = await nativeFetch(`${baseUrl}/procurement/plans/${created.id}`, {
        method: "PATCH",
        headers: { ...otherOrgSession.headers, "content-type": "application/json" },
        body: JSON.stringify({
          supplierCode: supplier.supplierCode,
          performedBy: "FOREIGN",
          lines: [{ birthstoneId: catalog[0]!.id, bundleCount: 1, slabsPerBundle: 1, sqFtPerSlab: 60 }],
        }),
      });
      const foreignApprove = await nativeFetch(`${baseUrl}/procurement/plans/${created.id}/approve`, {
        method: "POST",
        headers: { ...otherOrgSession.headers, "content-type": "application/json" },
        body: JSON.stringify({ performedBy: "FOREIGN" }),
      });
      assert.equal(foreignPatch.status, 404, "Cross-tenant PATCH on procurement plan must return 404");
      assert.equal(foreignApprove.status, 404, "Cross-tenant approve on procurement plan must return 404");
    } finally {
      await otherOrgSession.cleanup();
      await foreignOrg.cleanup();
    }

    const update = await fetch(`${baseUrl}/procurement/plans/${created.id}`, {
      method: "PATCH",
      ...json({
        supplierCode: supplier.supplierCode,
        plannedContainerNumber: marker,
        etaDate: "2027-02-02",
        notes: "Updated draft",
        performedBy: "TEST",
        lines: [{ birthstoneId: catalog[0]!.id, bundleCount: 3, slabsPerBundle: 5, sqFtPerSlab: 61.67 }],
      }),
    });
    assert.equal(update.status, 200, "existing draft is editable");

    const savedPlans = await (await fetch(`${baseUrl}/procurement/plans`)).json() as Array<{
      id: number;
      etaDate: string | null;
      lines: unknown[];
      notes: string | null;
    }>;
    const revisited = savedPlans.find((plan) => plan.id === created.id);
    assert.equal(revisited?.etaDate, "2027-02-02", "updated ETA remains visible on revisit");
    assert.equal(revisited?.lines.length, 1, "updated lines replace the previous draft lines");
    assert.equal(revisited?.notes, "Updated draft");

    const approve = await fetch(`${baseUrl}/procurement/plans/${created.id}/approve`, {
      method: "POST",
      ...json({ performedBy: "TEST" }),
    });
    const approved = await approve.json() as { status: string; denCode: string; movementStage: number };
    assert.equal(approve.status, 200, "plan can be approved internally");
    assert.equal(approved.status, "approved");
    assert.equal(approved.denCode, "0.0.1");
    assert.equal(approved.movementStage, -1);

    const editApproved = await fetch(`${baseUrl}/procurement/plans/${created.id}`, {
      method: "PATCH",
      ...json({
        supplierCode: supplier.supplierCode,
        performedBy: "TEST",
        lines: [{ birthstoneId: catalog[0]!.id, bundleCount: 1, slabsPerBundle: 1, sqFtPerSlab: 61.67 }],
      }),
    });
    assert.equal(editApproved.status, 409, "approved plans are no longer editable");

    const deleteApproved = await fetch(`${baseUrl}/procurement/plans/${created.id}`, {
      method: "DELETE",
    });
    assert.equal(deleteApproved.status, 409, "approved material orders must be rejected before deleting");

    const rejectBlank = await fetch(`${baseUrl}/procurement/plans/${created.id}/reject`, {
      method: "POST",
      ...json({ performedBy: "TEST", reason: "   " }),
    });
    assert.equal(rejectBlank.status, 400, "rejecting a material order requires a non-empty reason");

    const foreignOrgReject = await createTestOrganization("Foreign Reject Stone Co");
    const foreignRejectSession = await createTestSession({ organizationId: foreignOrgReject.org.id, role: "owner" });
    try {
      const foreignReject = await nativeFetch(`${baseUrl}/procurement/plans/${created.id}/reject`, {
        method: "POST",
        headers: { ...foreignRejectSession.headers, "content-type": "application/json" },
        body: JSON.stringify({ performedBy: "FOREIGN", reason: "Not my org" }),
      });
      const foreignDelete = await nativeFetch(`${baseUrl}/procurement/plans/${created.id}`, {
        method: "DELETE",
        headers: foreignRejectSession.headers,
      });
      assert.equal(foreignReject.status, 404, "Cross-tenant reject must return 404");
      assert.equal(foreignDelete.status, 404, "Cross-tenant delete must return 404");
    } finally {
      await foreignRejectSession.cleanup();
      await foreignOrgReject.cleanup();
    }

    const reject = await fetch(`${baseUrl}/procurement/plans/${created.id}/reject`, {
      method: "POST",
      ...json({ performedBy: "OPS_KD_MGR", reason: "Supplier revised unit price on Taj Mahal" }),
    });
    const rejected = await reject.json() as {
      status: string;
      denCode: string;
      movementStage: number;
      lastRejectionReason: string | null;
      lastRejectedBy: string | null;
    };
    assert.equal(reject.status, 200, "approved material order can be rejected back to supplier quote");
    assert.equal(rejected.status, "draft");
    assert.equal(rejected.denCode, "0.0.0");
    assert.equal(rejected.movementStage, -2);
    assert.equal(rejected.lastRejectionReason, "Supplier revised unit price on Taj Mahal");
    assert.equal(rejected.lastRejectedBy, "OPS_KD_MGR");

    const rollbackMemos = await db
      .select()
      .from(movementMemosTable)
      .where(and(
        eq(movementMemosTable.entityType, "procurement_plan"),
        eq(movementMemosTable.entityId, created.id),
        eq(movementMemosTable.isRollback, true),
      ));
    assert.equal(rollbackMemos.length, 1, "rejection writes an auditable rollback Movement Memo");
    assert.equal(rollbackMemos[0]!.notes, "Supplier revised unit price on Taj Mahal");

    const delDraft = await fetch(`${baseUrl}/procurement/plans/${created.id}`, {
      method: "DELETE",
      headers: { "x-operator-code": "OPS_KD_MGR" },
    });
    const deletedBody = await delDraft.json() as { deleted: boolean; id: number };
    assert.equal(delDraft.status, 200, "draft supplier quote can be unsaved/deleted");
    assert.equal(deletedBody.deleted, true);

    const afterDeletePlans = await (await fetch(`${baseUrl}/procurement/plans`)).json() as Array<{ id: number }>;
    assert.ok(!afterDeletePlans.some((p) => p.id === created.id), "deleted quote is excluded from active register");

    const denMapAfterDelete = (await (await fetch(`${baseUrl}/dens/map`)).json()) as {
      slots: Array<{ denCode: string; orders: Array<{ containerNumber: string }> }>;
    };
    const slot000After = denMapAfterDelete.slots.find((s) => s.denCode === "0.0.0");
    assert.ok(
      !slot000After?.orders.some((o) => o.containerNumber === marker),
      "deleted supplier quote no longer appears in Den 0.0.0",
    );
  } finally {
    const testPlans = await db
      .select({ id: procurementPlansTable.id })
      .from(procurementPlansTable)
      .where(eq(procurementPlansTable.plannedContainerNumber, marker));
    await db.transaction(async (tx) => {
      for (const plan of testPlans) {
        await tx.delete(movementMemosTable).where(and(
          eq(movementMemosTable.entityType, "procurement_plan"),
          eq(movementMemosTable.entityId, plan.id),
        ));
        await tx.delete(procurementPlanLinesTable).where(eq(procurementPlanLinesTable.planId, plan.id));
        await tx.delete(procurementPlansTable).where(eq(procurementPlansTable.id, plan.id));
      }
    });
  }

  assert.equal(await hasMarkerInventory(), false, "planning and approval do not create operational inventory");
});

test("procurement rejects supplier mismatches and duplicate material lines", async () => {
  const materials = await (await fetch(`${baseUrl}/birthstones`)).json() as Array<{
    id: number;
    supplierId: string;
  }>;
  const foreignMaterial = materials.find((item) => item.supplierId === "VEX");
  const tgmMaterial = materials.find((item) => item.supplierId === "TGM");
  assert.ok(foreignMaterial && tgmMaterial, "seed catalog has materials from both suppliers");

  const postPlan = (birthstoneIds: number[]) => fetch(`${baseUrl}/procurement/plans`, {
    method: "POST",
    ...json({
      supplierCode: "TGM",
      performedBy: "TEST",
      lines: birthstoneIds.map((birthstoneId) => ({
        birthstoneId,
        bundleCount: 1,
        slabsPerBundle: 1,
        sqFtPerSlab: 61.67,
      })),
    }),
  });
  const wrongSupplier = await postPlan([foreignMaterial.id]);
  const duplicate = await postPlan([tgmMaterial.id, tgmMaterial.id]);
  assert.equal(wrongSupplier.status, 400, "materials must belong to the selected supplier");
  assert.equal(duplicate.status, 400, "a material can appear only once per plan");
});
