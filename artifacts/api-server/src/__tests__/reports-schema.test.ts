import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq, sql } from "drizzle-orm";
import { db, ensureTenantRlsPolicies, savedReportsTable } from "@workspace/db";
import app from "../app.js";
import { createTestOrganization, createTestSession } from "./helpers/test-auth.js";
import { createInvoiceBundle } from "./helpers/bundle-photo-fixture.js";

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

describe("Reports Schema — Security-Invoker Views & Saved Reports", () => {
  it("configures all five reports schema views with security_invoker=true", async () => {
    const result = await db.execute(sql`
      SELECT c.relname, c.reloptions
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'reports' AND c.relkind = 'v'
      ORDER BY c.relname
    `);
    const rows = result.rows as Array<{ relname: string; reloptions: string[] | null }>;
    assert.deepEqual(
      rows.map((r) => r.relname),
      [
        "finalized_sales_v",
        "inventory_summary_v",
        "movement_audit_v",
        "sales_pipeline_v",
        "supplier_performance_v",
      ],
    );
    for (const row of rows) {
      assert.ok(
        Array.isArray(row.reloptions) && row.reloptions.includes("security_invoker=true"),
        `Expected security_invoker=true on reports.${row.relname}`,
      );
    }
  });

  it("isolates saved reports by tenant and supports full CRUD", async () => {
    const { org: orgA, cleanup: cleanupA } = await createTestOrganization("Reports Tenant A");
    const { org: orgB, cleanup: cleanupB } = await createTestOrganization("Reports Tenant B");
    const sessionA = await createTestSession({ organizationId: orgA.id, role: "owner" });
    const sessionB = await createTestSession({ organizationId: orgB.id, role: "owner" });
    try {
      const createRes = await fetch(`${baseUrl}/api/reporting/saved`, {
        method: "POST",
        headers: { ...sessionA.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Weekly Showroom Summary",
          reportType: "inventory_summary",
          description: "Track Site 2 slabs",
          filtersJson: { facilityWhId: 2 },
        }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as { report: { id: number; name: string } };

      const listB = await fetch(`${baseUrl}/api/reporting/saved`, { headers: sessionB.headers });
      assert.equal(listB.status, 200);
      assert.deepEqual(await listB.json(), { reports: [] });

      const crossDelete = await fetch(`${baseUrl}/api/reporting/saved/${created.report.id}`, {
        method: "DELETE",
        headers: sessionB.headers,
      });
      assert.equal(crossDelete.status, 404);

      const updateA = await fetch(`${baseUrl}/api/reporting/saved/${created.report.id}`, {
        method: "PATCH",
        headers: { ...sessionA.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Monthly Showroom Summary", reportType: "inventory_summary" }),
      });
      assert.equal(updateA.status, 200);
      const updated = (await updateA.json()) as { report: { name: string } };
      assert.equal(updated.report.name, "Monthly Showroom Summary");

      const deleteA = await fetch(`${baseUrl}/api/reporting/saved/${created.report.id}`, {
        method: "DELETE",
        headers: sessionA.headers,
      });
      assert.equal(deleteA.status, 204);
    } finally {
      await db.delete(savedReportsTable).where(eq(savedReportsTable.organizationId, orgA.id));
      await db.delete(savedReportsTable).where(eq(savedReportsTable.organizationId, orgB.id));
      await sessionA.cleanup();
      await sessionB.cleanup();
      await cleanupA();
      await cleanupB();
    }
  });

  it("isolates reports.inventory_summary_v rows by tenant and matches active inventory", async () => {
    const { org: orgA, cleanup: cleanupA } = await createTestOrganization("View Tenant A");
    const { org: orgB, cleanup: cleanupB } = await createTestOrganization("View Tenant B");
    const sessionA = await createTestSession({ organizationId: orgA.id, role: "owner" });
    const sessionB = await createTestSession({ organizationId: orgB.id, role: "owner" });
    const invA = await createInvoiceBundle(orgA.id);
    try {
      const [resA, resB] = await Promise.all([
        fetch(`${baseUrl}/api/reporting/views/inventory_summary`, { headers: sessionA.headers }),
        fetch(`${baseUrl}/api/reporting/views/inventory_summary`, { headers: sessionB.headers }),
      ]);
      assert.equal(resA.status, 200);
      assert.equal(resB.status, 200);
      const bodyA = (await resA.json()) as { rows: Array<{ slab_count: number }> };
      const bodyB = (await resB.json()) as { rows: unknown[] };
      const totalSlabsA = bodyA.rows.reduce((sum, r) => sum + Number(r.slab_count), 0);
      assert.ok(totalSlabsA >= 1);
      assert.equal(bodyB.rows.length, 0);
    } finally {
      await invA.cleanup();
      await sessionA.cleanup();
      await sessionB.cleanup();
      await cleanupA();
      await cleanupB();
    }
  });
});
