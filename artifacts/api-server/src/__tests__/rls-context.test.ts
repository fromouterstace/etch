import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { db, withTenantTransaction, withTrustedRlsTransaction } from "@workspace/db";

async function readActiveOrganizationId(): Promise<number> {
  const result = await db.execute(
    sql`SELECT current_setting('app.current_organization_id', true)::integer AS organization_id`,
  );
  return Number(result.rows[0]?.organization_id);
}

async function readActiveContext(): Promise<{ organizationId: number | null; bypass: string }> {
  const result = await db.execute(sql`
    SELECT NULLIF(current_setting('app.current_organization_id', true), '')::integer AS organization_id,
           current_setting('app.tenant_rls_bypass', true) AS bypass
  `);
  const row = result.rows[0] as { organization_id: number | null; bypass: string };
  return { organizationId: row.organization_id, bypass: row.bypass };
}

describe("tenant RLS transaction context", () => {
  it("keeps concurrent tenant settings isolated", async () => {
    const organizationIds = await Promise.all(
      [701, 702].map((organizationId) =>
        withTenantTransaction(organizationId, async () => readActiveOrganizationId()),
      ),
    );

    assert.deepEqual(organizationIds, [701, 702]);
  });

  it("rejects invalid tenant identifiers before opening a transaction", async () => {
    assert.throws(
      () => withTenantTransaction(0, async () => readActiveOrganizationId()),
      /positive organization ID/,
    );
  });

  it("restores tenant policy settings after a nested trusted operation", async () => {
    const afterNested = await withTenantTransaction(703, async () => {
      const trusted = await withTrustedRlsTransaction(async () => readActiveContext());
      assert.deepEqual(trusted, { organizationId: null, bypass: "true" });
      return readActiveContext();
    });
    assert.deepEqual(afterNested, { organizationId: 703, bypass: "false" });
  });
});
