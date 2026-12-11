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

  it("keeps Phase 2 tenant FKs and inventory CHECK constraints installed", async () => {
    const constraints = await db.execute(sql`
      SELECT n.nspname AS schema_name, c.conname, c.contype,
             pg_get_constraintdef(c.oid) AS definition
      FROM pg_constraint c
      JOIN pg_class r ON r.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = r.relnamespace
      WHERE c.conname = ANY(ARRAY[
        'bundles_wh_den_parity_chk',
        'bundles_status_chk',
        'slabs_wh_den_parity_chk',
        'slabs_status_chk',
        'slabs_active_quote_id_sales_quotes_id_fk',
        'supplier_invoices_supplier_id_fkey'
      ])
    `);
    const rows = constraints.rows as Array<{
      schema_name: string;
      conname: string;
      contype: string;
      definition: string;
    }>;
    const byName = new Map(rows.map((row) => [row.conname, row]));
    assert.deepEqual(
      [...byName.keys()].sort(),
      [
        "bundles_status_chk",
        "bundles_wh_den_parity_chk",
        "slabs_active_quote_id_sales_quotes_id_fk",
        "slabs_status_chk",
        "slabs_wh_den_parity_chk",
        "supplier_invoices_supplier_id_fkey",
      ],
    );
    assert.equal(byName.get("slabs_active_quote_id_sales_quotes_id_fk")?.schema_name, "inventory");
    assert.equal(byName.get("supplier_invoices_supplier_id_fkey")?.schema_name, "procurement");
    assert.match(byName.get("slabs_wh_den_parity_chk")?.definition ?? "", /split_part/);
  });

  it("keeps legacy slab fields generated and bundle codes owned by bundles", async () => {
    const columns = await db.execute(sql`
      SELECT a.attname, a.attgenerated
      FROM pg_attribute a
      WHERE a.attrelid = 'inventory.slabs'::regclass
        AND a.attnum > 0
        AND NOT a.attisdropped
        AND a.attname = ANY(ARRAY[
          'length_in', 'width_in', 'sq_ft', 'sales_quote_price',
          'bundle_code', 'block_code'
        ])
    `);
    const rows = columns.rows as Array<{ attname: string; attgenerated: string }>;
    const generated = rows
      .filter((row) => row.attgenerated === "s")
      .map((row) => row.attname)
      .sort();
    assert.deepEqual(generated, ["length_in", "sales_quote_price", "sq_ft", "width_in"]);
    assert.equal(rows.some((row) => row.attname === "bundle_code" || row.attname === "block_code"), false);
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
