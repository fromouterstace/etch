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


-- 9. Backfill canonical 454 TCF stone species per organization (idempotent)
-- into tcf.stone_species across all organizations, preserving existing BEL, TAJ, BLD, TMP codes.

WITH canonical_stone_species(stone_species_id, stone_class_id, name, description) AS (
  VALUES
    ('ACR', 'GRA', 'Acará Ruby', 'Catalog stone species'),
    ('ADA', 'QTE', 'Adamantium', 'Catalog stone species'),
    ('ADB', 'GRA', 'Admiral Blue', 'Catalog stone species'),
    ('ALA', 'GRA', 'Alaska Antico', 'Catalog stone species'),
    ('ALS', 'GRA', 'Alaskino', 'Catalog stone species'),
    ('ALB', 'GRA', 'All Black', 'Catalog stone species'),
    ('ALL', 'QTE', 'Allure', 'Catalog stone species'),
    ('ALP', 'GRA', 'Alpinus', 'Catalog stone species'),
    ('ALG', 'GRA', 'Alpinus Gold', 'Catalog stone species'),
    ('AGR', 'GRA', 'Alvorada Green', 'Catalog stone species'),
    ('AMA', 'GRA', 'Amaretto', 'Catalog stone species'),
    ('AMV', 'GRA', 'Amarillo Victoria', 'Catalog stone species'),
    ('AMR', 'GRA', 'Amarula', 'Catalog stone species'),
    ('AMB', 'GRA', 'American Black', 'Catalog stone species'),
    ('ANW', 'GRA', 'Antartic White', 'Catalog stone species'),
    ('ARA', 'MRB', 'Arabescato', 'Catalog stone species'),
    ('ART', 'QTE', 'Artemis', 'Catalog stone species'),
    ('ARV', 'GRA', 'Artic Valley', 'Catalog stone species'),
    ('ARW', 'GRA', 'Artic White', 'Catalog stone species'),
    ('ASW', 'GRA', 'Asgard White', 'Catalog stone species'),
    ('ATA', 'QTE', 'Atacama', 'Catalog stone species'),
    ('AVA', 'GRA', 'Avalanche', 'Catalog stone species'),
    ('AVO', 'QTE', 'Avorio', 'Catalog stone species'),
    ('AYR', 'GRA', 'Ayres', 'Catalog stone species'),
    ('ADM', 'QTE', 'Azul Do Mar', 'Catalog stone species'),
    ('AZU', 'GEM', 'Azurite', 'Catalog stone species'),
    ('BAW', 'GRA', 'Bali White', 'Catalog stone species'),
    ('BAM', 'GRA', 'Bambu', 'Catalog stone species'),
    ('BIS', 'DOL', 'Bianco Superiore', 'Catalog stone species'),
    ('BLA', 'GRA', 'Black Amber', 'Catalog stone species'),
    ('BLB', 'GRA', 'Black Bravo', 'Catalog stone species'),
    ('BLC', 'SCH', 'Black Cosmic', 'Catalog stone species'),
    ('BLF', 'GRA', 'Black Fantasy', 'Catalog stone species'),
    ('BLI', 'GRA', 'Black Indian', 'Catalog stone species'),
    ('BLL', 'GRA', 'Black Lunar', 'Catalog stone species'),
    ('BLM', 'GRA', 'Black Marinace', 'Catalog stone species'),
    ('BMO', 'GRA', 'Black Motion', 'Catalog stone species'),
    ('BMN', 'GRA', 'Black Mountain', 'Catalog stone species'),
    ('BMY', 'GRA', 'Black Myst', 'Catalog stone species'),
    ('BLP', 'GRA', 'Black Pearl', 'Catalog stone species'),
    ('BPH', 'GRA', 'Black Phatus', 'Catalog stone species'),
    ('BLS', 'GRA', 'Black Sea', 'Catalog stone species'),
    ('BSG', 'GRA', 'Black Sea G', 'Catalog stone species'),
    ('BST', 'GRA', 'Black Storm', 'Catalog stone species'),
    ('BLT', 'SCH', 'Black Taurus', 'Catalog stone species'),
    ('BLZ', 'GRA', 'Black Zwicky', 'Catalog stone species'),
    ('BDB', 'GRA', 'Blanc Du Blanc', 'Catalog stone species'),
    ('BLE', 'GRA', 'Blanc Espere', 'Catalog stone species'),
    ('BLU', 'GRA', 'Blanc Luminix', 'Catalog stone species'),
    ('BAN', 'GRA', 'Blanco Antico', 'Catalog stone species'),
    ('BAT', 'GRA', 'Blanco Atlantico', 'Catalog stone species'),
    ('BCA', 'MRB', 'Blanco Carrara', 'Catalog stone species'),
    ('BDA', 'GRA', 'Blanco Dallas', 'Catalog stone species'),
    ('BDR', 'GRA', 'Blanco Dallas Resinado', 'Catalog stone species'),
    ('BES', 'GRA', 'Blanco Estelar', 'Catalog stone species'),
    ('BFO', 'GRA', 'Blanco Fortaleza', 'Catalog stone species'),
    ('BIA', 'GRA', 'Blanco Ibere Avalanche', 'Catalog stone species'),
    ('BIP', 'GRA', 'Blanco Ipanema', 'Catalog stone species'),
    ('BIT', 'GRA', 'Blanco Itaunas', 'Catalog stone species'),
    ('BMA', 'GRA', 'Blanco Marfim', 'Catalog stone species'),
    ('BTU', 'GRA', 'Blanco Tulum', 'Catalog stone species'),
    ('BCI', 'GRA', 'Blue Capri', 'Catalog stone species'),
    ('BDE', 'QTE', 'Blue Deep', 'Catalog stone species'),
    ('BFA', 'GRA', 'Blue Fantasy', 'Catalog stone species'),
    ('BFL', 'GRA', 'Blue Flowers', 'Catalog stone species'),
    ('BIL', 'GRA', 'Blue Illusion', 'Catalog stone species'),
    ('BLJ', 'GRA', 'Blue Jeans', 'Catalog stone species'),
    ('BMS', 'QTE', 'Blue Macaubas', 'Catalog stone species'),
    ('BLN', 'QTE', 'Blue Moon', 'Catalog stone species'),
    ('BNI', 'GRA', 'Blue Night', 'Catalog stone species'),
    ('BLO', 'GRA', 'Blue Orca', 'Catalog stone species'),
    ('BLR', 'QTE', 'Blue Roma', 'Catalog stone species'),
    ('BRA', 'GRA', 'Bramante', 'Catalog stone species'),
    ('BRB', 'GRA', 'Brazilian Black', 'Catalog stone species'),
    ('BRF', 'FOS', 'Brazilian Fossil', 'Catalog stone species'),
    ('BRR', 'GRA', 'Brazilian Red', 'Catalog stone species'),
    ('BFY', 'DOL', 'Brown Fantasy', 'Catalog stone species'),
    ('BUC', 'QTE', 'Bugatti Cristallo', 'Catalog stone species'),
    ('BUL', 'GRA', 'Bulgary', 'Catalog stone species'),
    ('CAE', 'MRB', 'Café Emperador', 'Catalog stone species'),
    ('CAI', 'GRA', 'Cafe Imperial', 'Catalog stone species'),
    ('CAC', 'MRB', 'Calacata Caravaggio', 'Catalog stone species'),
    ('CAG', 'MRB', 'Calacatta Gold', 'Catalog stone species'),
    ('CAM', 'MRB', 'Calacatta Matarazzo', 'Catalog stone species'),
    ('CAV', 'MRB', 'Calacatta Vagli', 'Catalog stone species'),
    ('CAL', 'GRA', 'California', 'Catalog stone species'),
    ('CAN', 'GRA', 'Candeias', 'Catalog stone species'),
    ('CAP', 'GRA', 'Capri', 'Catalog stone species'),
    ('CPC', 'GRA', 'Capuccino', 'Catalog stone species'),
    ('CAS', 'GRA', 'Caribean Sky', 'Catalog stone species'),
    ('CGO', 'GRA', 'Carioca Gold', 'Catalog stone species'),
    ('CSB', 'GRA', 'Casablanca', 'Catalog stone species'),
    ('CGR', 'GRA', 'Castelo Grey', 'Catalog stone species'),
    ('CHA', 'MRB', 'Chantilly', 'Catalog stone species'),
    ('CHE', 'GRA', 'Cheyenne', 'Catalog stone species'),
    ('COW', 'GRA', 'Coastal White', 'Catalog stone species'),
    ('COP', 'QTE', 'Copacabana', 'Catalog stone species'),
    ('COS', 'GRA', 'Cosmopolitan', 'Catalog stone species'),
    ('CRB', 'GRA', 'Crema Bordeaux', 'Catalog stone species'),
    ('CRD', 'GRA', 'Crema Delicatus', 'Catalog stone species'),
    ('CRJ', 'GRA', 'Crema Julia', 'Catalog stone species'),
    ('CRM', 'MRB', 'Crema Marfil', 'Catalog stone species'),
    ('CBL', 'GRA', 'Cristalita Blue', 'Catalog stone species'),
    ('CMA', 'GRA', 'Cristalizzato Maestro', 'Catalog stone species'),
    ('CDM', 'QTE', 'Cristallo De Mare', 'Catalog stone species'),
    ('CRI', 'QTE', 'Cristally Illuminatus', 'Catalog stone species'),
    ('CRY', 'GRA', 'Crystal', 'Catalog stone species'),
    ('CRG', 'GRA', 'Crystal Grey', 'Catalog stone species'),
    ('CRP', 'GRA', 'Crystal Panda', 'Catalog stone species'),
    ('CRW', 'GRA', 'Crystal White', 'Catalog stone species'),
    ('CYG', 'GRA', 'Cygnus', 'Catalog stone species'),
    ('DAW', 'GRA', 'Dalia White', 'Catalog stone species'),
    ('DEP', 'GRA', 'Deep Purple', 'Catalog stone species'),
    ('DEW', 'GRA', 'Delicatus White', 'Catalog stone species'),
    ('DWQ', 'QTE', 'Diamond White Q', 'Catalog stone species'),
    ('DOG', 'GRA', 'Dominic Green', 'Catalog stone species'),
    ('DOV', 'MRB', 'Dover', 'Catalog stone species'),
    ('DUM', 'GRA', 'Dumont', 'Catalog stone species'),
    ('EBA', 'GRA', 'Ebano', 'Catalog stone species'),
    ('ECL', 'GRA', 'Eclipse', 'Catalog stone species'),
    ('ECW', 'GRA', 'Eclipse White', 'Catalog stone species'),
    ('ELG', 'GRA', 'Elegant Grey', 'Catalog stone species'),
    ('ELY', 'QTE', 'Elysium', 'Catalog stone species'),
    ('ENI', 'QTE', 'Enigma', 'Catalog stone species'),
    ('ENG', 'QTE', 'Enigma Green', 'Catalog stone species'),
    ('EUB', 'QTE', 'Euphoria Boreale', 'Catalog stone species'),
    ('EVE', 'QTE', 'Everest', 'Catalog stone species'),
    ('EXB', 'GRA', 'Explosion Black', 'Catalog stone species'),
    ('EXW', 'GRA', 'Extreme White', 'Catalog stone species'),
    ('FAL', 'MRB', 'Fantasy Lux', 'Catalog stone species'),
    ('FEW', 'GRA', 'Feline White', 'Catalog stone species'),
    ('FIE', 'GRA', 'Fiesta', 'Catalog stone species'),
    ('FRA', 'GRA', 'Frapuccino', 'Catalog stone species'),
    ('FUS', 'QTE', 'Fusion', 'Catalog stone species'),
    ('GAL', 'QTE', 'Galapagos', 'Catalog stone species'),
    ('GAW', 'GRA', 'Galaxy White', 'Catalog stone species'),
    ('GWH', 'GRA', 'Gaya White', 'Catalog stone species'),
    ('GIC', 'GRA', 'Giallo Crystal', 'Catalog stone species'),
    ('GIF', 'GRA', 'Giallo Fiorito', 'Catalog stone species'),
    ('GIO', 'GRA', 'Giallo Ornamental', 'Catalog stone species'),
    ('GIV', 'GRA', 'Giallo Verona', 'Catalog stone species'),
    ('GIY', 'GRA', 'Giallo Yasmine', 'Catalog stone species'),
    ('GOC', 'GRA', 'Golden Crystal', 'Catalog stone species'),
    ('GOJ', 'GRA', 'Golden Jaguar', 'Catalog stone species'),
    ('GOV', 'GRA', 'Golden Vintage', 'Catalog stone species'),
    ('GRC', 'GRA', 'Grand Canyon', 'Catalog stone species'),
    ('GRG', 'GRA', 'Grey Goose', 'Catalog stone species'),
    ('HIW', 'GRA', 'Himalaya White', 'Catalog stone species'),
    ('HUM', 'GRA', 'Humaita', 'Catalog stone species'),
    ('HUR', 'GRA', 'Huron', 'Catalog stone species'),
    ('HRR', 'GRA', 'Hurricane', 'Catalog stone species'),
    ('ICA', 'GRA', 'Icarai', 'Catalog stone species'),
    ('ILL', 'GRA', 'Illusion', 'Catalog stone species'),
    ('IMP', 'GRA', 'Imperial', 'Catalog stone species'),
    ('IMG', 'GRA', 'Imperial Grey', 'Catalog stone species'),
    ('INW', 'DOL', 'Infinity White', 'Catalog stone species'),
    ('IWH', 'GRA', 'Invictus White', 'Catalog stone species'),
    ('JAC', 'GRA', 'Jacaranda', 'Catalog stone species'),
    ('JAG', 'GRA', 'Jaguar', 'Catalog stone species'),
    ('JAS', 'GRA', 'Jaspe', 'Catalog stone species'),
    ('KAL', 'QTE', 'Kalahari', 'Catalog stone species'),
    ('KAB', 'QTE', 'Kalahari Blue', 'Catalog stone species'),
    ('KLA', 'GRA', 'Kashmir Lapidus', 'Catalog stone species'),
    ('KOZ', 'GRA', 'Kozmus', 'Catalog stone species'),
    ('KRI', 'GRA', 'Kripton', 'Catalog stone species'),
    ('KRY', 'QTE', 'Krystallus', 'Catalog stone species'),
    ('LAB', 'GRA', 'Labareda', 'Catalog stone species'),
    ('LAP', 'GRA', 'Laponia', 'Catalog stone species'),
    ('LAV', 'GRA', 'Lava Vecchia', 'Catalog stone species'),
    ('LEN', 'GRA', 'Lennon', 'Catalog stone species'),
    ('LEP', 'GRA', 'Lepanto', 'Catalog stone species'),
    ('LON', 'GRA', 'London', 'Catalog stone species'),
    ('LOS', 'QTE', 'London Sky', 'Catalog stone species'),
    ('LUM', 'QTE', 'Lumen', 'Catalog stone species'),
    ('MAF', 'QTE', 'Macaubas Fantasy', 'Catalog stone species'),
    ('MAD', 'LAB', 'Madagascar', 'Catalog stone species'),
    ('MDR', 'GRA', 'Madeirus', 'Catalog stone species'),
    ('MDE', 'GRA', 'Madero', 'Catalog stone species'),
    ('MAJ', 'QTE', 'Madre Jade', 'Catalog stone species'),
    ('MAP', 'QTE', 'Madre Perola', 'Catalog stone species'),
    ('MAE', 'GRA', 'Maestro', 'Catalog stone species'),
    ('MAB', 'QTE', 'Magma Blue', 'Catalog stone species'),
    ('MAG', 'QTE', 'Magma Gold', 'Catalog stone species'),
    ('MGN', 'GRA', 'Magnus', 'Catalog stone species'),
    ('MGR', 'GRA', 'Magnus Grey', 'Catalog stone species'),
    ('MAK', 'QTE', 'Makalu', 'Catalog stone species'),
    ('MAL', 'QTE', 'Maldive', 'Catalog stone species'),
    ('MBO', 'QTE', 'Maldive Bourbon', 'Catalog stone species'),
    ('MBL', 'GRA', 'Mamba Black', 'Catalog stone species'),
    ('MAN', 'GRA', 'Mandrake', 'Catalog stone species'),
    ('MNH', 'GRA', 'Manhattan', 'Catalog stone species'),
    ('MAO', 'GRA', 'Maori', 'Catalog stone species'),
    ('MAR', 'GRA', 'Maracuja', 'Catalog stone species'),
    ('MBI', 'GRA', 'Mare Bianco', 'Catalog stone species'),
    ('MBE', 'GRA', 'Marine Blue', 'Catalog stone species'),
    ('MEX', 'GRA', 'Marrom Exuberante', 'Catalog stone species'),
    ('MAS', 'GRA', 'Mascalzone', 'Catalog stone species'),
    ('MSK', 'GRA', 'Maskaratus', 'Catalog stone species'),
    ('MAT', 'SCH', 'Matrix', 'Catalog stone species'),
    ('MED', 'GRA', 'Medusa', 'Catalog stone species'),
    ('MDA', 'GRA', 'Medusa Dark', 'Catalog stone species'),
    ('MER', 'QTE', 'Meridian', 'Catalog stone species'),
    ('MEC', 'GRA', 'Metal Chrome', 'Catalog stone species'),
    ('MCI', 'SCH', 'Metalica Cianitus', 'Catalog stone species'),
    ('MET', 'SCH', 'Metalicus', 'Catalog stone species'),
    ('MID', 'GRA', 'Midnight', 'Catalog stone species'),
    ('MOH', 'GRA', 'Mohave', 'Catalog stone species'),
    ('MON', 'GRA', 'Monalisa', 'Catalog stone species'),
    ('MOB', 'GRA', 'Mont Blue', 'Catalog stone species'),
    ('MNT', 'DOL', 'Montblanc', 'Catalog stone species'),
    ('MNL', 'QTE', 'Montebello', 'Catalog stone species'),
    ('NAC', 'QTE', 'Nacarado', 'Catalog stone species'),
    ('NAI', 'QTE', 'Naica', 'Catalog stone species'),
    ('NAL', 'GRA', 'Napoli Light', 'Catalog stone species'),
    ('NAP', 'GRA', 'Napolli', 'Catalog stone species'),
    ('NEG', 'QTE', 'Negresco', 'Catalog stone species'),
    ('NGR', 'GRA', 'Negrito', 'Catalog stone species'),
    ('NEA', 'GAB', 'Negro Absoluto', 'Catalog stone species'),
    ('NAN', 'GAB', 'Negro Angola', 'Catalog stone species'),
    ('NGA', 'GAB', 'Negro Galaxy', 'Catalog stone species'),
    ('NEM', 'MRB', 'Negro Marquina', 'Catalog stone species'),
    ('NEQ', 'GRA', 'Negro Queretaro', 'Catalog stone species'),
    ('NEV', 'GRA', 'Negro Venata', 'Catalog stone species'),
    ('NEZ', 'GAB', 'Negro Zimbawe', 'Catalog stone species'),
    ('NES', 'GRA', 'Nestos', 'Catalog stone species'),
    ('NEB', 'GRA', 'Netuno Bordeaux', 'Catalog stone species'),
    ('NEC', 'GRA', 'New Caledonia', 'Catalog stone species'),
    ('NVG', 'GRA', 'New Venetian Gold', 'Catalog stone species'),
    ('NOW', 'GRA', 'Norohna Waves', 'Catalog stone species'),
    ('NOS', 'GRA', 'Notte Stellata', 'Catalog stone species'),
    ('NUA', 'QTE', 'Nuage', 'Catalog stone species'),
    ('NUV', 'GRA', 'Nuvole', 'Catalog stone species'),
    ('OCB', 'QTE', 'Ocean Blue', 'Catalog stone species'),
    ('OLY', 'GRA', 'Olympus', 'Catalog stone species'),
    ('OMB', 'GRA', 'Omega Black', 'Catalog stone species'),
    ('OVV', 'ONX', 'Onix Verde Vein Cut', 'Catalog stone species'),
    ('OPG', 'GRA', 'Opereta Gold', 'Catalog stone species'),
    ('ORI', 'QTE', 'Orion', 'Catalog stone species'),
    ('ORL', 'GRA', 'Ornamental Light', 'Catalog stone species'),
    ('ORB', 'GRA', 'Oro Brasil', 'Catalog stone species'),
    ('OUB', 'QTE', 'Ouro Branco', 'Catalog stone species'),
    ('PAC', 'QTE', 'Panda Cuarcita', 'Catalog stone species'),
    ('PAM', 'MRB', 'Panda Marmol', 'Catalog stone species'),
    ('PAO', 'GRA', 'Panda Ouro', 'Catalog stone species'),
    ('PAT', 'QTE', 'Patagonia', 'Catalog stone species'),
    ('PEV', 'QTE', 'Perla Venata', 'Catalog stone species'),
    ('PIC', 'GRA', 'Pictor', 'Catalog stone species'),
    ('PIW', 'GRA', 'Piracema White', 'Catalog stone species'),
    ('PIT', 'GRA', 'Pitaya', 'Catalog stone species'),
    ('POL', 'QTE', 'Polaris', 'Catalog stone species'),
    ('POG', 'QTE', 'Polaris Gold', 'Catalog stone species'),
    ('PGR', 'QTE', 'Polaris Green', 'Catalog stone species'),
    ('POP', 'QTE', 'Polaris Pearl', 'Catalog stone species'),
    ('POW', 'QTE', 'Polaris White', 'Catalog stone species'),
    ('POV', 'MRB', 'Porto Venere', 'Catalog stone species'),
    ('POR', 'MRB', 'Portofino', 'Catalog stone species'),
    ('PRL', 'GRA', 'Prism Lake', 'Catalog stone species'),
    ('PYB', 'GRA', 'Python Black', 'Catalog stone species'),
    ('RFG', 'SRP', 'Rain Forest Green', 'Catalog stone species'),
    ('RAI', 'GRA', 'Rainbow', 'Catalog stone species'),
    ('REB', 'GRA', 'Red Bourdeaux', 'Catalog stone species'),
    ('RED', 'GRA', 'Red Dragon', 'Catalog stone species'),
    ('RIW', 'GRA', 'River White', 'Catalog stone species'),
    ('ROM', 'GRA', 'Rocky Mountain', 'Catalog stone species'),
    ('ROV', 'MRB', 'Rojo Verona', 'Catalog stone species'),
    ('ROI', 'QTE', 'Roma Imperial', 'Catalog stone species'),
    ('ROB', 'GRA', 'Royal Brown', 'Catalog stone species'),
    ('SAB', 'GRA', 'Salinas Black', 'Catalog stone species'),
    ('SAW', 'GRA', 'Salinas White', 'Catalog stone species'),
    ('SBB', 'GRA', 'San Benedict Black', 'Catalog stone species'),
    ('SAG', 'GRA', 'San Gabriel', 'Catalog stone species'),
    ('SAR', 'GRA', 'San Rafael', 'Catalog stone species'),
    ('SAN', 'QTE', 'Sandalus', 'Catalog stone species'),
    ('SAC', 'GRA', 'Santa Cecilia', 'Catalog stone species'),
    ('SCC', 'GRA', 'Santa Cecilia Classic', 'Catalog stone species'),
    ('SAI', 'GRA', 'Santa Ines', 'Catalog stone species'),
    ('SAT', 'GRA', 'Santo Tomas', 'Catalog stone species'),
    ('SNT', 'MRB', 'Santorini', 'Catalog stone species'),
    ('SGO', 'MRB', 'Santorini Gold', 'Catalog stone species'),
    ('SGR', 'MRB', 'Santorini Grey', 'Catalog stone species'),
    ('STR', 'QTE', 'Saturnia', 'Catalog stone species'),
    ('SGY', 'QTE', 'Saturnia Grey', 'Catalog stone species'),
    ('SCR', 'GRA', 'Scarlet Crystal', 'Catalog stone species'),
    ('SEP', 'QTE', 'Sea Pearl', 'Catalog stone species'),
    ('SEB', 'GRA', 'Sequoia Brown', 'Catalog stone species'),
    ('SER', 'SRP', 'Serpentino', 'Catalog stone species'),
    ('SHG', 'GRA', 'Sheeran Grey', 'Catalog stone species'),
    ('SIW', 'GRA', 'Siberian White', 'Catalog stone species'),
    ('SBP', 'LAB', 'Silver Blue Pearl', 'Catalog stone species'),
    ('SIG', 'GRA', 'Silver Grey', 'Catalog stone species'),
    ('SKP', 'GRA', 'Sky Pearl', 'Catalog stone species'),
    ('SKY', 'QTE', 'Skyfalls', 'Catalog stone species'),
    ('SNF', 'GRA', 'Snow Fall', 'Catalog stone species'),
    ('SOD', 'GEM', 'Sodalita', 'Catalog stone species'),
    ('SOL', 'QTE', 'Solar', 'Catalog stone species'),
    ('SLR', 'QTE', 'Solarius', 'Catalog stone species'),
    ('SPA', 'GRA', 'Spartacus', 'Catalog stone species'),
    ('SPC', 'QTE', 'Spider Cristallo', 'Catalog stone species'),
    ('SPG', 'SRP', 'Spider Green', 'Catalog stone species'),
    ('SPB', 'GRA', 'Splendour Blue', 'Catalog stone species'),
    ('STA', 'MRB', 'Statuario', 'Catalog stone species'),
    ('STG', 'GRA', 'Steel Grey', 'Catalog stone species'),
    ('SUF', 'GRA', 'Sun Flower', 'Catalog stone species'),
    ('THA', 'MRB', 'Thassos', 'Catalog stone species'),
    ('THU', 'GRA', 'Thunderbird', 'Catalog stone species'),
    ('TIT', 'SCH', 'Titanium', 'Catalog stone species'),
    ('TOR', 'GRA', 'Torrentino', 'Catalog stone species'),
    ('TFP', 'TRV', 'Travertino Fiorito Puebla', 'Catalog stone species'),
    ('TPR', 'TRV', 'Travertino Puebla Romano', 'Catalog stone species'),
    ('TRV', 'TRV', 'Travertino Veracruz', 'Catalog stone species'),
    ('TYB', 'GRA', 'Typhoon Bourdeaux', 'Catalog stone species'),
    ('VAL', 'QTE', 'Valhala', 'Catalog stone species'),
    ('VAG', 'QTE', 'Valhala Gold', 'Catalog stone species'),
    ('VAN', 'GRA', 'Valle Nevado', 'Catalog stone species'),
    ('VGO', 'GRA', 'Van Gogh', 'Catalog stone species'),
    ('VAB', 'QTE', 'Vanta Black', 'Catalog stone species'),
    ('VEF', 'GRA', 'Velvet Fantasy', 'Catalog stone species'),
    ('VEI', 'SRP', 'Verde Indio', 'Catalog stone species'),
    ('VEO', 'GRA', 'Verde Okavango', 'Catalog stone species'),
    ('VEP', 'GRA', 'Verde Peacock', 'Catalog stone species'),
    ('VEU', 'GRA', 'Verde Ubatuba', 'Catalog stone species'),
    ('VEV', 'GRA', 'Veyron Velvet', 'Catalog stone species'),
    ('VIL', 'QTE', 'Via Lactea', 'Catalog stone species'),
    ('VIF', 'QTE', 'Victoria Falls', 'Catalog stone species'),
    ('VIE', 'GRA', 'Vienna', 'Catalog stone species'),
    ('VIB', 'GRA', 'Vincent Black', 'Catalog stone species'),
    ('VIW', 'GRA', 'Viscon White', 'Catalog stone species'),
    ('VWH', 'GRA', 'Viscond White', 'Catalog stone species'),
    ('VIV', 'GRA', 'Vivace', 'Catalog stone species'),
    ('VOL', 'MRB', 'Volakas', 'Catalog stone species'),
    ('VUL', 'GRA', 'Vulkon', 'Catalog stone species'),
    ('WHB', 'GRA', 'White Bourdeaux', 'Catalog stone species'),
    ('WHD', 'QTE', 'White Diamond', 'Catalog stone species'),
    ('WHI', 'QTE', 'White Ice', 'Catalog stone species'),
    ('WHJ', 'GRA', 'White Jaguar', 'Catalog stone species'),
    ('WHM', 'QTE', 'White Macaubas', 'Catalog stone species'),
    ('WHO', 'QTE', 'White Orion', 'Catalog stone species'),
    ('WOR', 'GRA', 'White Ornamental', 'Catalog stone species'),
    ('WHP', 'DOL', 'White Pearl', 'Catalog stone species'),
    ('WPE', 'GRA', 'White Persa', 'Catalog stone species'),
    ('WHT', 'QTE', 'White Tempest', 'Catalog stone species'),
    ('WTI', 'GRA', 'White Tibet', 'Catalog stone species'),
    ('WHV', 'GRA', 'White Verona', 'Catalog stone species'),
    ('WIW', 'GRA', 'Winter Wood', 'Catalog stone species'),
    ('YOS', 'QTE', 'Yosemite', 'Catalog stone species'),
    ('ABB', 'GAB', 'Absolute Black', 'Catalog stone species'),
    ('AGO', 'GRA', 'Alaska Gold', 'Catalog stone species'),
    ('ALW', 'GRA', 'Alpinus White', 'Catalog stone species'),
    ('ARG', 'MRB', 'Arabescato Grey', 'Catalog stone species'),
    ('AWH', 'GRA', 'Aspen White', 'Catalog stone species'),
    ('ATL', 'QTE', 'Atlantis', 'Catalog stone species'),
    ('AVL', 'QTZ', 'Avorio Linea', 'Catalog stone species'),
    ('AZB', 'QTE', 'Azurra Bay', 'Catalog stone species'),
    ('BEL', 'QTE', 'Bellagio', 'Catalog stone species'),
    ('BPE', 'GRA', 'Bianco Pearl', 'Catalog stone species'),
    ('BIE', 'QTZ', 'Bisque Eclair', 'Catalog stone species'),
    ('BLD', 'GRA', 'Black Diamond', 'Catalog stone species'),
    ('BLG', 'GAB', 'Black Galaxy', 'Catalog stone species'),
    ('BMI', 'GRA', 'Black Mist', 'Catalog stone species'),
    ('BSO', 'SOA', 'Black Soapstone', 'Catalog stone species'),
    ('BSP', 'QTZ', 'Black Sparkle', 'Catalog stone species'),
    ('BBA', 'GRA', 'Blue Bahia', 'Catalog stone species'),
    ('BDU', 'GRA', 'Blue Dunes', 'Catalog stone species'),
    ('BRE', 'MRB', 'Breccia Di Arzo', 'Catalog stone species'),
    ('BRU', 'GRA', 'Brule', 'Catalog stone species'),
    ('CBG', 'QTZ', 'Calacatta Bellino Gris', 'Catalog stone species'),
    ('CCG', 'QTZ', 'Calacatta Convoy Grey', 'Catalog stone species'),
    ('CGN', 'MRB', 'Calacatta Green', 'Catalog stone species'),
    ('CLD', 'QTZ', 'Calacatta Liri Duo', 'Catalog stone species'),
    ('CLG', 'QTZ', 'Calacatta Liri Gold', 'Catalog stone species'),
    ('CLC', 'QTZ', 'Calacatta Liri Grey', 'Catalog stone species'),
    ('CLU', 'MRB', 'Calacatta Lux', 'Catalog stone species'),
    ('CMG', 'QTZ', 'Calacatta Matisse Gold', 'Catalog stone species'),
    ('CMR', 'QTZ', 'Calacatta Matisse Royale', 'Catalog stone species'),
    ('CLA', 'QTZ', 'Calacatta Milano Gold', 'Catalog stone species'),
    ('CNG', 'QTZ', 'Calacatta Nero Gold', 'Catalog stone species'),
    ('CNM', 'QTZ', 'Calacatta New Milano Gold', 'Catalog stone species'),
    ('CAO', 'QTZ', 'Calacatta Orion', 'Catalog stone species'),
    ('CPG', 'QTZ', 'Calacatta Perla Gold', 'Catalog stone species'),
    ('CPH', 'QTZ', 'Calacatta Phoenix', 'Catalog stone species'),
    ('CRN', 'QTZ', 'Calacatta Regal Black Night', 'Catalog stone species'),
    ('CRV', 'QTZ', 'Calacatta Royal Venetian Gold', 'Catalog stone species'),
    ('CTD', 'QTZ', 'Calacatta Tahoma Duo', 'Catalog stone species'),
    ('CVG', 'QTZ', 'Calacatta Venetian Gold', 'Catalog stone species'),
    ('CLY', 'QTZ', 'Calacatta Venetian Grey', 'Catalog stone species'),
    ('CCA', 'QTZ', 'Calacatta Venetian Grey & Gold', 'Catalog stone species'),
    ('CAZ', 'QTZ', 'Calacatta Zen', 'Catalog stone species'),
    ('COR', 'QTZ', 'Carrara Oro', 'Catalog stone species'),
    ('CAR', 'QTZ', 'Carrara Royale', 'Catalog stone species'),
    ('CRS', 'QTZ', 'Carrara Royale (Super Jumbo)', 'Catalog stone species'),
    ('CSH', 'QTZ', 'Carrara Shadow', 'Catalog stone species'),
    ('CVA', 'QTE', 'Cascade Valley', 'Catalog stone species'),
    ('CEG', 'QTZ', 'Cemento Grey', 'Catalog stone species'),
    ('CLR', 'GRA', 'Clarino', 'Catalog stone species'),
    ('COC', 'GRA', 'Colonial Cream', 'Catalog stone species'),
    ('CWH', 'GRA', 'Colonial White', 'Catalog stone species'),
    ('COG', 'QTZ', 'Concreto Grey', 'Catalog stone species'),
    ('CGY', 'GRA', 'Coral Gray', 'Catalog stone species'),
    ('COE', 'QTE', 'Costa Esmeralda', 'Catalog stone species'),
    ('CRL', 'QTE', 'Cristallo', 'Catalog stone species'),
    ('CWG', 'GEM', 'Crystal White Gemstone', 'Catalog stone species'),
    ('CRF', 'QTE', 'Crystallo Fire', 'Catalog stone species'),
    ('DAV', 'GRA', 'Da Vinci', 'Catalog stone species'),
    ('DWH', 'QTZ', 'Dazzle White', 'Catalog stone species'),
    ('DEM', 'QTE', 'Del Mare', 'Catalog stone species'),
    ('DVI', 'QTE', 'Dolce Vita', 'Catalog stone species'),
    ('EMG', 'QTE', 'Emerald Green', 'Catalog stone species'),
    ('EBL', 'QTE', 'Explosion Blue', 'Catalog stone species'),
    ('FAB', 'DOL', 'Fantasy Brown', 'Catalog stone species'),
    ('FWH', 'QTE', 'Feather White', 'Catalog stone species'),
    ('FCP', 'QTE', 'Fusion Crystal Premium', 'Catalog stone species'),
    ('GIG', 'QTZ', 'Giotto Gold', 'Catalog stone species'),
    ('GGR', 'QTZ', 'Giotto Grey', 'Catalog stone species'),
    ('GCO', 'GRA', 'Gold Coast', 'Catalog stone species'),
    ('GOS', 'GRA', 'Golden Storm', 'Catalog stone species'),
    ('ICW', 'QTE', 'Iceberg White', 'Catalog stone species'),
    ('IJB', 'QTE', 'Ijen Blue', 'Catalog stone species'),
    ('IVC', 'GRA', 'Ivory Coast', 'Catalog stone species'),
    ('KIL', 'QTE', 'Kilimanjaro', 'Catalog stone species'),
    ('LUP', 'GRA', 'Luna Pearl', 'Catalog stone species'),
    ('MAW', 'GRA', 'Mapple White', 'Catalog stone species'),
    ('MBK', 'GRA', 'Marine Black', 'Catalog stone species'),
    ('MIK', 'MRB', 'Mikonos', 'Catalog stone species'),
    ('MBP', 'DOL', 'Mont Blanc Premium', 'Catalog stone species'),
    ('NEL', 'QTZ', 'Nero Linea', 'Catalog stone species'),
    ('NMR', 'MRB', 'Nero Marquina Royale', 'Catalog stone species'),
    ('NTM', 'QTE', 'New! Taj Mahal', 'Catalog stone species'),
    ('OCF', 'QTE', 'Ocean Fantasy', 'Catalog stone species'),
    ('PCL', 'GRA', 'Panda Classico', 'Catalog stone species'),
    ('PNZ', 'MRB', 'Paonazzo', 'Catalog stone species'),
    ('PAG', 'QTE', 'Patagonia Green', 'Catalog stone species'),
    ('PIG', 'QTZ', 'Picasso Gold', 'Catalog stone species'),
    ('PGY', 'QTZ', 'Picasso Grey', 'Catalog stone species'),
    ('PLD', 'GRA', 'Platino Dark', 'Catalog stone species'),
    ('PLB', 'GRA', 'Platinum Black', 'Catalog stone species'),
    ('PDA', 'GRA', 'Platinum Dark', 'Catalog stone species'),
    ('PUW', 'QTZ', 'Pure White', 'Catalog stone species'),
    ('REG', 'GRA', 'Regal Gold', 'Catalog stone species'),
    ('RDT', 'QTE', 'Rio De Taj', 'Catalog stone species'),
    ('RIB', 'QTE', 'River Blue', 'Catalog stone species'),
    ('SES', 'QTE', 'Seattle Sky', 'Catalog stone species'),
    ('SIL', 'GRA', 'Silver Gray', 'Catalog stone species'),
    ('STW', 'GRA', 'Stone Wood', 'Catalog stone species'),
    ('SUW', 'DOL', 'Super White', 'Catalog stone species'),
    ('SWH', 'QTE', 'Supreme White', 'Catalog stone species'),
    ('TAG', 'QTZ', 'Tahoma Gold', 'Catalog stone species'),
    ('TGR', 'QTZ', 'Tahoma Grey', 'Catalog stone species'),
    ('TAP', 'QTE', 'Taj Mahal Perla', 'Catalog stone species'),
    ('TMS', 'QTE', 'Taj Mahal Super Premium', 'Catalog stone species'),
    ('TEG', 'QTE', 'Tempest Green', 'Catalog stone species'),
    ('TIG', 'SCH', 'Titanium Gold', 'Catalog stone species'),
    ('VNC', 'QTE', 'Vancouver', 'Catalog stone species'),
    ('WDA', 'GRA', 'White Dallas', 'Catalog stone species'),
    ('WTM', 'QTE', 'Wow! Taj Mahal', 'Catalog stone species')
)
INSERT INTO tcf.stone_species (organization_id, stone_species_id, stone_class_id, name, description)
SELECT o.id, s.stone_species_id, s.stone_class_id, s.name, s.description
FROM tenants.organizations o
CROSS JOIN canonical_stone_species s
ON CONFLICT (organization_id, stone_species_id) DO UPDATE
SET
  stone_class_id = EXCLUDED.stone_class_id,
  name = EXCLUDED.name,
  description = EXCLUDED.description;
