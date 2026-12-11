import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq } from "drizzle-orm";
import { bundlesTable, db, slabsTable } from "@workspace/db";
import app from "../app.js";
import { createTestOrganization, createTestSession } from "./helpers/test-auth.js";
import { createInvoiceBundle } from "./helpers/bundle-photo-fixture.js";

let server: Server;
let baseUrl = "";

before(async () => {
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

describe("Slab Packing-List Spec Contract", () => {
  it("returns all 13 exact packing-list fields on GET /api/slabs/:id", async () => {
    const { org, cleanup } = await createTestOrganization("Slab Spec Contract Test");
    const session = await createTestSession({ organizationId: org.id });
    const fixture = await createInvoiceBundle(org.id);
    try {
      await db
        .update(bundlesTable)
        .set({ supplierBundleCode: "169460TH", supplierBlockCode: "TH42923" })
        .where(eq(bundlesTable.id, fixture.bundleId));
      const [slab] = await db
        .update(slabsTable)
        .set({
          slabNo: "09",
          slabWidth: 130.31,
          slabHeight: 76.38,
          slabCm: 3.0,
          slabSqft: 69.1,
          slabSqm: 6.42,
          slabQuantity: 1,
          slabNetKg: 520.89,
          slabGrossKg: 533.87,
          slabCostBasis: 967.43,
          slabSetRetailPrice: 1850.0,
          denCode: "1.0.2",
          whId: 1,
          movementStage: 7,
        })
        .where(
          and(
            eq(slabsTable.bundleId, fixture.bundleId),
            eq(slabsTable.qbrSlabId, "126.1.THRQTEBELPOL.1.2"),
          ),
        )
        .returning();

      const res = await fetch(`${baseUrl}/api/slabs/${slab!.id}`, { headers: session.headers });
      assert.equal(res.status, 200, "Authenticated tenant must read its own slab");
      const { slab: body } = (await res.json()) as { slab: Record<string, unknown> };

      assert.deepEqual(
        {
          slabNo: body.slabNo,
          slabWidth: body.slabWidth,
          slabHeight: body.slabHeight,
          slabCm: body.slabCm,
          slabSqft: body.slabSqft,
          slabSqm: body.slabSqm,
          slabQuantity: body.slabQuantity,
          bundleCode: body.bundleCode,
          slabNetKg: body.slabNetKg,
          slabGrossKg: body.slabGrossKg,
          blockCode: body.blockCode,
          slabCostBasis: body.slabCostBasis,
          slabSetRetailPrice: body.slabSetRetailPrice,
        },
        {
          slabNo: "09",
          slabWidth: 130.31,
          slabHeight: 76.38,
          slabCm: 3.0,
          slabSqft: 69.1,
          slabSqm: 6.42,
          slabQuantity: 1,
          bundleCode: "169460TH",
          slabNetKg: 520.89,
          slabGrossKg: 533.87,
          blockCode: "TH42923",
          slabCostBasis: 967.43,
          slabSetRetailPrice: 1850.0,
        },
        "GET /api/slabs/:id must expose all 13 exact packing-list fields",
      );
      assert.equal(body.whId, Number(String(body.denCode).split(".")[0]), "SSOT warehouse/Den parity must hold");
    } finally {
      await fixture.cleanup();
      await cleanup();
    }
  });
});
