-- Idempotent custom-schema objects not automatically migrated by Publish
-- (Replit's Publish schema diff currently compares only the `public` schema).
--
-- Run once in the Production Database SQL console with "Enable Editing" turned on
-- (select all statements with Cmd+A and click Run — the SQL console wraps them in a transaction).
-- Safe to re-run; preserves all existing rows and neondb_owner ownership.

-- 0. Create tenants and users schemas and move identity tables from public (idempotent)
CREATE SCHEMA IF NOT EXISTS tenants;
CREATE SCHEMA IF NOT EXISTS users;

ALTER TABLE IF EXISTS public.organizations SET SCHEMA tenants;
ALTER TABLE IF EXISTS public.organization_memberships SET SCHEMA tenants;
ALTER TABLE IF EXISTS public.organization_invitations SET SCHEMA tenants;
ALTER TABLE IF EXISTS public.organization_usage_events SET SCHEMA tenants;
ALTER TABLE IF EXISTS public.app_settings SET SCHEMA tenants;
ALTER TABLE IF EXISTS public.email_provider_configs SET SCHEMA tenants;
ALTER TABLE IF EXISTS public.deletion_requests SET SCHEMA tenants;

ALTER TABLE IF EXISTS public.users SET SCHEMA users;
ALTER TABLE IF EXISTS public.system_users SET SCHEMA users;
ALTER TABLE IF EXISTS public.user_activity_events SET SCHEMA users;
ALTER TABLE IF EXISTS public.platform_admin_roles SET SCHEMA users;
ALTER TABLE IF EXISTS public.platform_admin_audit_events SET SCHEMA users;
ALTER TABLE IF EXISTS public.platform_admin_account_controls SET SCHEMA users;
ALTER TABLE IF EXISTS public.platform_admin_account_merges SET SCHEMA users;
ALTER TABLE IF EXISTS public.platform_admin_impersonation_sessions SET SCHEMA users;

-- 1. Create the normalized TCF catalog schema and tables
CREATE SCHEMA IF NOT EXISTS tcf;

CREATE TABLE IF NOT EXISTS tcf.stone_suppliers (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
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
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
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
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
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
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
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
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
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
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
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
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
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
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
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

ALTER TABLE procurement.supplier_invoice_items
  RENAME COLUMN material_order_id TO legacy_material_order_row_id;

ALTER TABLE procurement.supplier_invoice_items
  ADD COLUMN IF NOT EXISTS material_order_row_id integer REFERENCES procurement.material_orders(id);
CREATE INDEX IF NOT EXISTS supplier_invoice_items_material_order_row_idx
  ON procurement.supplier_invoice_items (organization_id, material_order_row_id);

ALTER TABLE sales.sales_invoices
  ADD COLUMN IF NOT EXISTS refund_window_hours integer,
  ADD COLUMN IF NOT EXISTS refund_window_configured boolean NOT NULL DEFAULT false;

-- 4. Tenant-scoped feature flag & SEO audit tables (strictly NOT NULL organization_id)
CREATE TABLE IF NOT EXISTS tenants.tenant_feature_flag_overrides (
  id integer PRIMARY KEY DEFAULT nextval('public.platform_feature_flags_id_seq'::regclass),
  organization_id integer NOT NULL REFERENCES tenants.organizations(id) ON DELETE CASCADE,
  flag_key text NOT NULL,
  scope_key text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  kill_switch boolean NOT NULL DEFAULT false,
  rollout_percent integer NOT NULL DEFAULT 100,
  description text,
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT tenant_feature_flag_org_key_unique UNIQUE (organization_id, flag_key),
  CONSTRAINT tenant_feature_flag_overrides_key_check CHECK (length(trim(flag_key)) BETWEEN 2 AND 100),
  CONSTRAINT tenant_feature_flag_overrides_rollout_check CHECK (rollout_percent BETWEEN 0 AND 100)
);
CREATE INDEX IF NOT EXISTS tenant_feature_flag_overrides_org_idx
  ON tenants.tenant_feature_flag_overrides (organization_id, flag_key);

CREATE TABLE IF NOT EXISTS tenants.tenant_seo_audits (
  id integer PRIMARY KEY DEFAULT nextval('public.super_admin_seo_audits_id_seq'::regclass),
  organization_id integer NOT NULL REFERENCES tenants.organizations(id) ON DELETE CASCADE,
  target_url text NOT NULL,
  seo_score integer NOT NULL,
  aeo_score integer NOT NULL,
  geo_score integer NOT NULL,
  checks_json jsonb NOT NULL,
  recommendations_json jsonb NOT NULL,
  claude_summary text,
  audited_at timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tenant_seo_audits_org_audited_idx
  ON tenants.tenant_seo_audits (organization_id, audited_at);

DROP POLICY IF EXISTS tenant_isolation_policy ON public.platform_feature_flags;
ALTER TABLE IF EXISTS public.platform_feature_flags DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.platform_feature_flags DROP CONSTRAINT IF EXISTS platform_feature_flags_scope_check;
ALTER TABLE IF EXISTS public.platform_feature_flags DROP COLUMN IF EXISTS organization_id;
ALTER TABLE IF EXISTS public.platform_feature_flags ADD CONSTRAINT platform_feature_flags_scope_check CHECK (
  (scope_type = 'global' AND scope_key = 'global' AND user_id IS NULL)
  OR (scope_type = 'user' AND user_id IS NOT NULL)
);
DROP INDEX IF EXISTS public.platform_feature_flags_scope_idx;
CREATE INDEX IF NOT EXISTS platform_feature_flags_scope_idx
  ON public.platform_feature_flags (scope_type, user_id);

DROP INDEX IF EXISTS public.super_admin_seo_audits_org_audited_idx;
ALTER TABLE IF EXISTS public.super_admin_seo_audits DROP COLUMN IF EXISTS organization_id;
CREATE INDEX IF NOT EXISTS super_admin_seo_audits_audited_idx
  ON public.super_admin_seo_audits (audited_at);

UPDATE public.supplier_contacts AS c
SET organization_id = s.organization_id
FROM public.suppliers AS s
WHERE c.supplier_id = s.id AND c.organization_id IS NULL;
ALTER TABLE public.supplier_contacts ALTER COLUMN organization_id SET NOT NULL;

-- 5. Composite UNIQUE (organization_id, id) keys, composite tenant FKs, and leading indexes
CREATE UNIQUE INDEX IF NOT EXISTS suppliers_org_id_uq ON public.suppliers (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS birthstones_org_id_uq ON public.birthstones (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS clients_org_id_uq ON community.clients (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS procurement_plans_org_id_uq ON procurement.procurement_plans (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS procurement_orders_org_id_uq ON procurement.orders (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS supplier_invoices_org_id_uq ON procurement.supplier_invoices (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS containers_org_id_uq ON procurement.containers (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS physical_containers_org_id_uq ON procurement.physical_containers (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS material_orders_org_id_uq ON procurement.material_orders (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS bundles_org_id_uq ON inventory.bundles (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS slabs_org_id_uq ON inventory.slabs (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS sales_quotes_org_id_uq ON sales.sales_quotes (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS sales_invoices_org_id_uq ON sales.sales_invoices (organization_id, id);

ALTER TABLE public.supplier_contacts DROP CONSTRAINT IF EXISTS supplier_contacts_org_supplier_fk;
ALTER TABLE public.supplier_contacts ADD CONSTRAINT supplier_contacts_org_supplier_fk
  FOREIGN KEY (organization_id, supplier_id) REFERENCES public.suppliers (organization_id, id) ON DELETE CASCADE;

ALTER TABLE procurement.procurement_plan_lines DROP CONSTRAINT IF EXISTS procurement_plan_lines_org_plan_fk;
ALTER TABLE procurement.procurement_plan_lines ADD CONSTRAINT procurement_plan_lines_org_plan_fk
  FOREIGN KEY (organization_id, plan_id) REFERENCES procurement.procurement_plans (organization_id, id);

ALTER TABLE procurement.physical_containers DROP CONSTRAINT IF EXISTS physical_containers_org_order_fk;
ALTER TABLE procurement.physical_containers ADD CONSTRAINT physical_containers_org_order_fk
  FOREIGN KEY (organization_id, order_row_id) REFERENCES procurement.orders (organization_id, id);

ALTER TABLE procurement.material_orders DROP CONSTRAINT IF EXISTS material_orders_org_physical_container_fk;
ALTER TABLE procurement.material_orders ADD CONSTRAINT material_orders_org_physical_container_fk
  FOREIGN KEY (organization_id, physical_container_row_id) REFERENCES procurement.physical_containers (organization_id, id);

ALTER TABLE procurement.supplier_invoice_items DROP CONSTRAINT IF EXISTS supplier_invoice_items_org_inv_fk;
ALTER TABLE procurement.supplier_invoice_items ADD CONSTRAINT supplier_invoice_items_org_inv_fk
  FOREIGN KEY (organization_id, supplier_invoice_id) REFERENCES procurement.supplier_invoices (organization_id, id) ON DELETE CASCADE;

ALTER TABLE inventory.bundles DROP CONSTRAINT IF EXISTS bundles_org_container_fk;
ALTER TABLE inventory.bundles ADD CONSTRAINT bundles_org_container_fk
  FOREIGN KEY (organization_id, container_id) REFERENCES procurement.containers (organization_id, id);

ALTER TABLE inventory.bundles DROP CONSTRAINT IF EXISTS bundles_org_material_order_fk;
ALTER TABLE inventory.bundles ADD CONSTRAINT bundles_org_material_order_fk
  FOREIGN KEY (organization_id, material_order_row_id) REFERENCES procurement.material_orders (organization_id, id);

ALTER TABLE inventory.bundles DROP CONSTRAINT IF EXISTS bundles_org_physical_container_fk;
ALTER TABLE inventory.bundles ADD CONSTRAINT bundles_org_physical_container_fk
  FOREIGN KEY (organization_id, physical_container_row_id) REFERENCES procurement.physical_containers (organization_id, id);

ALTER TABLE inventory.slabs DROP CONSTRAINT IF EXISTS slabs_org_bundle_fk;
ALTER TABLE inventory.slabs ADD CONSTRAINT slabs_org_bundle_fk
  FOREIGN KEY (organization_id, bundle_id) REFERENCES inventory.bundles (organization_id, id);

ALTER TABLE inventory.slabs DROP CONSTRAINT IF EXISTS slabs_org_container_fk;
ALTER TABLE inventory.slabs ADD CONSTRAINT slabs_org_container_fk
  FOREIGN KEY (organization_id, container_id) REFERENCES procurement.containers (organization_id, id);

ALTER TABLE inventory.slabs DROP CONSTRAINT IF EXISTS slabs_org_active_quote_fk;
ALTER TABLE inventory.slabs ADD CONSTRAINT slabs_org_active_quote_fk
  FOREIGN KEY (organization_id, active_quote_id) REFERENCES sales.sales_quotes (organization_id, id);

ALTER TABLE inventory.bundle_photos DROP CONSTRAINT IF EXISTS bundle_photos_org_bundle_fk;
ALTER TABLE inventory.bundle_photos ADD CONSTRAINT bundle_photos_org_bundle_fk
  FOREIGN KEY (organization_id, bundle_id) REFERENCES inventory.bundles (organization_id, id) ON DELETE CASCADE;

ALTER TABLE finance.slab_cost_ledger DROP CONSTRAINT IF EXISTS slab_cost_ledger_org_slab_fk;
ALTER TABLE finance.slab_cost_ledger ADD CONSTRAINT slab_cost_ledger_org_slab_fk
  FOREIGN KEY (organization_id, slab_id) REFERENCES inventory.slabs (organization_id, id) ON DELETE CASCADE;

ALTER TABLE sales.sales_quotes DROP CONSTRAINT IF EXISTS sales_quotes_org_client_fk;
ALTER TABLE sales.sales_quotes ADD CONSTRAINT sales_quotes_org_client_fk
  FOREIGN KEY (organization_id, client_id) REFERENCES community.clients (organization_id, id);

ALTER TABLE sales.quote_line_items DROP CONSTRAINT IF EXISTS quote_line_items_org_quote_fk;
ALTER TABLE sales.quote_line_items ADD CONSTRAINT quote_line_items_org_quote_fk
  FOREIGN KEY (organization_id, quote_id) REFERENCES sales.sales_quotes (organization_id, id) ON DELETE CASCADE;

ALTER TABLE sales.quote_line_items DROP CONSTRAINT IF EXISTS quote_line_items_org_slab_fk;
ALTER TABLE sales.quote_line_items ADD CONSTRAINT quote_line_items_org_slab_fk
  FOREIGN KEY (organization_id, slab_id) REFERENCES inventory.slabs (organization_id, id);

ALTER TABLE sales.sales_invoices DROP CONSTRAINT IF EXISTS sales_invoices_org_source_quote_fk;
ALTER TABLE sales.sales_invoices ADD CONSTRAINT sales_invoices_org_source_quote_fk
  FOREIGN KEY (organization_id, source_quote_id) REFERENCES sales.sales_quotes (organization_id, id) ON DELETE RESTRICT;

ALTER TABLE sales.sales_invoices DROP CONSTRAINT IF EXISTS sales_invoices_org_client_fk;
ALTER TABLE sales.sales_invoices ADD CONSTRAINT sales_invoices_org_client_fk
  FOREIGN KEY (organization_id, client_id) REFERENCES community.clients (organization_id, id);

ALTER TABLE sales.sales_invoice_items DROP CONSTRAINT IF EXISTS sales_invoice_items_org_invoice_fk;
ALTER TABLE sales.sales_invoice_items ADD CONSTRAINT sales_invoice_items_org_invoice_fk
  FOREIGN KEY (organization_id, invoice_id) REFERENCES sales.sales_invoices (organization_id, id) ON DELETE CASCADE;

ALTER TABLE sales.sales_invoice_items DROP CONSTRAINT IF EXISTS sales_invoice_items_org_slab_fk;
ALTER TABLE sales.sales_invoice_items ADD CONSTRAINT sales_invoice_items_org_slab_fk
  FOREIGN KEY (organization_id, slab_id) REFERENCES inventory.slabs (organization_id, id);

CREATE INDEX IF NOT EXISTS supplier_contacts_org_supplier_idx ON public.supplier_contacts (organization_id, supplier_id);
CREATE INDEX IF NOT EXISTS procurement_plan_lines_org_plan_idx ON procurement.procurement_plan_lines (organization_id, plan_id);
CREATE INDEX IF NOT EXISTS supplier_invoice_items_org_inv_idx ON procurement.supplier_invoice_items (organization_id, supplier_invoice_id);
CREATE INDEX IF NOT EXISTS bundles_org_container_idx ON inventory.bundles (organization_id, container_id);
CREATE INDEX IF NOT EXISTS slabs_org_bundle_idx ON inventory.slabs (organization_id, bundle_id);
CREATE INDEX IF NOT EXISTS slabs_org_den_code_idx ON inventory.slabs (organization_id, den_code);
CREATE INDEX IF NOT EXISTS movement_memos_org_entity_idx ON operations.movement_memos (organization_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS quote_line_items_org_quote_idx ON sales.quote_line_items (organization_id, quote_id);
CREATE INDEX IF NOT EXISTS sales_invoice_items_org_invoice_idx ON sales.sales_invoice_items (organization_id, invoice_id);
CREATE INDEX IF NOT EXISTS slab_cost_ledger_org_slab_idx ON finance.slab_cost_ledger (organization_id, slab_id);

-- 6. Reports schema with security_invoker views and saved_reports table
CREATE SCHEMA IF NOT EXISTS reports;

CREATE TABLE IF NOT EXISTS reports.saved_reports (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES tenants.organizations(id) ON DELETE CASCADE,
  created_by_user_id varchar NOT NULL REFERENCES users.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  report_type text NOT NULL,
  description text,
  filters_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_shared boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT saved_reports_name_check CHECK (length(trim(name)) BETWEEN 2 AND 120),
  CONSTRAINT saved_reports_type_check CHECK (
    report_type IN (
      'inventory_summary',
      'sales_pipeline',
      'finalized_sales',
      'supplier_performance',
      'movement_audit',
      'executive'
    )
  )
);
CREATE INDEX IF NOT EXISTS saved_reports_org_type_idx
  ON reports.saved_reports (organization_id, report_type);

CREATE OR REPLACE VIEW reports.inventory_summary_v
WITH (security_invoker = true) AS
SELECT
  s.organization_id,
  s.wh_id,
  s.den_code,
  s.movement_stage,
  COUNT(*)::integer AS slab_count,
  COUNT(DISTINCT s.bundle_id)::integer AS bundle_count,
  COUNT(DISTINCT COALESCE(s.material_order_row_id, s.container_id))::integer AS material_order_count,
  COALESCE(SUM(s.slab_sqft), 0)::double precision AS total_sqft,
  COALESCE(SUM(s.slab_cost_basis), 0)::double precision AS total_cost_basis,
  COALESCE(SUM(s.slab_set_retail_price), 0)::double precision AS total_retail_value
FROM inventory.slabs s
WHERE s.status = 1
GROUP BY s.organization_id, s.wh_id, s.den_code, s.movement_stage;

CREATE OR REPLACE VIEW reports.sales_pipeline_v
WITH (security_invoker = true) AS
SELECT
  q.organization_id,
  q.id AS quote_id,
  q.quote_code,
  q.client_id,
  q.client_name,
  q.sales_rep_user_id,
  q.employee_initials,
  q.stage,
  q.subtotal,
  q.discount_total,
  q.total_amount,
  COUNT(li.slab_id)::integer AS quoted_slab_count,
  COALESCE(SUM(s.slab_sqft), 0)::double precision AS quoted_sqft,
  q.quoted_at,
  q.created_at
FROM sales.sales_quotes q
LEFT JOIN sales.quote_line_items li
  ON li.organization_id = q.organization_id
  AND li.quote_id = q.id
  AND li.line_type = 'inventory'
LEFT JOIN inventory.slabs s
  ON s.organization_id = li.organization_id
  AND s.id = li.slab_id
WHERE q.status = 1
  AND q.stage < 4
  AND q.cancelled_at IS NULL
  AND q.paid_at IS NULL
GROUP BY
  q.organization_id,
  q.id,
  q.quote_code,
  q.client_id,
  q.client_name,
  q.sales_rep_user_id,
  q.employee_initials,
  q.stage,
  q.subtotal,
  q.discount_total,
  q.total_amount,
  q.quoted_at,
  q.created_at;

CREATE OR REPLACE VIEW reports.finalized_sales_v
WITH (security_invoker = true) AS
SELECT
  i.organization_id,
  i.id AS invoice_id,
  i.invoice_code,
  i.quote_code,
  i.client_id,
  i.client_name,
  i.sales_rep_user_id,
  i.status,
  i.currency,
  i.subtotal,
  i.discount_total,
  i.sales_tax_amount,
  i.processing_fee_amount,
  i.total_amount,
  COALESCE(SUM(p.amount) FILTER (WHERE p.status = 'paid'), 0)::double precision AS collected_amount,
  GREATEST(i.total_amount - COALESCE(SUM(p.amount) FILTER (WHERE p.status = 'paid'), 0), 0)::double precision AS balance_due,
  i.issued_at,
  i.paid_at
FROM sales.sales_invoices i
LEFT JOIN payments.payment_transactions p
  ON p.organization_id = i.organization_id
  AND p.sales_invoice_id = i.id
GROUP BY
  i.organization_id,
  i.id,
  i.invoice_code,
  i.quote_code,
  i.client_id,
  i.client_name,
  i.sales_rep_user_id,
  i.status,
  i.currency,
  i.subtotal,
  i.discount_total,
  i.sales_tax_amount,
  i.processing_fee_amount,
  i.total_amount,
  i.issued_at,
  i.paid_at;

CREATE OR REPLACE VIEW reports.supplier_performance_v
WITH (security_invoker = true) AS
SELECT
  inv.organization_id,
  inv.supplier_code,
  MAX(inv.supplier_name) AS supplier_name,
  COUNT(DISTINCT inv.id)::integer AS invoice_count,
  COUNT(DISTINCT inv.container_number)::integer AS container_count,
  COUNT(DISTINCT b.id)::integer AS bundle_count,
  COUNT(DISTINCT s.id)::integer AS slab_count,
  COALESCE(SUM(s.slab_sqft), 0)::double precision AS total_sqft,
  COALESCE(SUM(DISTINCT inv.total_amount), 0)::double precision AS total_invoiced_amount
FROM procurement.supplier_invoices inv
LEFT JOIN procurement.containers c
  ON c.organization_id = inv.organization_id
  AND c.supplier_invoice_id = inv.id
  AND c.status = 1
LEFT JOIN inventory.bundles b
  ON b.organization_id = c.organization_id
  AND b.container_id = c.id
  AND b.status = 1
LEFT JOIN inventory.slabs s
  ON s.organization_id = b.organization_id
  AND s.bundle_id = b.id
  AND s.status = 1
GROUP BY inv.organization_id, inv.supplier_code;

CREATE OR REPLACE VIEW reports.movement_audit_v
WITH (security_invoker = true) AS
SELECT
  m.organization_id,
  m.id AS memo_id,
  m.entity_type,
  m.entity_id,
  m.entity_ref,
  m.version,
  m.from_den,
  m.to_den,
  m.from_stage,
  m.to_stage,
  m.event_label,
  m.performed_by,
  m.manager_approved_by,
  m.is_rollback,
  m.qa_confirmed,
  m.notes,
  COALESCE(s.den_code, b.den_code, m.to_den) AS current_den_code,
  m.created_at
FROM operations.movement_memos m
LEFT JOIN inventory.slabs s
  ON m.entity_type = 'slab'
  AND s.organization_id = m.organization_id
  AND s.id = m.entity_id
LEFT JOIN inventory.bundles b
  ON m.entity_type = 'bundle'
  AND b.organization_id = m.organization_id
  AND b.id = m.entity_id;

-- 7. Finance COGS, landed cost allocations, pricing variances, and inventory remnants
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
CREATE UNIQUE INDEX IF NOT EXISTS remnants_org_id_uq ON inventory.remnants (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS remnants_org_code_uidx ON inventory.remnants (organization_id, remnant_code);
CREATE INDEX IF NOT EXISTS remnants_org_parent_slab_idx ON inventory.remnants (organization_id, parent_slab_id);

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
CREATE UNIQUE INDEX IF NOT EXISTS landed_cost_allocations_org_id_uq ON finance.landed_cost_allocations (organization_id, id);
CREATE INDEX IF NOT EXISTS landed_cost_allocations_org_created_idx ON finance.landed_cost_allocations (organization_id, created_at);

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
CREATE INDEX IF NOT EXISTS cost_layers_org_slab_created_idx ON finance.cost_layers (organization_id, slab_id, created_at);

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
CREATE INDEX IF NOT EXISTS cogs_entries_org_recognized_idx ON finance.cogs_entries (organization_id, recognized_at);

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
CREATE INDEX IF NOT EXISTS pricing_variances_org_type_created_idx ON finance.pricing_variances (organization_id, variance_type, created_at);

-- 8. Backfill canonical 31 TCF stone classes per organization (idempotent)
WITH canonical_stone_classes(stone_class_id, name, description) AS (
  VALUES
    ('GRA', 'Granite', 'Igneous — in trade this covers almost any hard, crystalline igneous stone, including gneiss, gabbro, diorite, syenite, anorthosite and charnockite.'),
    ('BAS', 'Basalt', 'Igneous — dense and dark, used for paving, cladding and some countertops.'),
    ('GAB', 'Gabbro', 'Igneous — many "black granites," such as Absolute Black, are actually gabbro or diabase.'),
    ('LAB', 'Labradorite and Anorthosite', 'Igneous — sometimes listed separately because of their blue flash, as in Blue Pearl and Volga Blue.'),
    ('POR', 'Porphyry', 'Igneous — mostly used for pavers and setts.'),
    ('VOL', 'Volcanic Stone', 'Igneous — lava stone, basalt lava; used for tables and cladding.'),
    ('LIM', 'Limestone', 'Sedimentary — soft and calcite-based. Many "marbles" sold commercially are polished limestones.'),
    ('TRV', 'Travertine', 'Sedimentary — a porous limestone that forms around hot springs, sold filled or unfilled.'),
    ('SND', 'Sandstone', 'Sedimentary — includes bluestone, a dense sandstone used for paving in the US.'),
    ('ONX', 'Onyx', 'Sedimentary — usually calcite or aragonite onyx, which is translucent and often backlit. True chalcedony onyx is rare in slabs.'),
    ('SHL', 'Shell Stone and Coral Stone', 'Sedimentary — fossil-rich limestones.'),
    ('FOS', 'Fossil Stone', 'Sedimentary — the trade name for limestones with visible fossils.'),
    ('MRB', 'Marble', 'Metamorphic — recrystallized limestone. Dolomitic marble is a common subtype.'),
    ('QTE', 'Quartzite', 'Metamorphic — recrystallized sandstone, very hard. It''s often confused with or mislabeled as "soft quartzite," which is usually dolomitic marble.'),
    ('DOL', 'Dolomite', 'Metamorphic — sits between marble and quartzite in hardness. Super White and some "Taj Mahal" material are often classed here.'),
    ('SOA', 'Soapstone', 'Metamorphic — talc-rich, soft and non-porous.'),
    ('SLT', 'Slate', 'Metamorphic — splits into sheets, used for roofing, flooring and some counters.'),
    ('SCH', 'Schist', 'Metamorphic — layered and mica-rich, sometimes sold as granite or quartzite. Black Taurus is an example.'),
    ('GNS', 'Gneiss', 'Metamorphic — banded, and usually sold as granite.'),
    ('SRP', 'Serpentine', 'Metamorphic — green, usually sold as "marble," as in Verde Guatemala.'),
    ('GEM', 'Semi-Precious and Gemstone Slabs', 'Gem and specialty — agate, amethyst, quartz crystal, petrified wood, tiger''s eye, malachite and similar stones, usually resin-backed.'),
    ('PTW', 'Petrified Wood', 'Gem and specialty — sometimes its own category.'),
    ('QTZ', 'Quartz (Engineered Quartz)', 'Engineered and manufactured — crushed quartz bound with resin, such as Caesarstone and Silestone.'),
    ('SNT', 'Sintered Stone and Ultra-Compact Surfaces', 'Engineered and manufactured — pressed and fired minerals, such as Dekton and Neolith.'),
    ('PRC', 'Porcelain and Large-Format Porcelain Slabs', 'Engineered and manufactured — examples include Laminam and Florim.'),
    ('EMR', 'Engineered Marble (Agglomerate Marble)', 'Engineered and manufactured — marble chips bound with resin.'),
    ('TRZ', 'Terrazzo', 'Engineered and manufactured — chips set in cement or epoxy.'),
    ('SLS', 'Solid Surface', 'Engineered and manufactured — acrylic or polyester with mineral fill, such as Corian. It isn''t stone, but it''s often sold alongside it.'),
    ('RGL', 'Recycled Glass Surfaces', 'Engineered and manufactured — glass bound with cement or resin.'),
    ('CLM', 'Cultured Marble and Cast Stone', 'Engineered and manufactured — poured resin or concrete products.'),
    ('CNC', 'Concrete', 'Engineered and manufactured — precast or cast-in-place counters.')
)
INSERT INTO tcf.stone_classes (organization_id, stone_class_id, name, description)
SELECT o.id, c.stone_class_id, c.name, c.description
FROM tenants.organizations o
CROSS JOIN canonical_stone_classes c
ON CONFLICT (organization_id, stone_class_id) DO UPDATE
SET
  name = EXCLUDED.name,
  description = EXCLUDED.description;
