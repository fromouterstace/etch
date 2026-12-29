import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import {
  birthstonesTable,
  containersTable,
  db,
  organizationsTable,
  platformAdminAuditEventsTable,
  platformAdminRolesTable,
  supplierInvoicesTable,
} from "@workspace/db";
import app from "../app.js";
import { SUPER_ADMIN_EMAIL } from "../lib/superAdmin.js";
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
