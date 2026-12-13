import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import {
  cogsEntriesTable,
  costLayersTable,
  db,
  ensureTenantRlsPolicies,
  landedCostAllocationsTable,
  pricingVariancesTable,
  remnantsTable,
  slabsTable,
} from "@workspace/db";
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

describe("Finance COGS, Landed Cost, Remnants & Variance — API Contract", () => {
  it("allocates landed cost across bundle slabs, splits remnant cost by area, records variance, and isolates tenants", async () => {
    const { org: orgA, cleanup: cleanupA } = await createTestOrganization("Finance Tenant A");
    const { org: orgB, cleanup: cleanupB } = await createTestOrganization("Finance Tenant B");
    const sessionA = await createTestSession({ organizationId: orgA.id, role: "owner" });
    const sessionB = await createTestSession({ organizationId: orgB.id, role: "owner" });
    const invA = await createInvoiceBundle(orgA.id);

    try {
      const [slab] = await db
        .select()
        .from(slabsTable)
        .where(eq(slabsTable.bundleId, invA.bundleId))
        .limit(1);
      assert.ok(slab);

      // 1. Allocate $400 freight across bundle slabs
      const landedRes = await fetch(`${baseUrl}/api/finance/landed-costs`, {
        method: "POST",
        headers: { ...sessionA.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          bundleId: invA.bundleId,
          costType: "freight",
          totalAmountCents: 40000,
          currency: "USD",
          reference: "FRT-2026-001",
        }),
      });
      assert.equal(landedRes.status, 201);
      const landedBody = (await landedRes.json()) as {
        allocation: { totalAmountCents: number };
        layers: Array<{ amountCents: number }>;
      };
      assert.equal(
        landedBody.layers.reduce((sum, l) => sum + Number(l.amountCents), 0),
        40000,
      );

      // 2. Cut a 70% job / 30% remnant on the slab (exact proportional area split)
      const consumedSqft = Number((Number(slab.slabSqft) * 0.7).toFixed(4));
      const remRes = await fetch(`${baseUrl}/api/finance/remnants`, {
        method: "POST",
        headers: { ...sessionA.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          parentSlabId: slab.id,
          consumedSqft,
          totalCostCents: 100000,
          revenueCents: 180000,
          remnantCode: `REM-${orgA.id}-1`,
        }),
      });
      assert.equal(remRes.status, 201);
      const remBody = (await remRes.json()) as {
        remnant: { allocatedCostCents: number; consumedCostCents: number };
        cogsEntry: { costCents: number; grossMarginCents: number };
      };
      assert.equal(Number(remBody.remnant.consumedCostCents) + Number(remBody.remnant.allocatedCostCents), 100000);
      assert.equal(Number(remBody.cogsEntry.grossMarginCents), 180000 - Number(remBody.cogsEntry.costCents));

      // 3. Record a freight pricing variance
      const varRes = await fetch(`${baseUrl}/api/finance/variances`, {
        method: "POST",
        headers: { ...sessionA.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          slabId: slab.id,
          varianceType: "freight",
          baselineSource: "po_price",
          expectedCents: 35000,
          actualCents: 40000,
        }),
      });
      assert.equal(varRes.status, 201);
      const varBody = (await varRes.json()) as { variance: { varianceCents: number }; isFavorable: boolean };
      assert.equal(Number(varBody.variance.varianceCents), 5000);
      assert.equal(varBody.isFavorable, false);

      // 4. Verify tenant isolation on GET /api/finance/summary
      const [sumA, sumB] = await Promise.all([
        fetch(`${baseUrl}/api/finance/summary`, { headers: sessionA.headers }),
        fetch(`${baseUrl}/api/finance/summary`, { headers: sessionB.headers }),
      ]);
      const bodyA = (await sumA.json()) as { totals: { activeRemnantCount: number; totalLandedAllocatedCents: number } };
      const bodyB = (await sumB.json()) as { totals: { activeRemnantCount: number; totalLandedAllocatedCents: number } };
      assert.equal(bodyA.totals.activeRemnantCount, 1);
      assert.equal(bodyA.totals.totalLandedAllocatedCents, 40000);
      assert.equal(bodyB.totals.activeRemnantCount, 0);
      assert.equal(bodyB.totals.totalLandedAllocatedCents, 0);
    } finally {
      await db.delete(pricingVariancesTable).where(eq(pricingVariancesTable.organizationId, orgA.id));
      await db.delete(cogsEntriesTable).where(eq(cogsEntriesTable.organizationId, orgA.id));
      await db.delete(costLayersTable).where(eq(costLayersTable.organizationId, orgA.id));
      await db.delete(landedCostAllocationsTable).where(eq(landedCostAllocationsTable.organizationId, orgA.id));
      await db.delete(remnantsTable).where(eq(remnantsTable.organizationId, orgA.id));
      await invA.cleanup();
      await sessionA.cleanup();
      await sessionB.cleanup();
      await cleanupA();
      await cleanupB();
    }
  });
});
