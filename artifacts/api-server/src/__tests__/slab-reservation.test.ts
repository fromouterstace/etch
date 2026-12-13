import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq } from "drizzle-orm";
import {
  birthstonesTable,
  bundlesTable,
  clientsTable,
  containersTable,
  db,
  movementMemosTable,
  quoteLineItemsTable,
  salesQuotesTable,
  slabsTable,
  systemUsersTable,
} from "@workspace/db";
import app from "../app.js";
import { createTestOrganization, createTestSession } from "./helpers/test-auth.js";

describe("API Contract — Atomic Slab Reservation (Location vs. Availability)", () => {
  let server: Server;
  let baseUrl: string;

  before(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("keeps physical bay denCode unchanged on reservation, blocks concurrent double-booking, and releases availability cleanly", async () => {
    const { org, cleanup } = await createTestOrganization();
    const repEmail = `reservation-rep-${org.id}@example.test`;
    const session = await createTestSession({ organizationId: org.id, role: "sales_rep", email: repEmail });
    await db
      .update(systemUsersTable)
      .set({ userCode: "SAL_SR_1" })
      .where(and(eq(systemUsersTable.organizationId, org.id), eq(systemUsersTable.email, repEmail)));
    try {
      const [bs] = await db
        .insert(birthstonesTable)
        .values({
          organizationId: org.id,
          supplierId: "BGS",
          supplierName: "Brazilian Granite Supply",
          stoneClassId: "QUA",
          stoneClassName: "Quartzite",
          stoneSpeciesId: "TAJ",
          stoneSpeciesName: "Taj Mahal",
          stoneFinishId: "POL",
          stoneFinishName: "Polished",
          birthstoneCode: "BGSQUATAJPOL",
          defaultPricePerSqFt: 110,
        })
        .returning();
      const [container] = await db
        .insert(containersTable)
        .values({
          organizationId: org.id,
          containerNumber: "MSCU7654321",
          vendorInvoiceNumber: "INV-RES-1",
          birthstoneId: bs!.id,
          qbrContainerId: "126.1.BGSQUATAJPOL",
          whId: 2,
          denCode: "2.1.3",
          movementStage: 15,
          status: 1,
        })
        .returning();
      const [bundle] = await db
        .insert(bundlesTable)
        .values({
          organizationId: org.id,
          containerId: container!.id,
          bundleSeq: 1,
          qbrBundleId: "126.1.BGSQUATAJPOL.1",
          qbrLeftRef: "126.1.BGSQUATAJPOL.1",
          whId: 2,
          denCode: "2.1.3",
          movementStage: 15,
          status: 1,
        })
        .returning();
      const [slab] = await db
        .insert(slabsTable)
        .values({
          organizationId: org.id,
          bundleId: bundle!.id,
          containerId: container!.id,
          birthstoneId: bs!.id,
          slabSeq: 1,
          qbrSlabId: "126.1.BGSQUATAJPOL.1.1",
          qbrRightRef: "126.1.BGSQUATAJPOL.1.1",
          slabWidth: 120,
          slabHeight: 72,
          slabSqft: 60,
          slabSetRetailPrice: 6600,
          whId: 2,
          whLocationId: 1,
          whSlot: 3,
          denCode: "2.1.3",
          originalDenCode: "2.1.3",
          movementStage: 15,
          status: 1,
        })
        .returning();

      const bodyA = JSON.stringify({
        clientName: "Alice Remodel",
        salesRepUserId: "SAL_SR_1",
        slabIds: [slab!.id],
      });
      const bodyB = JSON.stringify({
        clientName: "Bob Kitchens",
        salesRepUserId: "SAL_SR_1",
        slabIds: [slab!.id],
      });
      const [resA, resB] = await Promise.all([
        fetch(`${baseUrl}/api/quotes`, {
          method: "POST",
          headers: { ...session.headers, "Content-Type": "application/json" },
          body: bodyA,
        }),
        fetch(`${baseUrl}/api/quotes`, {
          method: "POST",
          headers: { ...session.headers, "Content-Type": "application/json" },
          body: bodyB,
        }),
      ]);

      const statuses = [resA.status, resB.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [201, 409]);

      const winner = resA.status === 201
        ? ((await resA.json()) as { quote: { id: number } })
        : ((await resB.json()) as { quote: { id: number } });
      const winnerId = winner.quote.id;

      const [reservedSlab] = await db.select().from(slabsTable).where(eq(slabsTable.id, slab!.id));
      assert.equal(reservedSlab?.denCode, "2.1.3");
      assert.equal(reservedSlab?.whId, 2);
      assert.equal(reservedSlab?.whLocationId, 1);
      assert.equal(reservedSlab?.whSlot, 3);
      assert.equal(reservedSlab?.activeQuoteId, winnerId);

      const pubWhileReserved = await fetch(`${baseUrl}/api/public/showroom/${org.slug}`);
      assert.equal(pubWhileReserved.status, 200);
      const pubReservedBody = (await pubWhileReserved.json()) as { totalAvailableSlabs: number };
      assert.equal(pubReservedBody.totalAvailableSlabs, 0);

      const closeRes = await fetch(`${baseUrl}/api/quotes/${winnerId}/transition`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "close_draft", performedBy: "SAL_SR_1" }),
      });
      assert.equal(closeRes.status, 200);

      const [releasedSlab] = await db.select().from(slabsTable).where(eq(slabsTable.id, slab!.id));
      assert.equal(releasedSlab?.denCode, "2.1.3");
      assert.equal(releasedSlab?.activeQuoteId, null);
      assert.equal(releasedSlab?.movementStage, 15);
    } finally {
      await db.delete(movementMemosTable).where(eq(movementMemosTable.organizationId, org.id));
      await db.delete(quoteLineItemsTable).where(eq(quoteLineItemsTable.organizationId, org.id));
      await db.delete(slabsTable).where(eq(slabsTable.organizationId, org.id));
      await db.delete(salesQuotesTable).where(eq(salesQuotesTable.organizationId, org.id));
      await db.delete(clientsTable).where(eq(clientsTable.organizationId, org.id));
      await db.delete(bundlesTable).where(eq(bundlesTable.organizationId, org.id));
      await db.delete(containersTable).where(eq(containersTable.organizationId, org.id));
      await db.delete(birthstonesTable).where(eq(birthstonesTable.organizationId, org.id));
      await session.cleanup();
      await cleanup();
    }
  });
});
