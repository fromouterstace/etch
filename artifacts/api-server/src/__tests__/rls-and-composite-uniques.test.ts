import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq, sql } from "drizzle-orm";
import {
  birthstonesTable,
  db,
  ensureTenantRlsPolicies,
  organizationFacilitiesTable,
  suppliersTable,
  TENANT_RLS_TABLES,
} from "@workspace/db";
import app from "../app.js";
import {
  createTestOrganization,
  createTestSession,
} from "./helpers/test-auth.js";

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

describe("Tenant Isolation — PostgreSQL RLS, Composite Uniques & Secondary Routes", () => {
  it("enables PostgreSQL Row-Level Security and tenant_isolation_policy across all domain schemas", async () => {
    const rlsRows = await db.execute(sql`
      SELECT CONCAT(n.nspname, '.', c.relname) AS qualified_name, c.relrowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE CONCAT(n.nspname, '.', c.relname) = ANY(ARRAY[${sql.join(TENANT_RLS_TABLES.map((t) => sql`${t}`), sql`, `)}])
    `);

    const byTable = new Map(
      (rlsRows.rows as Array<{ qualified_name: string; relrowsecurity: boolean }>).map((r) => [
        r.qualified_name,
        r.relrowsecurity,
      ]),
    );
    for (const table of TENANT_RLS_TABLES) {
      assert.equal(byTable.get(table), true, `Expected RLS enabled on ${table}`);
    }
  });

  it("allows two organizations to use identical supplierCode and isolates dashboard/suppliers/birthstones", async () => {
    const { org: orgB, cleanup: cleanupB } = await createTestOrganization("Desert Quartz Co");
    const sessionB = await createTestSession({ organizationId: orgB.id, role: "owner" });

    try {
      // TCF already has supplier code THR (or create one on orgB with same code as an existing TCF supplier)
      const tcfSuppliers = await db
        .select({ supplierCode: suppliersTable.supplierCode })
        .from(suppliersTable)
        .where(eq(suppliersTable.organizationId, 1))
        .limit(1);
      const sharedCode = tcfSuppliers[0]?.supplierCode ?? "THR";

      const createSupRes = await fetch(`${baseUrl}/api/suppliers`, {
        method: "POST",
        headers: { ...sessionB.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ supplierCode: sharedCode, name: "Org B Supplier" }),
      });
      assert.equal(createSupRes.status, 201);

      const [summaryRes, densRes, suppliersRes, birthstonesRes] = await Promise.all([
        fetch(`${baseUrl}/api/dashboard/summary`, { headers: sessionB.headers }),
        fetch(`${baseUrl}/api/dens/map`, { headers: sessionB.headers }),
        fetch(`${baseUrl}/api/suppliers`, { headers: sessionB.headers }),
        fetch(`${baseUrl}/api/birthstones`, { headers: sessionB.headers }),
      ]);

      const summary = (await summaryRes.json()) as { totalSlabs: number; activeQuotesCount: number };
      const dens = (await densRes.json()) as { slots: unknown[] };
      const suppliers = (await suppliersRes.json()) as Array<{ name: string }>;
      const birthstones = (await birthstonesRes.json()) as unknown[];

      assert.equal(summary.totalSlabs, 0);
      assert.equal(summary.activeQuotesCount, 0);
      assert.equal(dens.slots.length, 0);
      assert.equal(suppliers.length, 1);
      assert.equal(suppliers[0]?.name, "Org B Supplier");
      assert.equal(birthstones.length, 0);
    } finally {
      await db.delete(birthstonesTable).where(eq(birthstonesTable.organizationId, orgB.id));
      await db.delete(suppliersTable).where(eq(suppliersTable.organizationId, orgB.id));
      await db.delete(organizationFacilitiesTable).where(eq(organizationFacilitiesTable.organizationId, orgB.id));
      await sessionB.cleanup();
      await cleanupB();
    }
  });
});
