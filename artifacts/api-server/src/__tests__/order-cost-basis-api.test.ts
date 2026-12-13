import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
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

describe("Settings overhead rates & Order Cost Basis API", () => {
  it("persists equipment wear & employment $/ft² rates on Settings, rejects negative rates, and isolates tenants", async () => {
    const { org, cleanup } = await createTestOrganization("Overhead Rate API Test");
    const session = await createTestSession({ organizationId: org.id });
    const other = await createTestOrganization("Other Overhead Tenant");
    const otherSession = await createTestSession({ organizationId: other.org.id });
    const fixture = await createInvoiceBundle(org.id);

    try {
      const badRes = await fetch(`${baseUrl}/api/settings/organization`, {
        method: "PATCH",
        headers: { ...session.headers, "content-type": "application/json" },
        body: JSON.stringify({ equipmentWearCostPerSqft: -0.1 }),
      });
      assert.equal(badRes.status, 400);

      const patchRes = await fetch(`${baseUrl}/api/settings/organization`, {
        method: "PATCH",
        headers: { ...session.headers, "content-type": "application/json" },
        body: JSON.stringify({ equipmentWearCostPerSqft: 0.45, employmentCostPerSqft: 0.55 }),
      });
      assert.equal(patchRes.status, 200);
      const patched = (await patchRes.json()) as { equipmentWearCostPerSqft: number; employmentCostPerSqft: number };
      assert.equal(patched.equipmentWearCostPerSqft, 0.45);
      assert.equal(patched.employmentCostPerSqft, 0.55);

      const costRes = await fetch(`${baseUrl}/api/finance/invoices/${fixture.invoiceId}/cost-basis`, {
        headers: session.headers,
      });
      assert.equal(costRes.status, 200);
      const report = (await costRes.json()) as {
        rates: { equipmentWearCostPerSqft: number; employmentCostPerSqft: number; combinedOverheadPerSqft: number };
        bundles: Array<{ bundleId: number }>;
      };
      assert.equal(report.rates.equipmentWearCostPerSqft, 0.45);
      assert.equal(report.rates.employmentCostPerSqft, 0.55);
      assert.equal(report.rates.combinedOverheadPerSqft, 1);
      assert.ok(report.bundles.some((b) => b.bundleId === fixture.bundleId));

      const crossTenant = await fetch(`${baseUrl}/api/finance/invoices/${fixture.invoiceId}/cost-basis`, {
        headers: otherSession.headers,
      });
      assert.equal(crossTenant.status, 404);
    } finally {
      await fixture.cleanup();
      await session.cleanup();
      await cleanup();
      await otherSession.cleanup();
      await other.cleanup();
    }
  });
});
