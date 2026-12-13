import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import {
  birthstonesTable,
  bundlesTable,
  containersTable,
  db,
  materialCodesTable,
  materialOrderCodesTable,
  materialOrdersTable,
  movementMemosTable,
  ordersTable,
  physicalContainersTable,
  slabsTable,
  stoneClassesTable,
  stoneFinishesTable,
  stoneSpeciesTable,
  stoneSuppliersTable,
  suppliersTable,
} from "@workspace/db";
import app from "../app.js";
import {
  extractPageTextForAudit,
  isEmptyDynamicInventoryShell,
  mergeAuditedInventoryItems,
  normalizeAuditedInventoryItems,
  splitInventoryAuditText,
  validatePublicInventoryUrl,
} from "../lib/onboarding-inventory-audit.js";
import { createTestOrganization, createTestSession } from "./helpers/test-auth.js";

describe("Onboarding Public Inventory Audit — Pure Unit Rules", () => {
  it("allows public http(s) inventory URLs and blocks private/loopback SSRF targets", () => {
    assert.equal(validatePublicInventoryUrl("https://stonehouse.example/inventory").ok, true);
    assert.equal(validatePublicInventoryUrl("stonehouse.example/slabs").ok, true);
    assert.equal(validatePublicInventoryUrl("http://localhost:8080/api").ok, false);
    assert.equal(validatePublicInventoryUrl("http://127.0.0.1/admin").ok, false);
    assert.equal(validatePublicInventoryUrl("http://169.254.169.254/latest/meta-data").ok, false);
    assert.equal(validatePublicInventoryUrl("http://10.0.0.5/internal").ok, false);
  });

  it("extracts readable page text and preserves JSON-LD while stripping scripts and styles", () => {
    const html = `
      <html><head><title>Live Stone Yard</title><style>.x{color:red}</style>
      <script type="application/ld+json">{"@type":"Product","name":"Taj Mahal"}</script>
      <script>window.secret = 123;</script></head>
      <body><h1>Taj Mahal Quartzite</h1><p>3 slabs available</p></body></html>
    `;
    const extracted = extractPageTextForAudit(html);
    assert.equal(extracted.pageTitle, "Live Stone Yard");
    assert.match(extracted.text, /Taj Mahal Quartzite/);
    assert.match(extracted.text, /STRUCTURED JSON-LD/);
    assert.doesNotMatch(extracted.text, /window\.secret/);
  });

  it("keeps CSV export rows readable for Claude to audit", () => {
    const csv = "Material,Finish,Slab ID,Length,Width,Price\nTaj Mahal,Polished,TM-001,120,74,3200";
    const extracted = extractPageTextForAudit(csv);
    assert.match(extracted.text, /Taj Mahal,Polished,TM-001,120,74,3200/);
  });

  it("recognizes an empty SlabWare inventory shell that loads rows dynamically", () => {
    const shell = '<div id="divPagina" class="FullInventory"></div><script>obterListaBundles()</script>';
    assert.equal(isEmptyDynamicInventoryShell(shell), true);
    assert.equal(isEmptyDynamicInventoryShell('<div id="divPagina"><article>Taj Mahal</article></div>'), false);
  });

  it("splits long inventory text without losing any characters", () => {
    const text = "alpha row\nbeta row\na very long inventory record";
    const chunks = splitInventoryAuditText(text, 12);
    assert.ok(chunks.every((chunk) => chunk.length <= 12));
    assert.equal(chunks.join(""), text);
  });

  it("merges repeated products found in separate inventory sections", () => {
    const merged = normalizeAuditedInventoryItems(mergeAuditedInventoryItems([
      { stoneClassName: "Quartzite", speciesName: "Taj Mahal", finishName: "Polished", slabCount: 2 },
      { stoneClassName: "quartzite", speciesName: "taj mahal", finishName: "polished", slabCount: 3 },
    ]));
    assert.equal(merged.length, 1);
    assert.equal(merged[0]!.slabCount, 5);
  });

  it("normalizes audited inventory items with editable 120x72 defaults and clamps quantities", () => {
    const items = normalizeAuditedInventoryItems([
      { speciesName: "Taj Mahal", stoneClassName: "Quartzite", slabCount: 3, salesQuotePrice: 0 },
      { speciesName: "", stoneClassName: "Marble" },
    ]);
    assert.equal(items.length, 1);
    assert.equal(items[0]!.lengthIn, 120);
    assert.equal(items[0]!.widthIn, 72);
    assert.equal(items[0]!.finishName, "Polished");
    assert.equal(items[0]!.slabCount, 3);
    assert.equal(items[0]!.salesQuotePrice, null);
  });
});

describe("API Contract — Onboarding Public Inventory Seed into Den 2.0.2", () => {
  let server: Server;
  let baseUrl = "";

  before(async () => {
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

  it("seeds approved slabs into Den 2.0.2 (Stage 14) and keeps them off the public showroom until slotted", async () => {
    const { org, cleanup } = await createTestOrganization("Onboarding Seed Stone");
    const session = await createTestSession({ organizationId: org.id, role: "owner" });

    try {
      const missingSourceRes = await fetch(`${baseUrl}/api/onboarding/audit-public-inventory`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      assert.equal(missingSourceRes.status, 400);

      const dynamicShellRes = await fetch(`${baseUrl}/api/onboarding/audit-public-inventory`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          content: '<div id="divPagina" class="FullInventory"></div><script>obterListaBundles()</script>',
        }),
      });
      assert.equal(dynamicShellRes.status, 422);
      const dynamicShellBody = (await dynamicShellRes.json()) as { code?: string };
      assert.equal(dynamicShellBody.code, "INVENTORY_SOURCE_IS_DYNAMIC_SHELL");

      const seedRes = await fetch(`${baseUrl}/api/onboarding/seed-inventory`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceUrl: "https://onboardingseed.example/live-slabs",
          items: [
            {
              stoneClassName: "Quartzite",
              speciesName: "Taj Mahal",
              finishName: "Polished",
              slabCount: 2,
              lengthIn: 120,
              widthIn: 72,
              salesQuotePrice: 3100,
              supplierName: "Onboarding Seed",
              notes: "3cm lot",
            },
          ],
        }),
      });
      assert.equal(seedRes.status, 201);
      const seeded = (await seedRes.json()) as {
        seededSlabs: number;
        seededBundles: number;
        denCode: string;
        movementStage: number;
      };
      assert.equal(seeded.seededSlabs, 2);
      assert.equal(seeded.seededBundles, 1);
      assert.equal(seeded.denCode, "2.0.2");
      assert.equal(seeded.movementStage, 14);

      // Verify Den 2.0.2 appears populated in /api/dens/map
      const mapRes = await fetch(`${baseUrl}/api/dens/map`, { headers: session.headers });
      assert.equal(mapRes.status, 200);
      const mapBody = (await mapRes.json()) as { slots: Array<{ denCode: string; slabCount: number }> };
      const den202 = mapBody.slots.find((s) => s.denCode === "2.0.2");
      assert.equal(den202?.slabCount, 2);

      // Verify 2.0.2 slabs are NOT prematurely published on /api/public/showroom/:slug
      const pubRes = await fetch(`${baseUrl}/api/public/showroom/${org.slug}`);
      assert.equal(pubRes.status, 200);
      const pubBody = (await pubRes.json()) as { totalAvailableSlabs: number };
      assert.equal(pubBody.totalAvailableSlabs, 0);

      // Verify canonical physical container & material order were dual-written
      const canonicalOrders = await db
        .select()
        .from(materialOrdersTable)
        .where(eq(materialOrdersTable.organizationId, org.id));
      const canonicalContainers = await db
        .select()
        .from(physicalContainersTable)
        .where(eq(physicalContainersTable.organizationId, org.id));
      assert.equal(canonicalOrders.length, 1);
      assert.equal(canonicalContainers.length, 1);
    } finally {
      await db.delete(movementMemosTable).where(eq(movementMemosTable.organizationId, org.id));
      await db.delete(slabsTable).where(eq(slabsTable.organizationId, org.id));
      await db.delete(bundlesTable).where(eq(bundlesTable.organizationId, org.id));
      await db.delete(materialOrdersTable).where(eq(materialOrdersTable.organizationId, org.id));
      await db.delete(physicalContainersTable).where(eq(physicalContainersTable.organizationId, org.id));
      await db.delete(containersTable).where(eq(containersTable.organizationId, org.id));
      await db.delete(ordersTable).where(eq(ordersTable.organizationId, org.id));
      await db.delete(materialOrderCodesTable).where(eq(materialOrderCodesTable.organizationId, org.id));
      await db.delete(materialCodesTable).where(eq(materialCodesTable.organizationId, org.id));
      await db.delete(stoneSpeciesTable).where(eq(stoneSpeciesTable.organizationId, org.id));
      await db.delete(stoneFinishesTable).where(eq(stoneFinishesTable.organizationId, org.id));
      await db.delete(stoneClassesTable).where(eq(stoneClassesTable.organizationId, org.id));
      await db.delete(stoneSuppliersTable).where(eq(stoneSuppliersTable.organizationId, org.id));
      await db.delete(birthstonesTable).where(eq(birthstonesTable.organizationId, org.id));
      await db.delete(suppliersTable).where(eq(suppliersTable.organizationId, org.id));
      await session.cleanup();
      await cleanup();
    }
  });
});
