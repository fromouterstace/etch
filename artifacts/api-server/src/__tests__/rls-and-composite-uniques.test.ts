import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq, sql } from "drizzle-orm";
import {
  accountingSyncEventsTable,
  birthstonesTable,
  bundlesTable,
  clientsTable,
  cogsEntriesTable,
  containersTable,
  db,
  ensureTenantRlsPolicies,
  materialOrdersTable,
  physicalContainersTable,
  organizationFacilitiesTable,
  paymentTransactionsTable,
  quoteLineItemsTable,
  quoteEditEventsTable,
  movementMemosTable,
  materialOrderCodesTable,
  stoneSuppliersTable,
  salesInvoiceItemsTable,
  salesInvoicesTable,
  salesQuotesTable,
  suppliersTable,
  supplierContactsTable,
  slabsTable,
  systemUsersTable,
  TENANT_RLS_TABLES,
  ordersTable,
} from "@workspace/db";
import app from "../app.js";
import {
  createTestOrganization,
  createTestSession,
} from "./helpers/test-auth.js";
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

describe("Tenant Isolation — PostgreSQL RLS, Composite Uniques & Secondary Routes", () => {
  it("forces fail-closed PostgreSQL RLS across all tenant tables", async () => {
    const rlsRows = await db.execute(sql`
      SELECT CONCAT(n.nspname, '.', c.relname) AS qualified_name,
             c.relrowsecurity,
             c.relforcerowsecurity,
             pg_get_expr(policy.polqual, policy.polrelid) AS using_expression
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_policy policy ON policy.polrelid = c.oid AND policy.polname = 'tenant_isolation_policy'
      WHERE CONCAT(n.nspname, '.', c.relname) = ANY(ARRAY[${sql.join(TENANT_RLS_TABLES.map((t) => sql`${t}`), sql`, `)}])
    `);

    const byTable = new Map(
      (rlsRows.rows as Array<{
        qualified_name: string;
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
        using_expression: string | null;
      }>).map((r) => [
        r.qualified_name,
        r,
      ]),
    );
    for (const table of TENANT_RLS_TABLES) {
      const row = byTable.get(table);
      assert.equal(row?.relrowsecurity, true, `Expected RLS enabled on ${table}`);
      assert.equal(row?.relforcerowsecurity, true, `Expected forced RLS on ${table}`);
      assert.match(row?.using_expression ?? "", /tenant_rls_bypass/);
      assert.match(row?.using_expression ?? "", /current_organization_id/);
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

  it("keeps community clients and the Phase 3 invoice ledger linked", async () => {
    const tables = await db.execute(sql`
      SELECT CONCAT(table_schema, '.', table_name) AS qualified_name
      FROM information_schema.tables
      WHERE (table_schema, table_name) IN (
        ('community', 'clients'),
        ('sales', 'sales_invoices'),
        ('sales', 'sales_invoice_items'),
        ('payments', 'payment_transactions')
      )
    `);
    assert.deepEqual(
      (tables.rows as Array<{ qualified_name: string }>).map((row) => row.qualified_name).sort(),
      ["community.clients", "payments.payment_transactions", "sales.sales_invoice_items", "sales.sales_invoices"],
    );

    const constraints = await db.execute(sql`
      SELECT CONCAT(n.nspname, '.', r.relname) AS qualified_name,
             pg_get_constraintdef(c.oid) AS definition
      FROM pg_constraint c
      JOIN pg_class r ON r.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = r.relnamespace
      WHERE (n.nspname, r.relname) IN (
        ('sales', 'sales_quotes'),
        ('sales', 'quote_line_items'),
        ('sales', 'sales_invoices'),
        ('sales', 'sales_invoice_items'),
        ('payments', 'payment_transactions')
      )
    `);
    const definitions = (constraints.rows as Array<{ qualified_name: string; definition: string }>)
      .map((row) => `${row.qualified_name} ${row.definition}`)
      .join("\n");
    assert.match(definitions, /sales_quotes.*FOREIGN KEY \(client_id\).*community\.clients/i);
    assert.match(definitions, /quote_line_items.*FOREIGN KEY \(slab_id\).*inventory\.slabs/i);
    assert.match(definitions, /sales_invoices.*FOREIGN KEY \(source_quote_id\).*sales\.sales_quotes/i);
    assert.match(definitions, /sales_invoice_items.*FOREIGN KEY \(invoice_id\).*sales\.sales_invoices/i);
    assert.match(definitions, /payment_transactions.*FOREIGN KEY \(sales_invoice_id\).*sales\.sales_invoices/i);
  });

  it("isolates invoice reads by tenant and validates payment entries", async () => {
    const { org, cleanup } = await createTestOrganization("Invoice Ledger Tenant");
    const session = await createTestSession({ organizationId: org.id, role: "owner" });
    try {
      const list = await fetch(`${baseUrl}/api/invoices`, { headers: session.headers });
      assert.equal(list.status, 200);
      assert.deepEqual(await list.json(), { invoices: [] });

      const foreignInvoice = await fetch(`${baseUrl}/api/invoices/1`, { headers: session.headers });
      assert.equal(foreignInvoice.status, 404);

      const invalidPayment = await fetch(`${baseUrl}/api/invoices/1/payments`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ amount: -1, provider: "manual", paymentMethod: "cash" }),
      });
      assert.equal(invalidPayment.status, 400);
    } finally {
      await session.cleanup();
      await cleanup();
    }
  });

  it("returns zero canonical inventory rollups to a tenant with no inventory", async () => {
    const { org, cleanup } = await createTestOrganization("Empty Rollup Tenant");
    const session = await createTestSession({ organizationId: org.id, role: "owner" });
    try {
      const response = await fetch(`${baseUrl}/api/inventory/rollups`, { headers: session.headers });
      assert.equal(response.status, 200);
      const rollups = await response.json() as {
        totalOrders: number;
        totalMaterialOrders: number;
        totalBundles: number;
        totalSlabs: number;
        totalSquareFeet: number;
      };
      assert.deepEqual(
        [rollups.totalOrders, rollups.totalMaterialOrders, rollups.totalBundles, rollups.totalSlabs, rollups.totalSquareFeet],
        [0, 0, 0, 0, 0],
      );
    } finally {
      await session.cleanup();
      await cleanup();
    }
  });

  it("advances a physical container and its canonical material order together", async () => {
    const { org, cleanup } = await createTestOrganization("Manual Parent Order Tenant");
    const session = await createTestSession({ organizationId: org.id, role: "owner" });
    try {
      const [stone] = await db.insert(birthstonesTable).values({
        organizationId: org.id,
        supplierId: "AUD",
        supplierName: "Audit Supplier",
        stoneClassId: "QTE",
        stoneClassName: "Quartzite",
        stoneSpeciesId: "TAJ",
        stoneSpeciesName: "Taj Mahal",
        stoneFinishId: "POL",
        stoneFinishName: "Polished",
        birthstoneCode: "AUDQTETAJPOL",
        defaultPricePerSqFt: 100,
      }).returning();
      const response = await fetch(`${baseUrl}/api/containers`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          containerNumber: "AUDI0000001",
          vendorInvoiceNumber: `AUD-${org.id}-INV`,
          birthstoneId: stone!.id,
          bundleCount: 1,
          slabsPerBundle: 1,
        }),
      });
      assert.equal(response.status, 201);
      const [material] = await db.select().from(containersTable)
        .where(eq(containersTable.organizationId, org.id));
      assert.ok(material?.orderId);
      const [parent] = await db.select().from(ordersTable)
        .where(eq(ordersTable.id, material!.orderId!));
      const [bundle] = await db.select().from(bundlesTable)
        .where(eq(bundlesTable.containerId, material!.id));
      assert.equal(parent?.organizationId, org.id);
      assert.equal(bundle?.orderId, parent?.id);
      const [physicalBefore] = await db.select().from(physicalContainersTable)
        .where(eq(physicalContainersTable.organizationId, org.id));
      const mapBefore = await fetch(`${baseUrl}/api/dens/map`, { headers: session.headers });
      assert.equal(mapBefore.status, 200);
      const denMapBefore = await mapBefore.json() as {
        slots: Array<{ denCode: string; orders: Array<{ physicalContainerRowId: number | null }> }>;
      };
      const slot000 = denMapBefore.slots.find((slot) => slot.denCode === "0.0.0");
      assert.equal(slot000?.orders[0]?.physicalContainerRowId, physicalBefore!.id);
      const advance = await fetch(`${baseUrl}/api/physical-containers/${physicalBefore!.id}/advance`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ performedBy: "AUDIT_TEST" }),
      });
      assert.equal(advance.status, 200);
      const [physical] = await db.select().from(physicalContainersTable)
        .where(eq(physicalContainersTable.organizationId, org.id));
      const [updatedMaterial] = await db.select().from(containersTable)
        .where(eq(containersTable.id, material!.id));
      const [updatedBundle] = await db.select().from(bundlesTable)
        .where(eq(bundlesTable.containerId, material!.id));
      const [updatedSlab] = await db.select().from(slabsTable)
        .where(eq(slabsTable.bundleId, bundle!.id));
      assert.equal(physical?.movementStage, -1);
      assert.equal(physical?.denCode, "0.0.1");
      assert.equal(updatedMaterial?.movementStage, physical?.movementStage);
      assert.equal(updatedBundle?.movementStage, physical?.movementStage);
      assert.equal(updatedSlab?.movementStage, physical?.movementStage);
    } finally {
      await db.delete(movementMemosTable).where(eq(movementMemosTable.organizationId, org.id));
      await db.delete(slabsTable).where(eq(slabsTable.organizationId, org.id));
      await db.delete(bundlesTable).where(eq(bundlesTable.organizationId, org.id));
      await db.delete(materialOrdersTable).where(eq(materialOrdersTable.organizationId, org.id));
      await db.delete(physicalContainersTable).where(eq(physicalContainersTable.organizationId, org.id));
      await db.delete(containersTable).where(eq(containersTable.organizationId, org.id));
      await db.delete(ordersTable).where(eq(ordersTable.organizationId, org.id));
      await db.delete(materialOrderCodesTable).where(eq(materialOrderCodesTable.organizationId, org.id));
      await db.delete(stoneSuppliersTable).where(eq(stoneSuppliersTable.organizationId, org.id));
      await db.delete(birthstonesTable).where(eq(birthstonesTable.organizationId, org.id));
      await session.cleanup();
      await cleanup();
    }
  });

  it("serves invoice snapshots and records a payment through the API contract", async () => {
    const { org, cleanup } = await createTestOrganization("Invoice Snapshot Tenant");
    const repEmail = `invoice-rep-${org.id}@example.test`;
    const session = await createTestSession({ organizationId: org.id, role: "owner", email: repEmail });
    await db
      .update(systemUsersTable)
      .set({ userCode: "TST" })
      .where(and(eq(systemUsersTable.organizationId, org.id), eq(systemUsersTable.email, repEmail)));
    const inventory = await createInvoiceBundle(org.id);
    const [slab] = await db
      .select({ id: slabsTable.id, qbrSlabId: slabsTable.qbrSlabId })
      .from(slabsTable)
      .where(eq(slabsTable.bundleId, inventory.bundleId))
      .limit(1);
    const [quote] = await db
      .insert(salesQuotesTable)
      .values({
        organizationId: org.id,
        quoteCode: "TST120120261",
        clientName: "Snapshot Client",
        employeeInitials: "TST",
        salesRepUserId: "TST",
        stage: 2,
        subtotal: 100,
        totalAmount: 100,
      })
      .returning();
    const [invoice] = await db
      .insert(salesInvoicesTable)
      .values({
        organizationId: org.id,
        sourceQuoteId: quote!.id,
        invoiceCode: "112012026TST",
        quoteCode: quote!.quoteCode,
        clientName: "Snapshot Client",
        employeeInitials: "TST",
        salesRepUserId: "TST",
        status: "issued",
        currency: "USD",
        subtotal: 100,
        discountTotal: 0,
        salesTaxRatePercent: 0,
        salesTaxAmount: 0,
        processingFeeRatePercent: 0,
        processingFeeAmount: 0,
        cashTotal: 100,
        totalAmount: 100,
        pricingSnapshotVersion: 1,
        refundWindowHours: 24,
        refundWindowConfigured: true,
      })
      .returning();

    try {
      await db.insert(quoteLineItemsTable).values({
        organizationId: org.id,
        quoteId: quote!.id,
        lineNumber: 1,
        lineType: "inventory",
        slabId: slab!.id,
        description: "Test slab",
        amount: 100,
      });
      await db.insert(salesInvoiceItemsTable).values({
        organizationId: org.id,
        invoiceId: invoice!.id,
        lineNumber: 1,
        lineType: "inventory",
        slabId: slab!.id,
        slabQbrId: slab!.qbrSlabId,
        description: "Test slab",
        amount: 100,
      });
      await db.update(slabsTable)
        .set({ whId: 2, whLocationId: 0, whSlot: null, denCode: `2.0.5.${invoice!.invoiceCode}`, movementStage: 17, activeQuoteId: quote!.id })
        .where(eq(slabsTable.id, slab!.id));
      const edit = await fetch(`${baseUrl}/api/quotes/${quote!.id}/edit`, {
        method: "PATCH",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: "Corrected slab price",
          clientName: "Snapshot Client",
          clientEmail: null,
          clientPhone: null,
          shipToName: null,
          shipToCompany: null,
          shipToEmail: null,
          shipToPhone: null,
          shipToAddress: null,
          items: [{ lineType: "inventory", slabId: slab!.id, description: "Test slab, corrected", amount: 120 }],
        }),
      });
      assert.equal(edit.status, 200);
      const history = await fetch(`${baseUrl}/api/quotes/${quote!.id}/edit-history`, { headers: session.headers });
      const historyBody = await history.json() as { events: Array<{ reason: string }> };
      assert.equal(history.status, 200);
      assert.equal(historyBody.events[0]?.reason, "Corrected slab price");
      const list = await fetch(`${baseUrl}/api/invoices`, { headers: session.headers });
      const listBody = await list.json() as { invoices: Array<{ id: number }> };
      const detail = await fetch(`${baseUrl}/api/invoices/${invoice!.id}`, { headers: session.headers });
      const detailBody = await detail.json() as { invoice: { totalAmount: number }; items: Array<{ amount: number }> };
      assert.equal(detailBody.invoice.totalAmount, 120);
      assert.equal(detailBody.items[0]?.amount, 120);
      const [pendingCheckout] = await db.insert(paymentTransactionsTable).values({
        organizationId: org.id,
        salesInvoiceId: invoice!.id,
        provider: "stripe_connect",
        paymentMethod: "card",
        status: "pending",
        amount: 120,
        currency: "USD",
        recordedBy: "TST",
      }).returning();
      await db.update(salesInvoicesTable).set({ paymentUrl: "https://checkout.example.test" }).where(eq(salesInvoicesTable.id, invoice!.id));
      const cashWhileCheckoutIsPending = await fetch(`${baseUrl}/api/invoices/${invoice!.id}/payments`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ amount: 120, provider: "manual_cash", paymentMethod: "cash", status: "paid" }),
      });
      assert.equal(cashWhileCheckoutIsPending.status, 409);
      await db.delete(paymentTransactionsTable).where(eq(paymentTransactionsTable.id, pendingCheckout!.id));
      await db.update(salesInvoicesTable).set({ paymentUrl: null }).where(eq(salesInvoicesTable.id, invoice!.id));
      const overpayment = await fetch(`${baseUrl}/api/invoices/${invoice!.id}/payments`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ amount: 121, provider: "manual", paymentMethod: "cash", status: "paid" }),
      });
      assert.equal(overpayment.status, 400);
      const payment = await fetch(`${baseUrl}/api/invoices/${invoice!.id}/payments`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ amount: 120, provider: "manual", paymentMethod: "cash" }),
      });
      const paymentBody = await payment.json() as { invoiceStatus: string };
      const invalidRefund = await fetch(`${baseUrl}/api/invoices/${invoice!.id}/payments`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ amount: 121, provider: "manual", paymentMethod: "refund", status: "refunded", externalReference: "refund-too-large" }),
      });
      assert.equal(invalidRefund.status, 400);
      const refund = await fetch(`${baseUrl}/api/invoices/${invoice!.id}/payments`, {
        method: "POST",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ amount: 25, provider: "manual", paymentMethod: "refund", status: "refunded", externalReference: "refund-25" }),
      });
      const refundBody = await refund.json() as { invoiceStatus: string };
      const [movedSlab] = await db.select({
        denCode: slabsTable.denCode,
        movementStage: slabsTable.movementStage,
      }).from(slabsTable).where(eq(slabsTable.id, slab!.id));
      const memos = await db.select({ id: movementMemosTable.id }).from(movementMemosTable).where(and(
        eq(movementMemosTable.organizationId, org.id),
        eq(movementMemosTable.entityRef, slab!.qbrSlabId),
      ));
      assert.deepEqual(
        {
          listedInvoiceId: listBody.invoices[0]?.id,
          detailItemCount: detailBody.items.length,
          paymentStatus: payment.status,
          invoiceStatus: paymentBody.invoiceStatus,
          refundStatus: refund.status,
          invoiceStatusAfterRefund: refundBody.invoiceStatus,
          denCode: movedSlab?.denCode,
          movementStage: movedSlab?.movementStage,
          memoCount: memos.length,
        },
        {
          listedInvoiceId: invoice!.id,
          detailItemCount: 1,
          paymentStatus: 201,
          invoiceStatus: "paid",
          refundStatus: 201,
          invoiceStatusAfterRefund: "partially_paid",
          denCode: "3.0.0",
          movementStage: 19,
          memoCount: 2,
        },
      );
    } finally {
      await session.cleanup();
      await db.delete(quoteEditEventsTable).where(eq(quoteEditEventsTable.organizationId, org.id));
      await db.delete(paymentTransactionsTable).where(eq(paymentTransactionsTable.organizationId, org.id));
      await db.delete(movementMemosTable).where(eq(movementMemosTable.organizationId, org.id));
      await db.delete(accountingSyncEventsTable).where(eq(accountingSyncEventsTable.organizationId, org.id));
      await db.delete(cogsEntriesTable).where(eq(cogsEntriesTable.organizationId, org.id));
      await db.delete(salesInvoiceItemsTable).where(eq(salesInvoiceItemsTable.organizationId, org.id));
      await db.delete(salesInvoicesTable).where(eq(salesInvoicesTable.organizationId, org.id));
      await db.delete(quoteLineItemsTable).where(eq(quoteLineItemsTable.organizationId, org.id));
      await db.update(slabsTable).set({ activeQuoteId: null }).where(eq(slabsTable.id, slab!.id));
      await db.delete(salesQuotesTable).where(eq(salesQuotesTable.organizationId, org.id));
      await db.delete(clientsTable).where(eq(clientsTable.organizationId, org.id));
      await inventory.cleanup();
      await cleanup();
    }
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

  it("enforces zero nullable organization_id columns across all schemas and houses identity in tenants/users", async () => {
    // tenants.onboarding_assistant_states is intentionally user-bound before org creation
    // and tenant-bound once the user creates their organization during Step 1.
    const nullableCols = await db.execute(sql`
      SELECT c.table_schema, c.table_name
      FROM information_schema.columns c
      JOIN information_schema.tables t
        ON t.table_schema = c.table_schema
       AND t.table_name = c.table_name
       AND t.table_type = 'BASE TABLE'
      WHERE c.table_schema NOT IN ('pg_catalog', 'information_schema', 'stripe')
        AND NOT (c.table_schema = 'tenants' AND c.table_name = 'onboarding_assistant_states')
        AND c.column_name = 'organization_id'
        AND c.is_nullable = 'YES'
    `);
    assert.deepEqual(nullableCols.rows, []);

    const identityTables = await db.execute(sql`
      SELECT CONCAT(table_schema, '.', table_name) AS qualified_name
      FROM information_schema.tables
      WHERE (table_schema, table_name) IN (
        ('tenants', 'organizations'),
        ('tenants', 'organization_memberships'),
        ('tenants', 'tenant_feature_flag_overrides'),
        ('tenants', 'tenant_seo_audits'),
        ('users', 'users'),
        ('users', 'system_users'),
        ('users', 'platform_admin_roles')
      )
    `);
    assert.equal(identityTables.rows.length, 7);
  });

  it("blocks cross-tenant parent references via composite foreign keys even outside RLS", async () => {
    const { org: orgA, cleanup: cleanupA } = await createTestOrganization("Composite FK Tenant A");
    const { org: orgB, cleanup: cleanupB } = await createTestOrganization("Composite FK Tenant B");
    try {
      const [supA] = await db
        .insert(suppliersTable)
        .values({ organizationId: orgA.id, supplierCode: "CFK", name: "Tenant A Supplier" })
        .returning();
      await assert.rejects(
        () =>
          db.insert(supplierContactsTable).values({
            organizationId: orgB.id,
            supplierId: supA!.id,
            name: "Cross-Tenant Contact",
          }),
        (err: unknown) => {
          const e = err as { message?: string; cause?: { message?: string; constraint?: string } };
          const text = `${e?.message ?? ""} ${e?.cause?.message ?? ""} ${e?.cause?.constraint ?? ""}`;
          return /supplier_contacts_org_supplier_fk/i.test(text);
        },
      );
    } finally {
      await db.delete(supplierContactsTable).where(eq(supplierContactsTable.organizationId, orgA.id));
      await db.delete(suppliersTable).where(eq(suppliersTable.organizationId, orgA.id));
      await cleanupA();
      await cleanupB();
    }
  });
});
