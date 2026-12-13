import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { db, stoneSpeciesTable } from "@workspace/db";
import app from "../app.js";
import { createTestOrganization, createTestSession } from "./helpers/test-auth.js";

describe("Finance Costing — Standard Costs, COGS & PPV API Contract", () => {
  let server: Server;
  let baseUrl: string;

  before(async () => {
    server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("creates and isolates tenant standard_costs linked to canonical tcf.stone_species", async () => {
    const orgA = await createTestOrganization("Costing Org A");
    const orgB = await createTestOrganization("Costing Org B");
    const sessA = await createTestSession({ organizationId: orgA.org.id, role: "owner", email: `cost-a-${Date.now()}@example.test` });
    const sessB = await createTestSession({ organizationId: orgB.org.id, role: "owner", email: `cost-b-${Date.now()}@example.test` });

    try {
      const [species] = await db.select({ id: stoneSpeciesTable.id, name: stoneSpeciesTable.name }).from(stoneSpeciesTable).limit(1);
      assert.ok(species, "canonical tcf.stone_species exists");

      const createRes = await fetch(`${baseUrl}/api/finance/standard-costs`, {
        method: "POST",
        headers: { ...sessA.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          stoneSpeciesId: species.id,
          thicknessCm: 3,
          costPerM2: 185.5,
          effectiveFrom: "2025-01-01",
          notes: "2025 standard baseline",
        }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as { standardCost: { id: number; costPerM2: string } };
      assert.equal(Number(created.standardCost.costPerM2), 185.5);

      const listA = await fetch(`${baseUrl}/api/finance/standard-costs`, { headers: sessA.headers });
      assert.equal(listA.status, 200);
      const bodyA = (await listA.json()) as { standardCosts: Array<{ id: number; speciesName: string }> };
      assert.equal(bodyA.standardCosts.length, 1);
      assert.equal(bodyA.standardCosts[0]!.speciesName, species.name);

      const listB = await fetch(`${baseUrl}/api/finance/standard-costs`, { headers: sessB.headers });
      assert.equal(listB.status, 200);
      const bodyB = (await listB.json()) as { standardCosts: Array<{ id: number }> };
      assert.equal(bodyB.standardCosts.length, 0);
    } finally {
      await sessA.cleanup();
      await sessB.cleanup();
      await orgA.cleanup();
      await orgB.cleanup();
    }
  });
});
