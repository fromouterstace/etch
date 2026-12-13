import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import {
  db,
  ensureTenantRlsPolicies,
  platformAdminRolesTable,
  tenantFilesTable,
  tenantStorageUsageTable,
} from "@workspace/db";
import app from "../app.js";
import { currentUsageMonth } from "../lib/tenant-files.js";
import { createTestOrganization, createTestSession } from "./helpers/test-auth.js";

let server: Server;
let baseUrl = "";

before(async () => {
  await ensureTenantRlsPolicies();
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

describe("Tenant Files & Master Admin Storage Cost API Contract", () => {
  it("registers tenant files under tenants/{id}/{uuid}, isolates across orgs, and exposes cost to master admin", async () => {
    const { org: orgA, cleanup: cleanupA } = await createTestOrganization("Files Tenant A");
    const { org: orgB, cleanup: cleanupB } = await createTestOrganization("Files Tenant B");
    const sessionA = await createTestSession({ organizationId: orgA.id, role: "owner" });
    const sessionB = await createTestSession({ organizationId: orgB.id, role: "owner" });
    const adminEmail = `test-master-admin-${Date.now()}@example.test`;
    const adminSession = await createTestSession({
      organizationId: orgA.id,
      role: "owner",
      email: adminEmail,
    });
    await db.insert(platformAdminRolesTable).values({
      userId: adminSession.userId,
      email: adminEmail,
      role: "master_admin",
      assignedBy: "test-suite",
    });

    try {
      const reqRes = await fetch(`${baseUrl}/api/files/request-upload`, {
        method: "POST",
        headers: { ...sessionA.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ originalName: "packing-list.pdf", sizeBytes: 1024 * 1024 * 50 }),
      });
      assert.equal(reqRes.status, 201);
      const created = (await reqRes.json()) as { file: { id: string; storageKey: string; status: string } };
      assert.equal(created.file.storageKey, `tenants/${orgA.id}/${created.file.id}`);
      assert.equal(created.file.status, "pending");

      const listB = await fetch(`${baseUrl}/api/files`, { headers: sessionB.headers });
      assert.equal(listB.status, 200);
      const bodyB = (await listB.json()) as { files: unknown[] };
      assert.equal(bodyB.files.length, 0, "Tenant B must not see Tenant A files");

      const costRes = await fetch(
        `${baseUrl}/api/super-admin/operations/storage-costs?month=${currentUsageMonth()}&reason=monthly-storage-cost-review`,
        { headers: adminSession.headers },
      );
      assert.equal(costRes.status, 200);
      const costBody = (await costRes.json()) as {
        googleDrive: { connected: boolean };
        tenants: Array<{ organizationId: number; activeFiles: number; storageBytes: number }>;
      };
      const rowA = costBody.tenants.find((t) => t.organizationId === orgA.id);
      assert.ok(rowA, "Master admin storage-costs must include Tenant A");
      assert.equal(rowA.activeFiles, 1);
      assert.equal(rowA.storageBytes, 1024 * 1024 * 50);

      const delRes = await fetch(`${baseUrl}/api/files/${created.file.id}`, {
        method: "DELETE",
        headers: sessionA.headers,
      });
      assert.equal(delRes.status, 200);
    } finally {
      await db.delete(platformAdminRolesTable).where(eq(platformAdminRolesTable.userId, adminSession.userId));
      await db.delete(tenantFilesTable).where(eq(tenantFilesTable.organizationId, orgA.id));
      await db.delete(tenantStorageUsageTable).where(eq(tenantStorageUsageTable.organizationId, orgA.id));
      await sessionA.cleanup();
      await sessionB.cleanup();
      await adminSession.cleanup();
      await cleanupA();
      await cleanupB();
    }
  });
});
