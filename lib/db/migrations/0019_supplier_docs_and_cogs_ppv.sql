-- Migration 0019: Enriched Supplier Invoices & Packing Lists + Line-Item Costing (COGS & Purchase Price Variance)
-- Reuses canonical tcf.stone_species, tcf.stone_classes, tcf.stone_finishes, inventory.bundles, and inventory.slabs.

-- 1. Enrich procurement.supplier_invoices
ALTER TABLE procurement.supplier_invoices
  ADD COLUMN IF NOT EXISTS discount_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_reason TEXT,
  ADD COLUMN IF NOT EXISTS place_of_issue TEXT,
  ADD COLUMN IF NOT EXISTS seller_tax_id TEXT,
  ADD COLUMN IF NOT EXISTS seller_address TEXT,
  ADD COLUMN IF NOT EXISTS buyer_name TEXT,
  ADD COLUMN IF NOT EXISTS buyer_address TEXT,
  ADD COLUMN IF NOT EXISTS consignee TEXT,
  ADD COLUMN IF NOT EXISTS notify_party TEXT,
  ADD COLUMN IF NOT EXISTS documents_to TEXT,
  ADD COLUMN IF NOT EXISTS subtotal NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS total_fob NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS freight NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS insurance NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS inland_freight NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS incoterm TEXT,
  ADD COLUMN IF NOT EXISTS incoterm_place TEXT,
  ADD COLUMN IF NOT EXISTS payment_amount NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS payment_due_date DATE,
  ADD COLUMN IF NOT EXISTS lc_number TEXT,
  ADD COLUMN IF NOT EXISTS nota_fiscal_number TEXT,
  ADD COLUMN IF NOT EXISTS bank_name TEXT,
  ADD COLUMN IF NOT EXISTS bank_account_number TEXT,
  ADD COLUMN IF NOT EXISTS bank_aba TEXT,
  ADD COLUMN IF NOT EXISTS bank_swift TEXT,
  ADD COLUMN IF NOT EXISTS total_crates INTEGER,
  ADD COLUMN IF NOT EXISTS total_slabs INTEGER,
  ADD COLUMN IF NOT EXISTS total_area_m2 NUMERIC(12,4),
  ADD COLUMN IF NOT EXISTS total_volume_m3 NUMERIC(10,3),
  ADD COLUMN IF NOT EXISTS net_weight_kg NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS gross_weight_kg NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS packing_origin TEXT,
  ADD COLUMN IF NOT EXISTS transport_mode TEXT,
  ADD COLUMN IF NOT EXISTS country_of_origin TEXT,
  ADD COLUMN IF NOT EXISTS port_of_loading TEXT,
  ADD COLUMN IF NOT EXISTS port_of_unloading TEXT,
  ADD COLUMN IF NOT EXISTS vessel_name TEXT,
  ADD COLUMN IF NOT EXISTS voyage_number TEXT,
  ADD COLUMN IF NOT EXISTS shipment_date DATE,
  ADD COLUMN IF NOT EXISTS bill_of_lading TEXT,
  ADD COLUMN IF NOT EXISTS booking_number TEXT,
  ADD COLUMN IF NOT EXISTS container_tare_kg INTEGER,
  ADD COLUMN IF NOT EXISTS seal_number TEXT,
  ADD COLUMN IF NOT EXISTS terminal TEXT,
  ADD COLUMN IF NOT EXISTS trucking_company TEXT,
  ADD COLUMN IF NOT EXISTS shipping_agency TEXT,
  ADD COLUMN IF NOT EXISTS wood_lot_number TEXT,
  ADD COLUMN IF NOT EXISTS remarks TEXT,
  ADD COLUMN IF NOT EXISTS prepared_by TEXT,
  ADD COLUMN IF NOT EXISTS department TEXT,
  ADD COLUMN IF NOT EXISTS form_code TEXT;

-- 2. Enrich procurement.supplier_invoice_items (reusing tcf.stone_species, tcf.stone_classes, tcf.stone_finishes)
ALTER TABLE procurement.supplier_invoice_items
  ADD COLUMN IF NOT EXISTS purchase_order TEXT,
  ADD COLUMN IF NOT EXISTS stone_species_id INTEGER REFERENCES tcf.stone_species(id),
  ADD COLUMN IF NOT EXISTS stone_class_id INTEGER REFERENCES tcf.stone_classes(id),
  ADD COLUMN IF NOT EXISTS finish_id INTEGER REFERENCES tcf.stone_finishes(id),
  ADD COLUMN IF NOT EXISTS grade TEXT,
  ADD COLUMN IF NOT EXISTS thickness_cm NUMERIC(4,1),
  ADD COLUMN IF NOT EXISTS discount_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS raw_description TEXT;

DO $$ BEGIN
  ALTER TABLE procurement.supplier_invoice_items
    ADD CONSTRAINT supplier_invoice_items_org_id_uq UNIQUE (organization_id, id);
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL;
END $$;

-- 3. Enrich procurement.supplier_packing_lists
ALTER TABLE procurement.supplier_packing_lists
  ADD COLUMN IF NOT EXISTS list_type TEXT NOT NULL DEFAULT 'FINAL',
  ADD COLUMN IF NOT EXISTS invoice_number TEXT,
  ADD COLUMN IF NOT EXISTS document_date DATE,
  ADD COLUMN IF NOT EXISTS purchase_order TEXT,
  ADD COLUMN IF NOT EXISTS container_number TEXT,
  ADD COLUMN IF NOT EXISTS vessel_name TEXT,
  ADD COLUMN IF NOT EXISTS voyage_number TEXT,
  ADD COLUMN IF NOT EXISTS etd DATE,
  ADD COLUMN IF NOT EXISTS eta DATE,
  ADD COLUMN IF NOT EXISTS exporter_name TEXT,
  ADD COLUMN IF NOT EXISTS importer_name TEXT,
  ADD COLUMN IF NOT EXISTS importer_address TEXT,
  ADD COLUMN IF NOT EXISTS importer_city TEXT,
  ADD COLUMN IF NOT EXISTS importer_state TEXT,
  ADD COLUMN IF NOT EXISTS importer_postal_code TEXT,
  ADD COLUMN IF NOT EXISTS importer_country TEXT,
  ADD COLUMN IF NOT EXISTS port_of_discharge TEXT,
  ADD COLUMN IF NOT EXISTS form_code TEXT;

DO $$ BEGIN
  ALTER TABLE procurement.supplier_packing_lists
    ADD CONSTRAINT supplier_packing_lists_list_type_chk CHECK (list_type IN ('PRE', 'FINAL'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE procurement.supplier_packing_lists
    ADD CONSTRAINT supplier_packing_lists_org_id_uq UNIQUE (organization_id, id);
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL;
END $$;

-- 4. New procurement.supplier_packing_list_bundles (reuses tcf.stone_species, tcf.stone_classes, tcf.stone_finishes)
CREATE TABLE IF NOT EXISTS procurement.supplier_packing_list_bundles (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL DEFAULT 1 REFERENCES tenants.organizations(id),
  supplier_packing_list_id INTEGER NOT NULL REFERENCES procurement.supplier_packing_lists(id) ON DELETE CASCADE,
  supplier_invoice_item_id INTEGER REFERENCES procurement.supplier_invoice_items(id),
  bundle_id INTEGER REFERENCES inventory.bundles(id),
  bundle_number TEXT NOT NULL,
  block_number TEXT,
  stone_species_id INTEGER REFERENCES tcf.stone_species(id),
  stone_class_id INTEGER REFERENCES tcf.stone_classes(id),
  finish_id INTEGER REFERENCES tcf.stone_finishes(id),
  grade TEXT,
  thickness_cm NUMERIC(4,1),
  raw_description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT supplier_packing_list_bundles_org_pl_bundle_uq UNIQUE (organization_id, supplier_packing_list_id, bundle_number),
  CONSTRAINT supplier_packing_list_bundles_org_id_uq UNIQUE (organization_id, id),
  CONSTRAINT supplier_packing_list_bundles_org_pl_fk FOREIGN KEY (organization_id, supplier_packing_list_id)
    REFERENCES procurement.supplier_packing_lists(organization_id, id) ON DELETE CASCADE,
  CONSTRAINT supplier_packing_list_bundles_org_bundle_fk FOREIGN KEY (organization_id, bundle_id)
    REFERENCES inventory.bundles(organization_id, id)
);

CREATE INDEX IF NOT EXISTS supplier_packing_list_bundles_org_pl_idx
  ON procurement.supplier_packing_list_bundles (organization_id, supplier_packing_list_id);

-- Enrich procurement.supplier_packing_list_items with metric dimensions + bundle link
ALTER TABLE procurement.supplier_packing_list_items
  ADD COLUMN IF NOT EXISTS packing_list_bundle_id INTEGER REFERENCES procurement.supplier_packing_list_bundles(id),
  ADD COLUMN IF NOT EXISTS length_m NUMERIC(6,2),
  ADD COLUMN IF NOT EXISTS height_m NUMERIC(6,2);

DO $$ BEGIN
  ALTER TABLE procurement.supplier_packing_list_items
    ADD CONSTRAINT supplier_packing_list_items_org_id_uq UNIQUE (organization_id, id);
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL;
END $$;

-- 5. New finance.standard_costs (reuses tcf.stone_species + tcf.stone_finishes)
CREATE TABLE IF NOT EXISTS finance.standard_costs (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES tenants.organizations(id),
  stone_species_id INTEGER NOT NULL REFERENCES tcf.stone_species(id),
  finish_id INTEGER REFERENCES tcf.stone_finishes(id),
  thickness_cm NUMERIC(4,1),
  cost_per_m2 NUMERIC(10,4) NOT NULL CHECK (cost_per_m2 >= 0),
  cost_per_sqft NUMERIC(10,4),
  currency TEXT NOT NULL DEFAULT 'USD',
  effective_from DATE NOT NULL,
  effective_to DATE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT standard_costs_effective_range_chk CHECK (effective_to IS NULL OR effective_to >= effective_from)
);

CREATE INDEX IF NOT EXISTS standard_costs_org_species_idx
  ON finance.standard_costs (organization_id, stone_species_id, finish_id, effective_from DESC);

-- 6. New finance.cost_allocations (spreads purchase / freight / duty / fees / brokerage / delivery onto slabs)
CREATE TABLE IF NOT EXISTS finance.cost_allocations (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES tenants.organizations(id),
  slab_id INTEGER NOT NULL REFERENCES inventory.slabs(id) ON DELETE CASCADE,
  packing_list_item_id INTEGER REFERENCES procurement.supplier_packing_list_items(id),
  cost_type TEXT NOT NULL CHECK (cost_type IN ('purchase', 'freight', 'duty', 'fees', 'brokerage', 'delivery')),
  source_table TEXT NOT NULL,
  source_id INTEGER,
  allocation_basis TEXT NOT NULL CHECK (allocation_basis IN ('direct', 'area_m2', 'weight_kg', 'value')),
  amount NUMERIC(12,4) NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT cost_allocations_org_slab_fk FOREIGN KEY (organization_id, slab_id)
    REFERENCES inventory.slabs(organization_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS cost_allocations_org_slab_type_idx
  ON finance.cost_allocations (organization_id, slab_id, cost_type);

-- 7. New finance.inventory_receipts (slab receipt verification & condition)
CREATE TABLE IF NOT EXISTS finance.inventory_receipts (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES tenants.organizations(id),
  slab_id INTEGER NOT NULL REFERENCES inventory.slabs(id) ON DELETE CASCADE,
  packing_list_item_id INTEGER REFERENCES procurement.supplier_packing_list_items(id),
  received_date DATE NOT NULL,
  condition TEXT NOT NULL DEFAULT 'ok' CHECK (condition IN ('ok', 'damaged', 'missing')),
  received_area_m2 NUMERIC(10,4) CHECK (received_area_m2 IS NULL OR received_area_m2 >= 0),
  location TEXT,
  notes TEXT,
  recorded_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT inventory_receipts_org_slab_fk FOREIGN KEY (organization_id, slab_id)
    REFERENCES inventory.slabs(organization_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS inventory_receipts_org_slab_idx
  ON finance.inventory_receipts (organization_id, slab_id, received_date DESC);

-- 8. New finance.inventory_issues (the COGS event — supports partial slabs)
CREATE TABLE IF NOT EXISTS finance.inventory_issues (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES tenants.organizations(id),
  slab_id INTEGER NOT NULL REFERENCES inventory.slabs(id),
  packing_list_item_id INTEGER REFERENCES procurement.supplier_packing_list_items(id),
  sales_invoice_id INTEGER REFERENCES sales.sales_invoices(id),
  issue_date DATE NOT NULL,
  issue_type TEXT NOT NULL CHECK (issue_type IN ('sale', 'job', 'scrap', 'adjustment')),
  sales_order_ref TEXT,
  area_m2 NUMERIC(10,4) NOT NULL CHECK (area_m2 > 0),
  cost_relieved NUMERIC(12,4) NOT NULL,
  notes TEXT,
  recorded_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT inventory_issues_org_slab_fk FOREIGN KEY (organization_id, slab_id)
    REFERENCES inventory.slabs(organization_id, id)
);

CREATE INDEX IF NOT EXISTS inventory_issues_org_slab_date_idx
  ON finance.inventory_issues (organization_id, slab_id, issue_date DESC);

-- 9. Enable and FORCE fail-closed Row-Level Security on all 5 new tenant-scoped tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'procurement.supplier_packing_list_bundles',
    'finance.standard_costs',
    'finance.cost_allocations',
    'finance.inventory_receipts',
    'finance.inventory_issues'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %s', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %s USING (
        current_setting(''app.rls_bypass'', true) = ''on''
        OR (
          NULLIF(current_setting(''app.current_organization_id'', true), '''') IS NOT NULL
          AND organization_id = NULLIF(current_setting(''app.current_organization_id'', true), '''')::integer
        )
      ) WITH CHECK (
        current_setting(''app.rls_bypass'', true) = ''on''
        OR (
          NULLIF(current_setting(''app.current_organization_id'', true), '''') IS NOT NULL
          AND organization_id = NULLIF(current_setting(''app.current_organization_id'', true), '''')::integer
        )
      )',
      tbl
    );
  END LOOP;
END $$;
