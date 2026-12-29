import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import {
  birthstonesTable,
  bundlesTable,
  containersTable,
  db,
  movementMemosTable,
  organizationsTable,
  platformAdminAuditEventsTable,
  platformAdminRolesTable,
  slabsTable,
  supplierInvoicesTable,
  supplierPackingListItemsTable,
  supplierPackingListsTable,
  suppliersTable,
} from "@workspace/db";
import app from "../app.js";
import { SUPER_ADMIN_EMAIL } from "../lib/superAdmin.js";
import { createInvoiceBundle } from "./helpers/bundle-photo-fixture.js";
import { createTestOrganization, createTestSession } from "./helpers/test-auth.js";

let server: Server;
let baseUrl = "";

async function send(method: string, path: string, headers: Record<string, string>, body: object) {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, error: ((await response.json()) as { error?: string }).error ?? "" };
}

/** Puts a five-slab order at the given stage with a packing list covering `mappedCount` slabs. */
async function seedMappedOrder(organizationId: number, stage: number, mappedCount: number) {
  const inventory = await createInvoiceBundle(organizationId);
  const at = { movementStage: stage, denCode: "1.0.1", whId: 1 };
  await db.update(supplierInvoicesTable).set({ movementStage: stage, denCode: at.denCode })
    .where(eq(supplierInvoicesTable.id, inventory.invoiceId));
  const [container] = await db.update(containersTable).set(at)
    .where(eq(containersTable.organizationId, organizationId)).returning();
  await db.update(bundlesTable).set(at).where(eq(bundlesTable.organizationId, organizationId));
  const slabs = await db.update(slabsTable).set(at).where(eq(slabsTable.organizationId, organizationId)).returning();
  const [list] = await db.insert(supplierPackingListsTable).values({
    organizationId, supplierInvoiceId: inventory.invoiceId, documentObjectPath: "test/packing.pdf",
    documentFileName: "packing.pdf", documentMimeType: "application/pdf", documentSize: 1,
    totalBundleCount: 1, totalSlabCount: slabs.length, summary: "Test", lineItems: [], ingestedBy: "AUDIT_TEST",
  }).returning();
  await db.insert(supplierPackingListItemsTable).values(slabs.slice(0, mappedCount).map((slab, index) => ({
    organizationId, supplierPackingListId: list!.id, rowNumber: index + 1, materialOrderCode: "THRQTEBELPOL",
    supplierBundleCode: "169460TH", productDescription: "Bellagio", bundleId: inventory.bundleId,
    bundleQbrId: "126.1.THRQTEBELPOL.1", slabId: slab.id, slabQbrId: slab.qbrSlabId, performedBy: "AUDIT_TEST",
  })));
  return {
    bundleId: inventory.bundleId,
    containerId: container!.id,
    async cleanup() {
      await db.delete(movementMemosTable).where(eq(movementMemosTable.organizationId, organizationId));
      await db.delete(supplierPackingListItemsTable).where(eq(supplierPackingListItemsTable.organizationId, organizationId));
      await db.delete(supplierPackingListsTable).where(eq(supplierPackingListsTable.organizationId, organizationId));
      await inventory.cleanup();
    },
  };
}

async function withOrder(stage: number, mappedCount: number, act: (
  order: Awaited<ReturnType<typeof seedMappedOrder>>,
  headers: Record<string, string>,
) => Promise<void>) {
  const { org, cleanup } = await createTestOrganization("Packing Gate Tenant");
  const session = await createTestSession({ organizationId: org.id, role: "owner" });
  const order = await seedMappedOrder(org.id, stage, mappedCount);
  try {
    await act(order, session.headers);
  } finally {
    await order.cleanup();
    await session.cleanup();
    await cleanup();
  }
}

describe("Destructive and stage-gate guardrails", () => {
  before(async () => {
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("holds a supplier order at Den 1.0.1 until its packing list maps the slabs", async () => {
    const { org, cleanup } = await createTestOrganization("Stage Gate Tenant");
    const session = await createTestSession({ organizationId: org.id, role: "owner" });
    try {
      const [invoice] = await db.insert(supplierInvoicesTable).values({
        organizationId: org.id,
        supplierCode: "THR",
        supplierName: "Audit Supplier",
        vendorInvoiceNumber: "TH-0236/25",
        ingestedBy: "AUDIT_TEST",
        containerNumber: "FCIU6384095",
      }).returning();
      const [stone] = await db.insert(birthstonesTable).values({
        organizationId: org.id,
        supplierId: "THR",
        supplierName: "Audit Supplier",
        stoneClassId: "QTE",
        stoneClassName: "Quartzite",
        stoneSpeciesId: "TAJ",
        stoneSpeciesName: "Taj Mahal",
        stoneFinishId: "POL",
        stoneFinishName: "Polished",
        birthstoneCode: "THRQTETAJPOL",
        defaultPricePerSqFt: 100,
      }).returning();
      const [container] = await db.insert(containersTable).values({
        organizationId: org.id,
        containerNumber: "FCIU6384095",
        vendorInvoiceNumber: "TH-0236/25",
        qbrContainerId: "FCIU6384095",
        supplierInvoiceId: invoice!.id,
        birthstoneId: stone!.id,
        movementStage: 6,
        denCode: "1.0.1",
        whId: 1,
      } as typeof containersTable.$inferInsert).returning();

      const result = await send("POST", `/containers/${container!.id}/advance`, session.headers, {
        performedBy: "AUDIT_TEST",
      });

      assert.equal(result.status, 409);
      assert.match(result.error, /packing list/i);
    } finally {
      await db.delete(containersTable).where(eq(containersTable.organizationId, org.id));
      await db.delete(supplierInvoicesTable).where(eq(supplierInvoicesTable.organizationId, org.id));
      await db.delete(birthstonesTable).where(eq(birthstonesTable.organizationId, org.id));
      await session.cleanup();
      await cleanup();
    }
  });

  it("holds an order while any one active slab is missing from the packing list", () =>
    withOrder(6, 4, async (order, headers) => {
      const result = await send("POST", `/containers/${order.containerId}/advance`, headers, { performedBy: "AUDIT_TEST" });
      assert.equal(result.status, 409);
    }));

  it("releases an order once every active slab is on the packing list", () =>
    withOrder(6, 5, async (order, headers) => {
      const result = await send("POST", `/containers/${order.containerId}/advance`, headers, { performedBy: "AUDIT_TEST" });
      assert.equal(result.status, 200);
    }));

  it("refuses to move a bundle past the unpacking step from a shipping stage", () =>
    withOrder(0, 1, async (order, headers) => {
      const result = await send("POST", `/bundles/${order.bundleId}/advance`, headers, {
        performedBy: "AUDIT_TEST", targetStage: 7,
      });
      assert.equal(result.status, 400);
    }));

  it("keeps a supplier that still has soft-deleted slabs", () =>
    withOrder(6, 1, async (order, headers) => {
      const [slab] = await db.update(slabsTable).set({ status: -1 })
        .where(eq(slabsTable.bundleId, order.bundleId)).returning();
      await db.update(containersTable).set({ status: -1 }).where(eq(containersTable.id, order.containerId));
      const [supplier] = await db.insert(suppliersTable)
        .values({ organizationId: slab!.organizationId, supplierCode: "THR", name: "Audit Supplier" }).returning();
      try {
        const result = await send("DELETE", `/suppliers/${supplier!.id}`, headers, {});
        assert.equal(result.status, 409);
        assert.match(result.error, /inventory records/);
      } finally {
        await db.delete(suppliersTable).where(eq(suppliersTable.id, supplier!.id));
      }
    }));

  it("refuses to delete the primary anchor organization", async () => {
    const admin = await createTestSession({ organizationId: 1 });
    await db.insert(platformAdminRolesTable).values({
      userId: admin.userId,
      email: `${admin.userId}@example.test`,
      role: "master_admin",
      assignedBy: SUPER_ADMIN_EMAIL,
    });
    try {
      const [anchor] = await db.select().from(organizationsTable).where(eq(organizationsTable.slug, "tcf"));
      // The confirmation slug is deliberately wrong, so nothing can be deleted even if this guard regresses.
      const result = await send("DELETE", `/super-admin/organizations/${anchor!.id}`, admin.headers, {
        confirmSlug: "not-the-anchor",
        reason: "Guardrail regression check",
      });

      assert.equal(result.status, 400);
      assert.match(result.error, /anchor organization cannot be deleted/i);
    } finally {
      await db.delete(platformAdminAuditEventsTable).where(eq(platformAdminAuditEventsTable.actorId, admin.userId));
      await db.delete(platformAdminRolesTable).where(eq(platformAdminRolesTable.userId, admin.userId));
      await admin.cleanup();
    }
  });
});
