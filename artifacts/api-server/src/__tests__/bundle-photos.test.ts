import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { bundlePhotosTable, db } from "@workspace/db";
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

describe("Supplier bundle photo assignment", () => {
  it("groups the canonical invoice's photos by bundle and isolates other tenants", async () => {
    const { org, cleanup } = await createTestOrganization("Canonical THR Photo Test");
    const session = await createTestSession({ organizationId: org.id });
    const other = await createTestOrganization("Other Photo Tenant");
    const otherSession = await createTestSession({ organizationId: other.org.id });
    const fixture = await createInvoiceBundle(org.id);
    const objectPath = `/objects/orgs/${org.id}/uploads/${randomUUID()}`;
    try {
      const [photo] = await db.insert(bundlePhotosTable).values({
        organizationId: org.id,
        bundleId: fixture.bundleId,
        objectPath,
        fileName: "169460TH-front.jpg",
        contentType: "image/jpeg",
        size: 1024,
      }).returning();
      const response = await fetch(`${baseUrl}/api/suppliers/invoices/${fixture.invoiceId}/bundle-photos`, {
        headers: session.headers,
      });
      const body = await response.json() as {
        invoiceId: number;
        bundles: Array<{
          bundleId: number;
          bundleQbrId: string;
          supplierBundleCode: string | null;
          supplierBlockCode: string | null;
          photos: Array<{ id: number; imageUrl: string }>;
        }>;
      };
      assert.equal(response.status, 200);
      assert.equal(body.bundles[0]?.photos[0]?.imageUrl, `/api/storage/bundle-photos/${photo!.id}`);
      assert.ok("supplierBundleCode" in (body.bundles[0] ?? {}));
      assert.ok("supplierBlockCode" in (body.bundles[0] ?? {}));

      // Nonpublic Site 1 warehouse bundle photos must never be exposed via the public showroom route
      const publicLeak = await fetch(`${baseUrl}/api/public/showroom/${org.slug}/bundle-photos/${photo!.id}`);
      assert.equal(publicLeak.status, 404);

      const crossTenant = await fetch(`${baseUrl}/api/suppliers/invoices/${fixture.invoiceId}/bundle-photos`, {
        headers: otherSession.headers,
      });
      assert.equal(crossTenant.status, 404);
      const hiddenImage = await fetch(`${baseUrl}/api/storage/bundle-photos/${photo!.id}`, {
        headers: otherSession.headers,
      });
      assert.equal(hiddenImage.status, 404);
    } finally {
      await fixture.cleanup();
      await session.cleanup();
      await cleanup();
      await otherSession.cleanup();
      await other.cleanup();
    }
  });

  it("rejects a photo upload path issued for another organization", async () => {
    const { org, cleanup } = await createTestOrganization("Foreign Bundle Photo Test");
    const session = await createTestSession({ organizationId: org.id });
    const fixture = await createInvoiceBundle(org.id);
    try {
      const response = await fetch(`${baseUrl}/api/bundles/${fixture.bundleId}/photos`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          objectPath: `/objects/orgs/${org.id + 1}/uploads/${randomUUID()}`,
          fileName: "foreign.jpg",
          contentType: "image/jpeg",
          size: 1024,
        }),
      });
      assert.equal(response.status, 400);
    } finally {
      await fixture.cleanup();
      await session.cleanup();
      await cleanup();
    }
  });
});
