-- Idempotent custom-schema objects not automatically migrated by Publish
-- (Replit's Publish schema diff currently compares only the `public` schema).
--
-- Run once in the Production Database SQL console with "Enable Editing" turned on
-- (select all statements with Cmd+A and click Run — the SQL console wraps them in a transaction).
-- Safe to re-run; preserves all existing rows and neondb_owner ownership.

-- 1. Create the normalized TCF catalog schema and tables
CREATE SCHEMA IF NOT EXISTS tcf;

CREATE TABLE IF NOT EXISTS tcf.stone_suppliers (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES public.organizations(id),
  stone_supplier_id text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  country text,
  contact_name text,
  contact_email text,
  contact_phone text,
  created_at timestamp without time zone NOT NULL DEFAULT now(),
  CONSTRAINT stone_suppliers_code_format_chk CHECK (stone_supplier_id ~ '^[A-Z0-9]{3}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS stone_suppliers_org_code_uidx
  ON tcf.stone_suppliers (organization_id, stone_supplier_id);

CREATE TABLE IF NOT EXISTS tcf.stone_classes (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES public.organizations(id),
  stone_class_id text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  created_at timestamp without time zone NOT NULL DEFAULT now(),
  CONSTRAINT stone_classes_code_format_chk CHECK (stone_class_id ~ '^[A-Z0-9]{3}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS stone_classes_org_code_uidx
  ON tcf.stone_classes (organization_id, stone_class_id);

CREATE TABLE IF NOT EXISTS tcf.stone_species (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES public.organizations(id),
  stone_species_id text NOT NULL,
  stone_class_id text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  created_at timestamp without time zone NOT NULL DEFAULT now(),
  CONSTRAINT stone_species_code_format_chk CHECK (stone_species_id ~ '^[A-Z0-9]{3}$'),
  CONSTRAINT stone_species_org_class_fk
    FOREIGN KEY (organization_id, stone_class_id)
    REFERENCES tcf.stone_classes (organization_id, stone_class_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS stone_species_org_code_uidx
  ON tcf.stone_species (organization_id, stone_species_id);
CREATE UNIQUE INDEX IF NOT EXISTS stone_species_org_class_code_uidx
  ON tcf.stone_species (organization_id, stone_class_id, stone_species_id);

CREATE TABLE IF NOT EXISTS tcf.stone_finishes (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES public.organizations(id),
  stone_finish_id text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  created_at timestamp without time zone NOT NULL DEFAULT now(),
  CONSTRAINT stone_finishes_code_format_chk CHECK (stone_finish_id ~ '^[A-Z0-9]{3}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS stone_finishes_org_code_uidx
  ON tcf.stone_finishes (organization_id, stone_finish_id);

CREATE TABLE IF NOT EXISTS tcf.material_codes (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES public.organizations(id),
  material_code text NOT NULL,
  stone_class_id text NOT NULL,
  stone_species_id text NOT NULL,
  stone_finish_id text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  created_at timestamp without time zone NOT NULL DEFAULT now(),
  CONSTRAINT material_codes_code_format_chk CHECK (material_code ~ '^[A-Z0-9]{9}$'),
  CONSTRAINT material_codes_org_species_class_fk
    FOREIGN KEY (organization_id, stone_class_id, stone_species_id)
    REFERENCES tcf.stone_species (organization_id, stone_class_id, stone_species_id),
  CONSTRAINT material_codes_org_finish_fk
    FOREIGN KEY (organization_id, stone_finish_id)
    REFERENCES tcf.stone_finishes (organization_id, stone_finish_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS material_codes_org_code_uidx
  ON tcf.material_codes (organization_id, material_code);
CREATE UNIQUE INDEX IF NOT EXISTS material_codes_org_code_parts_uidx
  ON tcf.material_codes (organization_id, stone_class_id, stone_species_id, stone_finish_id);

CREATE TABLE IF NOT EXISTS tcf.material_order_codes (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES public.organizations(id),
  material_order_code text NOT NULL,
  stone_supplier_id text NOT NULL,
  material_code text NOT NULL,
  default_price_per_sq_ft double precision,
  created_at timestamp without time zone NOT NULL DEFAULT now(),
  CONSTRAINT material_order_codes_code_format_chk CHECK (material_order_code ~ '^[A-Z0-9]{12}$'),
  CONSTRAINT material_order_codes_org_supplier_fk
    FOREIGN KEY (organization_id, stone_supplier_id)
    REFERENCES tcf.stone_suppliers (organization_id, stone_supplier_id),
  CONSTRAINT material_order_codes_org_material_fk
    FOREIGN KEY (organization_id, material_code)
    REFERENCES tcf.material_codes (organization_id, material_code)
);
CREATE UNIQUE INDEX IF NOT EXISTS material_order_codes_org_code_uidx
  ON tcf.material_order_codes (organization_id, material_order_code);
CREATE UNIQUE INDEX IF NOT EXISTS material_order_codes_org_parts_uidx
  ON tcf.material_order_codes (organization_id, stone_supplier_id, material_code);

-- 2. Create normalized procurement tables (physical_containers & material_orders)
CREATE TABLE IF NOT EXISTS procurement.physical_containers (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES public.organizations(id),
  order_row_id integer REFERENCES procurement.orders(id),
  supplier_invoice_id integer REFERENCES procurement.supplier_invoices(id),
  container_id text NOT NULL,
  vendor_invoice_number text NOT NULL DEFAULT '',
  eta_date text,
  den_code text NOT NULL DEFAULT '0.0.0',
  movement_stage integer NOT NULL DEFAULT -2,
  status integer NOT NULL DEFAULT 1,
  created_at timestamp without time zone NOT NULL DEFAULT now(),
  CONSTRAINT physical_containers_id_format_chk CHECK (container_id ~ '^[A-Z]{4}[0-9]{7}$'),
  CONSTRAINT physical_containers_status_chk CHECK (status IN (-1, 1))
);
CREATE UNIQUE INDEX IF NOT EXISTS physical_containers_org_container_uidx
  ON procurement.physical_containers (organization_id, container_id);
CREATE INDEX IF NOT EXISTS physical_containers_order_row_idx
  ON procurement.physical_containers (organization_id, order_row_id);

CREATE TABLE IF NOT EXISTS procurement.material_orders (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES public.organizations(id),
  order_row_id integer REFERENCES procurement.orders(id),
  physical_container_row_id integer REFERENCES procurement.physical_containers(id),
  supplier_invoice_id integer REFERENCES procurement.supplier_invoices(id),
  material_order_id text NOT NULL,
  material_order_code text NOT NULL,
  bundle_count integer NOT NULL DEFAULT 0,
  slab_count integer NOT NULL DEFAULT 0,
  status integer NOT NULL DEFAULT 1,
  legacy_container_row_id integer,
  created_at timestamp without time zone NOT NULL DEFAULT now(),
  CONSTRAINT material_orders_counts_chk CHECK (bundle_count >= 0 AND slab_count >= 0),
  CONSTRAINT material_orders_id_format_chk CHECK (material_order_id ~ '^[0-9]+\.[0-9]+\.[A-Z0-9]{12}$'),
  CONSTRAINT material_orders_status_chk CHECK (status IN (-1, 1)),
  CONSTRAINT material_orders_org_material_order_code_fk
    FOREIGN KEY (organization_id, material_order_code)
    REFERENCES tcf.material_order_codes (organization_id, material_order_code)
);
CREATE INDEX IF NOT EXISTS material_orders_container_row_idx
  ON procurement.material_orders (organization_id, physical_container_row_id);
CREATE UNIQUE INDEX IF NOT EXISTS material_orders_org_business_id_uidx
  ON procurement.material_orders (organization_id, material_order_id);
CREATE UNIQUE INDEX IF NOT EXISTS material_orders_org_legacy_row_uidx
  ON procurement.material_orders (organization_id, legacy_container_row_id);

-- 3. Add missing columns & indexes on existing custom-schema tables
ALTER TABLE inventory.bundles
  ADD COLUMN IF NOT EXISTS material_order_row_id integer REFERENCES procurement.material_orders(id),
  ADD COLUMN IF NOT EXISTS physical_container_row_id integer REFERENCES procurement.physical_containers(id);
CREATE INDEX IF NOT EXISTS bundles_material_order_row_idx
  ON inventory.bundles (organization_id, material_order_row_id);
CREATE INDEX IF NOT EXISTS bundles_physical_container_row_idx
  ON inventory.bundles (organization_id, physical_container_row_id);

ALTER TABLE inventory.slabs
  ADD COLUMN IF NOT EXISTS material_order_row_id integer REFERENCES procurement.material_orders(id),
  ADD COLUMN IF NOT EXISTS physical_container_row_id integer REFERENCES procurement.physical_containers(id);
CREATE INDEX IF NOT EXISTS slabs_material_order_row_idx
  ON inventory.slabs (organization_id, material_order_row_id);
CREATE INDEX IF NOT EXISTS slabs_physical_container_row_idx
  ON inventory.slabs (organization_id, physical_container_row_id);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'procurement'
      AND table_name = 'supplier_invoice_items'
      AND column_name = 'material_order_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'procurement'
      AND table_name = 'supplier_invoice_items'
      AND column_name = 'legacy_material_order_row_id'
  ) THEN
    ALTER TABLE procurement.supplier_invoice_items
      RENAME COLUMN material_order_id TO legacy_material_order_row_id;
  END IF;
END $$;

ALTER TABLE procurement.supplier_invoice_items
  ADD COLUMN IF NOT EXISTS legacy_material_order_row_id integer REFERENCES procurement.containers(id),
  ADD COLUMN IF NOT EXISTS material_order_row_id integer REFERENCES procurement.material_orders(id);
CREATE INDEX IF NOT EXISTS supplier_invoice_items_material_order_row_idx
  ON procurement.supplier_invoice_items (organization_id, material_order_row_id);

ALTER TABLE sales.sales_invoices
  ADD COLUMN IF NOT EXISTS refund_window_hours integer,
  ADD COLUMN IF NOT EXISTS refund_window_configured boolean NOT NULL DEFAULT false;
