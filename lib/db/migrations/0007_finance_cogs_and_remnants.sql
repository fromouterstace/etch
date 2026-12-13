-- Migration 0007: Expand finance (landed cost allocations, append-only cost layers,
-- specific-identification COGS entries, pricing variances) and inventory.remnants.

CREATE TABLE IF NOT EXISTS inventory.remnants (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
  parent_slab_id integer NOT NULL REFERENCES inventory.slabs(id),
  remnant_code text NOT NULL,
  original_slab_sqft numeric(10, 4) NOT NULL,
  consumed_sqft numeric(10, 4) NOT NULL,
  remnant_sqft numeric(10, 4) NOT NULL,
  allocated_cost_cents bigint NOT NULL,
  consumed_cost_cents bigint NOT NULL,
  currency text NOT NULL DEFAULT 'USD',
  den_code text NOT NULL,
  status integer NOT NULL DEFAULT 1,
  notes text,
  created_by text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT remnants_org_parent_slab_fk
    FOREIGN KEY (organization_id, parent_slab_id)
    REFERENCES inventory.slabs (organization_id, id),
  CONSTRAINT remnants_sqft_positive_chk CHECK (original_slab_sqft > 0 AND remnant_sqft > 0 AND consumed_sqft >= 0),
  CONSTRAINT remnants_cost_nonnegative_chk CHECK (allocated_cost_cents >= 0 AND consumed_cost_cents >= 0),
  CONSTRAINT remnants_status_chk CHECK (status IN (-1, 1))
);
CREATE UNIQUE INDEX IF NOT EXISTS remnants_org_id_uq
  ON inventory.remnants (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS remnants_org_code_uidx
  ON inventory.remnants (organization_id, remnant_code);
CREATE INDEX IF NOT EXISTS remnants_org_parent_slab_idx
  ON inventory.remnants (organization_id, parent_slab_id);

CREATE TABLE IF NOT EXISTS finance.landed_cost_allocations (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
  supplier_invoice_id integer REFERENCES procurement.supplier_invoices(id),
  bundle_id integer REFERENCES inventory.bundles(id),
  cost_type text NOT NULL,
  total_amount_cents bigint NOT NULL,
  currency text NOT NULL DEFAULT 'USD',
  allocation_method text NOT NULL DEFAULT 'by_sqft',
  total_sqft_basis numeric(12, 4) NOT NULL,
  reference text,
  notes text,
  recorded_by text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT landed_cost_allocations_org_supplier_inv_fk
    FOREIGN KEY (organization_id, supplier_invoice_id)
    REFERENCES procurement.supplier_invoices (organization_id, id),
  CONSTRAINT landed_cost_allocations_org_bundle_fk
    FOREIGN KEY (organization_id, bundle_id)
    REFERENCES inventory.bundles (organization_id, id),
  CONSTRAINT landed_cost_allocations_type_chk CHECK (cost_type IN ('freight', 'duties', 'handling', 'customs', 'other')),
  CONSTRAINT landed_cost_allocations_amount_chk CHECK (total_amount_cents > 0 AND total_sqft_basis > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS landed_cost_allocations_org_id_uq
  ON finance.landed_cost_allocations (organization_id, id);
CREATE INDEX IF NOT EXISTS landed_cost_allocations_org_created_idx
  ON finance.landed_cost_allocations (organization_id, created_at);

CREATE TABLE IF NOT EXISTS finance.cost_layers (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
  slab_id integer NOT NULL REFERENCES inventory.slabs(id) ON DELETE CASCADE,
  landed_cost_allocation_id integer REFERENCES finance.landed_cost_allocations(id),
  layer_type text NOT NULL,
  amount_cents bigint NOT NULL,
  currency text NOT NULL DEFAULT 'USD',
  sqft_basis numeric(10, 4) NOT NULL,
  notes text,
  recorded_by text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT cost_layers_org_slab_fk
    FOREIGN KEY (organization_id, slab_id)
    REFERENCES inventory.slabs (organization_id, id) ON DELETE CASCADE,
  CONSTRAINT cost_layers_org_landed_alloc_fk
    FOREIGN KEY (organization_id, landed_cost_allocation_id)
    REFERENCES finance.landed_cost_allocations (organization_id, id),
  CONSTRAINT cost_layers_type_chk CHECK (
    layer_type IN ('purchase', 'freight', 'duties', 'handling', 'customs', 'other', 'remnant_split', 'correction')
  ),
  CONSTRAINT cost_layers_sqft_positive_chk CHECK (sqft_basis > 0)
);
CREATE INDEX IF NOT EXISTS cost_layers_org_slab_created_idx
  ON finance.cost_layers (organization_id, slab_id, created_at);

CREATE TABLE IF NOT EXISTS finance.cogs_entries (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
  slab_id integer NOT NULL REFERENCES inventory.slabs(id),
  sales_invoice_id integer REFERENCES sales.sales_invoices(id),
  remnant_id integer REFERENCES inventory.remnants(id),
  entry_type text NOT NULL DEFAULT 'sale',
  consumed_sqft numeric(10, 4) NOT NULL,
  cost_cents bigint NOT NULL,
  revenue_cents bigint NOT NULL DEFAULT 0,
  gross_margin_cents bigint NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'USD',
  notes text,
  recorded_by text NOT NULL,
  recognized_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT cogs_entries_org_slab_fk
    FOREIGN KEY (organization_id, slab_id)
    REFERENCES inventory.slabs (organization_id, id),
  CONSTRAINT cogs_entries_org_sales_inv_fk
    FOREIGN KEY (organization_id, sales_invoice_id)
    REFERENCES sales.sales_invoices (organization_id, id),
  CONSTRAINT cogs_entries_org_remnant_fk
    FOREIGN KEY (organization_id, remnant_id)
    REFERENCES inventory.remnants (organization_id, id),
  CONSTRAINT cogs_entries_type_chk CHECK (entry_type IN ('sale', 'job_consumption', 'adjustment', 'reversal')),
  CONSTRAINT cogs_entries_sqft_positive_chk CHECK (consumed_sqft > 0)
);
CREATE INDEX IF NOT EXISTS cogs_entries_org_recognized_idx
  ON finance.cogs_entries (organization_id, recognized_at);

CREATE TABLE IF NOT EXISTS finance.pricing_variances (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
  slab_id integer REFERENCES inventory.slabs(id),
  sales_invoice_id integer REFERENCES sales.sales_invoices(id),
  variance_type text NOT NULL,
  baseline_source text NOT NULL,
  expected_cents bigint NOT NULL,
  actual_cents bigint NOT NULL,
  variance_cents bigint NOT NULL,
  currency text NOT NULL DEFAULT 'USD',
  notes text,
  recorded_by text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT pricing_variances_org_slab_fk
    FOREIGN KEY (organization_id, slab_id)
    REFERENCES inventory.slabs (organization_id, id),
  CONSTRAINT pricing_variances_org_sales_inv_fk
    FOREIGN KEY (organization_id, sales_invoice_id)
    REFERENCES sales.sales_invoices (organization_id, id),
  CONSTRAINT pricing_variances_type_chk CHECK (variance_type IN ('purchase_price', 'freight', 'yield_waste', 'pricing')),
  CONSTRAINT pricing_variances_baseline_chk CHECK (
    baseline_source IN ('standard_cost', 'po_price', 'quote_price', 'expected_yield')
  )
);
CREATE INDEX IF NOT EXISTS pricing_variances_org_type_created_idx
  ON finance.pricing_variances (organization_id, variance_type, created_at);
