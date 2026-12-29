import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { asc, eq } from "drizzle-orm";
import {
  birthstonesTable,
  bundlesTable,
  clientsTable,
  containersTable,
  db,
  movementMemosTable,
  quoteEditEventsTable,
  quoteLineItemsTable,
  salesInvoiceItemsTable,
  salesInvoicesTable,
  salesQuotesTable,
  shipToContactsTable,
  slabsTable,
  systemUsersTable,
} from "@workspace/db";
import app from "../app.js";
import { createTestOrganization, createTestSession, type TestSessionHandle } from "./helpers/test-auth.js";

let server: Server;
let baseUrl = "";

before(async () => {
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

async function createStock(organizationId: number) {
  const [stone] = await db.insert(birthstonesTable).values({
    organizationId, supplierId: "THR", supplierName: "Thor Granitos",
    stoneClassId: "QTE", stoneClassName: "Quartzite", stoneSpeciesId: "TAJ", stoneSpeciesName: "Taj Mahal",
    stoneFinishId: "POL", stoneFinishName: "Polished", birthstoneCode: "THRQTETAJPOL", defaultPricePerSqFt: 45,
  }).returning();
  const place = { organizationId, whId: 2, denCode: "2.1.4", movementStage: 15, status: 1 };
  const [container] = await db.insert(containersTable).values({
    ...place, containerNumber: "FCIU6384095", vendorInvoiceNumber: "TH-0236/25",
    birthstoneId: stone!.id, qbrContainerId: "126.1.THRQTETAJPOL",
  }).returning();
  const [bundle] = await db.insert(bundlesTable).values({
    ...place, containerId: container!.id, bundleSeq: 1,
    qbrBundleId: "126.1.THRQTETAJPOL.1", qbrLeftRef: "126.1.THRQTETAJPOL.1",
  }).returning();
  return db.insert(slabsTable).values([1, 2].map((seq) => ({
    ...place, bundleId: bundle!.id, containerId: container!.id, birthstoneId: stone!.id, slabSeq: seq,
    qbrSlabId: `126.1.THRQTETAJPOL.1.${seq}`, qbrRightRef: `126.1.THRQTETAJPOL.1.${seq}`,
    slabWidth: 120, slabHeight: 72, slabSqft: 60, whLocationId: 1, whSlot: 4, originalDenCode: "2.1.4",
  }))).returning();
}

/** A quote holding the first slab, ready to be edited by its own sales rep. */
async function createFixture() {
  const { org, cleanup } = await createTestOrganization("Quote Edit Tenant");
  const email = `quote-edit-${org.id}@example.test`;
  const session = await createTestSession({ organizationId: org.id, role: "owner", email });
  await db.update(systemUsersTable).set({ userCode: "TST" }).where(eq(systemUsersTable.organizationId, org.id));
  const [held, spare] = await createStock(org.id);
  const [quote] = await db.insert(salesQuotesTable).values({
    organizationId: org.id, quoteCode: "TST120120261", clientName: "Edit Client",
    employeeInitials: "TST", salesRepUserId: "TST", stage: 1, subtotal: 100, totalAmount: 100,
  }).returning();
  await db.insert(quoteLineItemsTable).values({
    organizationId: org.id, quoteId: quote!.id, lineNumber: 1, lineType: "inventory",
    slabId: held!.id, description: "Held slab", amount: 100,
  });
  await db.update(slabsTable).set({ activeQuoteId: quote!.id, movementStage: 16 }).where(eq(slabsTable.id, held!.id));
  const destroy = () => destroyFixture(org.id, session, cleanup);
  return { org, session, held: held!, spare: spare!, quote: quote!, destroy };
}

async function destroyFixture(organizationId: number, session: TestSessionHandle, cleanup: () => Promise<void>) {
  const tables = [
    quoteEditEventsTable, movementMemosTable, salesInvoiceItemsTable, salesInvoicesTable, quoteLineItemsTable,
    slabsTable, salesQuotesTable, shipToContactsTable, clientsTable, bundlesTable, containersTable, birthstonesTable,
  ];
  for (const table of tables) await db.delete(table).where(eq(table.organizationId, organizationId));
  await session.cleanup();
  await cleanup();
}

async function createInvoice(fixture: Awaited<ReturnType<typeof createFixture>>) {
  const { org, quote } = fixture;
  const [invoice] = await db.insert(salesInvoicesTable).values({
    organizationId: org.id, sourceQuoteId: quote.id, invoiceCode: "112012026TST", quoteCode: quote.quoteCode,
    clientName: "Edit Client", employeeInitials: "TST", salesRepUserId: "TST", status: "issued", currency: "USD",
    subtotal: 100, discountTotal: 0, salesTaxRatePercent: 10, salesTaxAmount: 10, processingFeeRatePercent: 3,
    processingFeeAmount: 3.3, cashTotal: 110, totalAmount: 113.3, pricingSnapshotVersion: 1,
    refundWindowHours: 24, refundWindowConfigured: true,
  }).returning();
  return invoice!;
}

const slabLine = (slabId: number, amount = 200) => ({ lineType: "inventory", slabId, description: " Slab ", amount });
const discountLine = { lineType: "sales_metadata", slabId: null, description: "Discount", amount: -20 };
const SHIP_TO = {
  shipToName: "Dana Site", shipToCompany: "Site Co", shipToEmail: "dana@example.test",
  shipToPhone: "555-0100", shipToAddress: "1 Yard Rd",
};

function edit(fixture: Awaited<ReturnType<typeof createFixture>>, items: unknown[], extra: object = SHIP_TO) {
  return fetch(`${baseUrl}/api/quotes/${fixture.quote.id}/edit`, {
    method: "PATCH",
    headers: { ...fixture.session.headers, "Content-Type": "application/json" },
    body: JSON.stringify({ reason: "Swap slab", clientName: "Edit Client", clientEmail: null, clientPhone: null, ...extra, items }),
  });
}

describe("Audited quote edit", () => {
  it("swaps the held slab, re-totals the quote and records the audit trail", async () => {
    const fixture = await createFixture();
    const { held, spare, quote } = fixture;
    try {
      const res = await edit(fixture, [slabLine(spare.id), discountLine]);
      assert.equal(res.status, 200);
      const slabs = await db.select().from(slabsTable).where(eq(slabsTable.organizationId, fixture.org.id)).orderBy(asc(slabsTable.slabSeq));
      assert.deepEqual(slabs.map((s) => [s.activeQuoteId, s.movementStage]), [[null, 15], [quote.id, 16]]);
      const lines = await db.select().from(quoteLineItemsTable).where(eq(quoteLineItemsTable.quoteId, quote.id)).orderBy(asc(quoteLineItemsTable.lineNumber));
      assert.deepEqual(lines.map((l) => [l.lineNumber, l.slabId, l.description, l.amount]), [[1, spare.id, "Slab", 200], [2, null, "Discount", -20]]);
      const [saved] = await db.select().from(salesQuotesTable).where(eq(salesQuotesTable.id, quote.id));
      assert.deepEqual([saved!.subtotal, saved!.discountTotal, saved!.totalAmount, saved!.shipToName], [200, 20, 180, "Dana Site"]);
      assert.ok(saved!.shipToContactId);
      const memos = await db.select().from(movementMemosTable).where(eq(movementMemosTable.organizationId, fixture.org.id));
      assert.deepEqual(memos.map((m) => m.entityId).sort(), [held.id, spare.id].sort());
      const [event] = await db.select().from(quoteEditEventsTable).where(eq(quoteEditEventsTable.quoteId, quote.id));
      assert.deepEqual([event!.reason, event!.actorUserCode], ["Swap slab", "TST"]);
    } finally {
      await fixture.destroy();
    }
  });

  it("re-prices an issued invoice with tax and fee lines and reuses the Ship To", async () => {
    const fixture = await createFixture();
    try {
      const invoice = await createInvoice(fixture);
      assert.equal((await edit(fixture, [slabLine(fixture.held.id), discountLine])).status, 200);
      assert.equal((await edit(fixture, [slabLine(fixture.held.id), discountLine], { ...SHIP_TO, shipToPhone: "555-0199" })).status, 200);
      const lines = await db.select().from(salesInvoiceItemsTable).where(eq(salesInvoiceItemsTable.invoiceId, invoice.id)).orderBy(asc(salesInvoiceItemsTable.lineNumber));
      assert.deepEqual(lines.map((l) => [l.lineNumber, l.amount, l.slabSqFt]), [[1, 200, 60], [2, -20, null], [4, 18, null], [6, 5.94, null]]);
      const [saved] = await db.select().from(salesInvoicesTable).where(eq(salesInvoicesTable.id, invoice.id));
      assert.deepEqual([saved!.subtotal, saved!.totalAmount, saved!.pricingSnapshotVersion], [200, 203.94, 3]);
      const contacts = await db.select().from(shipToContactsTable).where(eq(shipToContactsTable.organizationId, fixture.org.id));
      assert.deepEqual(contacts.map((c) => c.phone), ["555-0199"]);
    } finally {
      await fixture.destroy();
    }
  });

  it("refuses bad slab lines and records that have checkout activity", async () => {
    const fixture = await createFixture();
    try {
      const refusal = async (res: Response) => [res.status, ((await res.json()) as { error: string }).error];
      const id = fixture.held.id;
      assert.deepEqual(await refusal(await edit(fixture, [slabLine(id), slabLine(id)])), [400, "Keep at least one slab and include each slab only once."]);
      assert.deepEqual(await refusal(await edit(fixture, [slabLine(id, 0)])), [400, "Slab lines need a slab and positive price; other lines cannot reference a slab."]);
      await db.update(salesQuotesTable).set({ paymentUrl: "https://checkout.example.test" }).where(eq(salesQuotesTable.id, fixture.quote.id));
      assert.equal((await edit(fixture, [slabLine(id)])).status, 409);
      await db.update(salesQuotesTable).set({ paymentUrl: null, stage: 3 }).where(eq(salesQuotesTable.id, fixture.quote.id));
      assert.deepEqual(await refusal(await edit(fixture, [slabLine(id)])), [409, "Only open drafts, quotes, and unpaid invoices can be edited."]);
    } finally {
      await fixture.destroy();
    }
  });
});
