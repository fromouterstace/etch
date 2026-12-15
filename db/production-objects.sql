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
ALTER TABLE tenants.organizations
  ADD COLUMN IF NOT EXISTS showroom_price_visibility text NOT NULL DEFAULT 'quote_only';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'tenants.organizations'::regclass
      AND conname = 'organizations_showroom_price_visibility_chk'
  ) THEN
    ALTER TABLE tenants.organizations
      ADD CONSTRAINT organizations_showroom_price_visibility_chk
      CHECK (showroom_price_visibility IN ('public', 'hidden', 'quote_only'));
  END IF;
END $$;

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

ALTER TABLE users.system_users
  ADD COLUMN IF NOT EXISTS phone_number text;

CREATE TABLE IF NOT EXISTS users.platform_admin_roles (
  id serial PRIMARY KEY,
  user_id varchar NOT NULL REFERENCES users.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  role text NOT NULL,
  assigned_by text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT platform_admin_roles_user_unique UNIQUE (user_id),
  CONSTRAINT platform_admin_roles_email_unique UNIQUE (email),
  CONSTRAINT platform_admin_roles_role_check CHECK (role IN ('master_admin', 'support', 'read_only'))
);
CREATE INDEX IF NOT EXISTS platform_admin_roles_role_idx
  ON users.platform_admin_roles (role);

CREATE TABLE IF NOT EXISTS users.platform_admin_audit_events (
  id serial PRIMARY KEY,
  actor_id varchar NOT NULL,
  actor_email text NOT NULL,
  actor_role text NOT NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text,
  reason text NOT NULL,
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT platform_admin_audit_events_reason_check CHECK (length(trim(reason)) >= 5)
);
CREATE INDEX IF NOT EXISTS platform_admin_audit_created_idx
  ON users.platform_admin_audit_events (created_at);
CREATE INDEX IF NOT EXISTS platform_admin_audit_actor_idx
  ON users.platform_admin_audit_events (actor_id, created_at);
CREATE INDEX IF NOT EXISTS platform_admin_audit_target_idx
  ON users.platform_admin_audit_events (target_type, target_id, created_at);

CREATE TABLE IF NOT EXISTS users.platform_admin_account_controls (
  user_id varchar PRIMARY KEY REFERENCES users.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'active',
  status_reason text,
  email_verified_override_at timestamp with time zone,
  email_verified_override_by text,
  deleted_at timestamp with time zone,
  recover_until timestamp with time zone,
  merged_into_user_id varchar REFERENCES users.users(id) ON DELETE SET NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT platform_admin_account_status_check CHECK (status IN ('active', 'suspended', 'banned', 'deleted', 'merged')),
  CONSTRAINT platform_admin_account_merge_target_check CHECK (merged_into_user_id IS NULL OR status = 'merged'),
  CONSTRAINT platform_admin_account_recovery_window_check CHECK (recover_until IS NULL OR (deleted_at IS NOT NULL AND recover_until >= deleted_at))
);
CREATE INDEX IF NOT EXISTS platform_admin_account_status_idx
  ON users.platform_admin_account_controls (status, updated_at);

CREATE TABLE IF NOT EXISTS users.platform_admin_account_merges (
  id serial PRIMARY KEY,
  source_user_id varchar NOT NULL,
  source_email text NOT NULL,
  target_user_id varchar NOT NULL,
  target_email text NOT NULL,
  performed_by text NOT NULL,
  reason text NOT NULL,
  membership_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  merged_at timestamp with time zone NOT NULL DEFAULT now(),
  recover_until timestamp with time zone NOT NULL,
  restored_at timestamp with time zone,
  CONSTRAINT platform_admin_account_merge_not_self_check CHECK (source_user_id <> target_user_id),
  CONSTRAINT platform_admin_account_merge_reason_check CHECK (length(trim(reason)) >= 5)
);
CREATE INDEX IF NOT EXISTS platform_admin_account_merge_source_idx
  ON users.platform_admin_account_merges (source_user_id, merged_at);
CREATE INDEX IF NOT EXISTS platform_admin_account_merge_target_idx
  ON users.platform_admin_account_merges (target_user_id, merged_at);

CREATE TABLE IF NOT EXISTS users.platform_admin_impersonation_sessions (
  id serial PRIMARY KEY,
  actor_user_id varchar NOT NULL,
  actor_email text NOT NULL,
  actor_role text NOT NULL,
  target_user_id varchar NOT NULL,
  target_organization_id integer REFERENCES tenants.organizations(id) ON DELETE SET NULL,
  reason text NOT NULL,
  started_at timestamp with time zone NOT NULL DEFAULT now(),
  ended_at timestamp with time zone,
  ended_reason text,
  CONSTRAINT platform_admin_impersonation_actor_role_check CHECK (actor_role IN ('master_admin', 'support')),
  CONSTRAINT platform_admin_impersonation_reason_check CHECK (length(trim(reason)) >= 5)
);
CREATE INDEX IF NOT EXISTS platform_admin_impersonation_actor_idx
  ON users.platform_admin_impersonation_sessions (actor_user_id, started_at);
CREATE INDEX IF NOT EXISTS platform_admin_impersonation_target_idx
  ON users.platform_admin_impersonation_sessions (target_user_id, started_at);
CREATE UNIQUE INDEX IF NOT EXISTS platform_admin_impersonation_one_active_actor_idx
  ON users.platform_admin_impersonation_sessions (actor_user_id)
  WHERE ended_at IS NULL;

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
  ADD COLUMN IF NOT EXISTS legacy_material_order_row_id integer,
  ADD COLUMN IF NOT EXISTS material_order_row_id integer REFERENCES procurement.material_orders(id);
CREATE INDEX IF NOT EXISTS supplier_invoice_items_material_order_row_idx
  ON procurement.supplier_invoice_items (organization_id, material_order_row_id);

ALTER TABLE sales.sales_invoices
  ADD COLUMN IF NOT EXISTS refund_window_hours integer,
  ADD COLUMN IF NOT EXISTS refund_window_configured boolean NOT NULL DEFAULT false;

-- 4. Tenant-scoped feature flag & SEO audit tables (strictly NOT NULL organization_id)
CREATE TABLE IF NOT EXISTS tenants.tenant_feature_flag_overrides (
  id serial PRIMARY KEY,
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
  id serial PRIMARY KEY,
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


-- 10. Create tcf.stones and backfill 463 canonical stone_id rows per organization (idempotent)
-- align tcf.stone_species.stone_class_id to Stone_Materials_by_Class.xlsx, and backfill tcf.stones.

CREATE TABLE IF NOT EXISTS tcf.stones (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
  stone_id text NOT NULL,
  stone_class_id text NOT NULL,
  stone_species_id text NOT NULL,
  name text NOT NULL,
  category text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT stones_org_class_fk
    FOREIGN KEY (organization_id, stone_class_id)
    REFERENCES tcf.stone_classes (organization_id, stone_class_id),
  CONSTRAINT stones_org_species_fk
    FOREIGN KEY (organization_id, stone_species_id)
    REFERENCES tcf.stone_species (organization_id, stone_species_id),
  CONSTRAINT stones_stone_id_format_chk CHECK (stone_id ~ '^[A-Z0-9]{6}$'),
  CONSTRAINT stones_stone_id_composition_chk CHECK (stone_id = stone_class_id || stone_species_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS stones_org_stone_id_uidx
  ON tcf.stones (organization_id, stone_id);
CREATE UNIQUE INDEX IF NOT EXISTS stones_org_class_species_uidx
  ON tcf.stones (organization_id, stone_class_id, stone_species_id);

-- Align tcf.stone_species.stone_class_id to authoritative classes from Stone_Materials_by_Class.xlsx
WITH authoritative_species_classes(stone_species_id, stone_class_id) AS (
  VALUES
    ('ABB', 'GRA'),
    ('ACR', 'QTE'),
    ('ADA', 'QTE'),
    ('ADB', 'QTE'),
    ('ADM', 'QTE'),
    ('AGO', 'GRA'),
    ('AGR', 'QTE'),
    ('ALA', 'GRA'),
    ('ALB', 'QTE'),
    ('ALG', 'QTE'),
    ('ALL', 'QTE'),
    ('ALP', 'GRA'),
    ('ALS', 'GRA'),
    ('ALW', 'GRA'),
    ('AMA', 'GRA'),
    ('AMB', 'GRA'),
    ('AMR', 'QTE'),
    ('AMV', 'GRA'),
    ('ANW', 'GRA'),
    ('ARA', 'MRB'),
    ('ARG', 'QTZ'),
    ('ART', 'QTE'),
    ('ARV', 'GRA'),
    ('ARW', 'GRA'),
    ('ASW', 'QTE'),
    ('ATA', 'GRA'),
    ('ATL', 'QTZ'),
    ('AVA', 'MRB'),
    ('AVL', 'QTZ'),
    ('AVO', 'GRA'),
    ('AWH', 'GRA'),
    ('AYR', 'GRA'),
    ('AZB', 'QTE'),
    ('AZU', 'GRA'),
    ('BAM', 'MRB'),
    ('BAN', 'GRA'),
    ('BAT', 'GRA'),
    ('BAW', 'GRA'),
    ('BBA', 'GRA'),
    ('BCA', 'MRB'),
    ('BCI', 'QTE'),
    ('BDA', 'GRA'),
    ('BDB', 'GRA'),
    ('BDE', 'QTE'),
    ('BDR', 'GRA'),
    ('BDU', 'GRA'),
    ('BEL', 'QTE'),
    ('BES', 'MRB'),
    ('BFA', 'GRA'),
    ('BFL', 'GRA'),
    ('BFO', 'GRA'),
    ('BFY', 'QTE'),
    ('BIA', 'MRB'),
    ('BIE', 'QTZ'),
    ('BIL', 'QTE'),
    ('BIP', 'GRA'),
    ('BIS', 'QTE'),
    ('BIT', 'GRA'),
    ('BLA', 'GRA'),
    ('BLB', 'GRA'),
    ('BLC', 'GRA'),
    ('BLD', 'GRA'),
    ('BLE', 'GRA'),
    ('BLF', 'GRA'),
    ('BLG', 'GRA'),
    ('BLI', 'GRA'),
    ('BLJ', 'GRA'),
    ('BLL', 'GRA'),
    ('BLM', 'GRA'),
    ('BLN', 'QTE'),
    ('BLO', 'MRB'),
    ('BLP', 'GRA'),
    ('BLR', 'QTE'),
    ('BLS', 'MRB'),
    ('BLT', 'GRA'),
    ('BLU', 'GRA'),
    ('BLZ', 'GRA'),
    ('BMA', 'GRA'),
    ('BMI', 'GRA'),
    ('BMN', 'GRA'),
    ('BMO', 'GRA'),
    ('BMS', 'QTE'),
    ('BMY', 'GRA'),
    ('BNI', 'GRA'),
    ('BPE', 'QTZ'),
    ('BPH', 'QTE'),
    ('BRA', 'QTE'),
    ('BRB', 'GRA'),
    ('BRE', 'MRB'),
    ('BRF', 'QTE'),
    ('BRR', 'GRA'),
    ('BRU', 'QTZ'),
    ('BSG', 'GRA'),
    ('BSO', 'SOA'),
    ('BSP', 'QTZ'),
    ('BST', 'GRA'),
    ('BTU', 'GRA'),
    ('BUC', 'QTE'),
    ('BUL', 'MRB'),
    ('CAC', 'QTE'),
    ('CAE', 'MRB'),
    ('CAG', 'MRB'),
    ('CAI', 'GRA'),
    ('CAL', 'GRA'),
    ('CAM', 'QTE'),
    ('CAN', 'GRA'),
    ('CAO', 'QTZ'),
    ('CAP', 'GRA'),
    ('CAR', 'QTZ'),
    ('CAS', 'QTE'),
    ('CAV', 'MRB'),
    ('CAZ', 'QTZ'),
    ('CBG', 'QTZ'),
    ('CBL', 'MRB'),
    ('CCA', 'QTZ'),
    ('CCG', 'QTZ'),
    ('CDM', 'QTE'),
    ('CEG', 'QTZ'),
    ('CGN', 'QTZ'),
    ('CGO', 'GRA'),
    ('CGR', 'GRA'),
    ('CGY', 'QTZ'),
    ('CHA', 'QTE'),
    ('CHE', 'GRA'),
    ('CLA', 'QTZ'),
    ('CLC', 'QTZ'),
    ('CLD', 'QTZ'),
    ('CLG', 'QTZ'),
    ('CLR', 'QTZ'),
    ('CLU', 'QTE'),
    ('CLY', 'QTZ'),
    ('CMA', 'QTE'),
    ('CMG', 'QTZ'),
    ('CMR', 'QTZ'),
    ('CNG', 'QTZ'),
    ('CNM', 'QTZ'),
    ('COC', 'GRA'),
    ('COE', 'QTE'),
    ('COG', 'QTZ'),
    ('COP', 'GRA'),
    ('COR', 'QTZ'),
    ('COS', 'QTE'),
    ('COW', 'QTE'),
    ('CPC', 'MRB'),
    ('CPG', 'QTZ'),
    ('CPH', 'QTZ'),
    ('CRB', 'GRA'),
    ('CRD', 'GRA'),
    ('CRF', 'QTE'),
    ('CRG', 'QTE'),
    ('CRI', 'QTE'),
    ('CRJ', 'GRA'),
    ('CRL', 'QTE'),
    ('CRM', 'MRB'),
    ('CRN', 'QTZ'),
    ('CRP', 'MRB'),
    ('CRS', 'QTZ'),
    ('CRV', 'QTZ'),
    ('CRW', 'QTE'),
    ('CRY', 'QTE'),
    ('CSB', 'QTE'),
    ('CSH', 'QTZ'),
    ('CTD', 'QTZ'),
    ('CVA', 'QTZ'),
    ('CVG', 'QTZ'),
    ('CWG', 'QTE'),
    ('CWH', 'GRA'),
    ('CYG', 'GRA'),
    ('DAV', 'QTE'),
    ('DAW', 'GRA'),
    ('DEM', 'QTE'),
    ('DEP', 'QTE'),
    ('DEW', 'GRA'),
    ('DOG', 'QTE'),
    ('DOV', 'MRB'),
    ('DUM', 'QTE'),
    ('DVI', 'QTZ'),
    ('DWH', 'QTZ'),
    ('DWQ', 'QTE'),
    ('EBA', 'GRA'),
    ('EBL', 'QTE'),
    ('ECL', 'GRA'),
    ('ECW', 'GRA'),
    ('ELG', 'QTE'),
    ('ELY', 'QTE'),
    ('EMG', 'QTE'),
    ('ENG', 'MRB'),
    ('ENI', 'QTE'),
    ('EUB', 'QTE'),
    ('EVE', 'GRA'),
    ('EXB', 'GRA'),
    ('EXW', 'GRA'),
    ('FAB', 'QTE'),
    ('FAL', 'QTE'),
    ('FCP', 'QTE'),
    ('FEW', 'GRA'),
    ('FIE', 'GRA'),
    ('FRA', 'QTE'),
    ('FUS', 'QTE'),
    ('FWH', 'QTZ'),
    ('GAL', 'QTE'),
    ('GAW', 'GRA'),
    ('GCO', 'QTZ'),
    ('GGR', 'QTZ'),
    ('GIC', 'GRA'),
    ('GIF', 'GRA'),
    ('GIG', 'QTZ'),
    ('GIO', 'GRA'),
    ('GIV', 'GRA'),
    ('GIY', 'GRA'),
    ('GOC', 'GRA'),
    ('GOJ', 'GRA'),
    ('GOS', 'QTE'),
    ('GOV', 'GRA'),
    ('GRC', 'QTE'),
    ('GRG', 'GRA'),
    ('GWH', 'QTE'),
    ('HIW', 'GRA'),
    ('HRR', 'GRA'),
    ('HUM', 'GRA'),
    ('HUR', 'GRA'),
    ('ICA', 'GRA'),
    ('ICW', 'QTZ'),
    ('IJB', 'QTE'),
    ('ILL', 'QTE'),
    ('IMG', 'GRA'),
    ('IMP', 'GRA'),
    ('INW', 'QTE'),
    ('IVC', 'QTZ'),
    ('IWH', 'QTE'),
    ('JAC', 'QTE'),
    ('JAG', 'GRA'),
    ('JAS', 'GRA'),
    ('KAB', 'QTE'),
    ('KAL', 'QTE'),
    ('KIL', 'QTE'),
    ('KLA', 'GRA'),
    ('KOZ', 'GRA'),
    ('KRI', 'QTE'),
    ('KRY', 'QTE'),
    ('LAB', 'GRA'),
    ('LAP', 'QTE'),
    ('LAV', 'GRA'),
    ('LEN', 'GRA'),
    ('LEP', 'MRB'),
    ('LON', 'QTE'),
    ('LOS', 'QTE'),
    ('LUM', 'MRB'),
    ('LUP', 'GRA'),
    ('MAB', 'QTE'),
    ('MAD', 'MRB'),
    ('MAE', 'QTE'),
    ('MAF', 'QTE'),
    ('MAG', 'GRA'),
    ('MAJ', 'QTE'),
    ('MAK', 'GRA'),
    ('MAL', 'QTE'),
    ('MAN', 'QTE'),
    ('MAO', 'GRA'),
    ('MAP', 'QTE'),
    ('MAR', 'GRA'),
    ('MAS', 'GRA'),
    ('MAT', 'GRA'),
    ('MAW', 'QTZ'),
    ('MBE', 'QTE'),
    ('MBI', 'QTE'),
    ('MBK', 'SOA'),
    ('MBL', 'GRA'),
    ('MBO', 'QTE'),
    ('MBP', 'QTE'),
    ('MCI', 'GRA'),
    ('MDA', 'MRB'),
    ('MDE', 'QTE'),
    ('MDR', 'QTE'),
    ('MEC', 'GRA'),
    ('MED', 'MRB'),
    ('MER', 'QTE'),
    ('MET', 'GRA'),
    ('MEX', 'QTE'),
    ('MGN', 'QTE'),
    ('MGR', 'QTE'),
    ('MID', 'QTE'),
    ('MIK', 'QTE'),
    ('MNH', 'GRA'),
    ('MNL', 'QTE'),
    ('MNT', 'QTE'),
    ('MOB', 'QTE'),
    ('MOH', 'QTE'),
    ('MON', 'QTE'),
    ('MSK', 'GRA'),
    ('NAC', 'QTE'),
    ('NAI', 'QTE'),
    ('NAL', 'GRA'),
    ('NAN', 'GRA'),
    ('NAP', 'GRA'),
    ('NEA', 'GRA'),
    ('NEB', 'GRA'),
    ('NEC', 'GRA'),
    ('NEG', 'GRA'),
    ('NEL', 'QTZ'),
    ('NEM', 'MRB'),
    ('NEQ', 'MRB'),
    ('NES', 'MRB'),
    ('NEV', 'GRA'),
    ('NEZ', 'GRA'),
    ('NGA', 'GRA'),
    ('NGR', 'GRA'),
    ('NMR', 'QTZ'),
    ('NOS', 'MRB'),
    ('NOW', 'QTE'),
    ('NTM', 'QTZ'),
    ('NUA', 'QTE'),
    ('NUV', 'MRB'),
    ('NVG', 'GRA'),
    ('OCB', 'QTE'),
    ('OCF', 'QTE'),
    ('OLY', 'GRA'),
    ('OMB', 'GRA'),
    ('OPG', 'GRA'),
    ('ORB', 'GRA'),
    ('ORI', 'GRA'),
    ('ORL', 'GRA'),
    ('OUB', 'GRA'),
    ('OVV', 'QTE'),
    ('PAC', 'QTE'),
    ('PAG', 'QTE'),
    ('PAM', 'MRB'),
    ('PAO', 'GRA'),
    ('PAT', 'GRA'),
    ('PCL', 'QTZ'),
    ('PDA', 'QTE'),
    ('PEV', 'QTE'),
    ('PGR', 'QTE'),
    ('PGY', 'QTZ'),
    ('PIC', 'GRA'),
    ('PIG', 'QTZ'),
    ('PIT', 'GRA'),
    ('PIW', 'GRA'),
    ('PLB', 'QTE'),
    ('PLD', 'QTE'),
    ('PNZ', 'MRB'),
    ('POG', 'QTE'),
    ('POL', 'QTE'),
    ('POP', 'QTE'),
    ('POR', 'GRA'),
    ('POV', 'QTE'),
    ('POW', 'QTE'),
    ('PRL', 'QTE'),
    ('PUW', 'QTZ'),
    ('PYB', 'GRA'),
    ('RAI', 'MRB'),
    ('RDT', 'QTZ'),
    ('REB', 'GRA'),
    ('RED', 'GRA'),
    ('REG', 'QTZ'),
    ('RFG', 'MRB'),
    ('RIB', 'MRB'),
    ('RIW', 'GRA'),
    ('ROB', 'GRA'),
    ('ROI', 'QTE'),
    ('ROM', 'GRA'),
    ('ROV', 'GRA'),
    ('SAB', 'GRA'),
    ('SAC', 'GRA'),
    ('SAG', 'GRA'),
    ('SAI', 'GRA'),
    ('SAN', 'QTE'),
    ('SAR', 'GRA'),
    ('SAT', 'MRB'),
    ('SAW', 'GRA'),
    ('SBB', 'GRA'),
    ('SBP', 'GRA'),
    ('SCC', 'GRA'),
    ('SCR', 'QTE'),
    ('SEB', 'MRB'),
    ('SEP', 'QTE'),
    ('SER', 'TRV'),
    ('SES', 'QTZ'),
    ('SGO', 'QTE'),
    ('SGR', 'QTE'),
    ('SGY', 'GRA'),
    ('SHG', 'QTE'),
    ('SIG', 'GRA'),
    ('SIL', 'GRA'),
    ('SIW', 'GRA'),
    ('SKP', 'QTE'),
    ('SKY', 'GRA'),
    ('SLR', 'GRA'),
    ('SNF', 'GRA'),
    ('SNT', 'QTE'),
    ('SOD', 'GRA'),
    ('SOL', 'GRA'),
    ('SPA', 'GRA'),
    ('SPB', 'GRA'),
    ('SPC', 'QTE'),
    ('SPG', 'MRB'),
    ('STA', 'QTE'),
    ('STG', 'GRA'),
    ('STR', 'GRA'),
    ('STW', 'QTE'),
    ('SUF', 'GRA'),
    ('SUW', 'DOL'),
    ('SWH', 'QTZ'),
    ('TAG', 'QTZ'),
    ('TAP', 'QTE'),
    ('TEG', 'QTE'),
    ('TFP', 'TRV'),
    ('TGR', 'QTZ'),
    ('THA', 'MRB'),
    ('THU', 'QTE'),
    ('TIG', 'GRA'),
    ('TIT', 'GRA'),
    ('TMS', 'QTE'),
    ('TOR', 'GRA'),
    ('TPR', 'TRV'),
    ('TRV', 'TRV'),
    ('TYB', 'GRA'),
    ('VAB', 'QTE'),
    ('VAG', 'GRA'),
    ('VAL', 'GRA'),
    ('VAN', 'GRA'),
    ('VEF', 'QTE'),
    ('VEI', 'MRB'),
    ('VEO', 'QTE'),
    ('VEP', 'GRA'),
    ('VEU', 'GRA'),
    ('VEV', 'QTE'),
    ('VGO', 'QTE'),
    ('VIB', 'GRA'),
    ('VIE', 'GRA'),
    ('VIF', 'QTE'),
    ('VIL', 'GRA'),
    ('VIV', 'GRA'),
    ('VIW', 'GRA'),
    ('VNC', 'QTE'),
    ('VOL', 'MRB'),
    ('VUL', 'GRA'),
    ('VWH', 'GRA'),
    ('WDA', 'GRA'),
    ('WHB', 'GRA'),
    ('WHD', 'MRB'),
    ('WHI', 'GRA'),
    ('WHJ', 'GRA'),
    ('WHM', 'QTE'),
    ('WHO', 'GRA'),
    ('WHP', 'QTE'),
    ('WHT', 'QTE'),
    ('WHV', 'GRA'),
    ('WIW', 'GRA'),
    ('WOR', 'GRA'),
    ('WPE', 'GRA'),
    ('WTI', 'GRA'),
    ('WTM', 'QTZ'),
    ('YOS', 'QTE')
)
UPDATE tcf.stone_species sp
SET stone_class_id = a.stone_class_id
FROM authoritative_species_classes a
WHERE sp.stone_species_id = a.stone_species_id
  AND sp.stone_class_id <> a.stone_class_id;

-- Backfill tcf.stones for all organizations (idempotent)
WITH canonical_stones(stone_id, stone_class_id, stone_species_id, name, category, description) AS (
  VALUES
    ('DOLSUW', 'DOL', 'SUW', 'Super White', 'Metamorphic', 'Canonical natural stone (DOL + SUW)'),
    ('GRAABB', 'GRA', 'ABB', 'Absolute Black', 'Igneous', 'Canonical natural stone (GRA + ABB)'),
    ('GRAAGO', 'GRA', 'AGO', 'Alaska Gold', 'Igneous', 'Canonical natural stone (GRA + AGO)'),
    ('GRAALA', 'GRA', 'ALA', 'Alaska Antico', 'Igneous', 'Canonical natural stone (GRA + ALA)'),
    ('GRAALP', 'GRA', 'ALP', 'Alpinus', 'Igneous', 'Canonical natural stone (GRA + ALP)'),
    ('GRAALS', 'GRA', 'ALS', 'Alaskino', 'Igneous', 'Canonical natural stone (GRA + ALS)'),
    ('GRAALW', 'GRA', 'ALW', 'Alpinus White', 'Igneous', 'Canonical natural stone (GRA + ALW)'),
    ('GRAAMA', 'GRA', 'AMA', 'Amaretto', 'Igneous', 'Canonical natural stone (GRA + AMA)'),
    ('GRAAMB', 'GRA', 'AMB', 'American Black', 'Igneous', 'Canonical natural stone (GRA + AMB)'),
    ('GRAAMV', 'GRA', 'AMV', 'Amarillo Victoria', 'Igneous', 'Canonical natural stone (GRA + AMV)'),
    ('GRAANW', 'GRA', 'ANW', 'Antartic White', 'Igneous', 'Canonical natural stone (GRA + ANW)'),
    ('GRAARV', 'GRA', 'ARV', 'Artic Valley', 'Igneous', 'Canonical natural stone (GRA + ARV)'),
    ('GRAARW', 'GRA', 'ARW', 'Artic White', 'Igneous', 'Canonical natural stone (GRA + ARW)'),
    ('GRAATA', 'GRA', 'ATA', 'Atacama', 'Igneous', 'Canonical natural stone (GRA + ATA)'),
    ('GRAAVO', 'GRA', 'AVO', 'Avorio', 'Igneous', 'Canonical natural stone (GRA + AVO)'),
    ('GRAAWH', 'GRA', 'AWH', 'Aspen White', 'Igneous', 'Canonical natural stone (GRA + AWH)'),
    ('GRAAYR', 'GRA', 'AYR', 'Ayres', 'Igneous', 'Canonical natural stone (GRA + AYR)'),
    ('GRAAZU', 'GRA', 'AZU', 'Azurite', 'Igneous', 'Canonical natural stone (GRA + AZU)'),
    ('GRABAN', 'GRA', 'BAN', 'Blanco Antico', 'Igneous', 'Canonical natural stone (GRA + BAN)'),
    ('GRABAT', 'GRA', 'BAT', 'Blanco Atlantico', 'Igneous', 'Canonical natural stone (GRA + BAT)'),
    ('GRABAW', 'GRA', 'BAW', 'Bali White', 'Igneous', 'Canonical natural stone (GRA + BAW)'),
    ('GRABBA', 'GRA', 'BBA', 'Blue Bahia', 'Igneous', 'Canonical natural stone (GRA + BBA)'),
    ('GRABDA', 'GRA', 'BDA', 'Blanco Dallas', 'Igneous', 'Canonical natural stone (GRA + BDA)'),
    ('GRABDB', 'GRA', 'BDB', 'Blanc Du Blanc', 'Igneous', 'Canonical natural stone (GRA + BDB)'),
    ('GRABDR', 'GRA', 'BDR', 'Blanco Dallas Resinado', 'Igneous', 'Canonical natural stone (GRA + BDR)'),
    ('GRABDU', 'GRA', 'BDU', 'Blue Dunes', 'Igneous', 'Canonical natural stone (GRA + BDU)'),
    ('GRABFA', 'GRA', 'BFA', 'Blue Fantasy', 'Igneous', 'Canonical natural stone (GRA + BFA)'),
    ('GRABFL', 'GRA', 'BFL', 'Blue Flowers', 'Igneous', 'Canonical natural stone (GRA + BFL)'),
    ('GRABFO', 'GRA', 'BFO', 'Blanco Fortaleza', 'Igneous', 'Canonical natural stone (GRA + BFO)'),
    ('GRABIP', 'GRA', 'BIP', 'Blanco Ipanema', 'Igneous', 'Canonical natural stone (GRA + BIP)'),
    ('GRABIT', 'GRA', 'BIT', 'Blanco Itaunas', 'Igneous', 'Canonical natural stone (GRA + BIT)'),
    ('GRABLA', 'GRA', 'BLA', 'Black Amber', 'Igneous', 'Canonical natural stone (GRA + BLA)'),
    ('GRABLB', 'GRA', 'BLB', 'Black Bravo', 'Igneous', 'Canonical natural stone (GRA + BLB)'),
    ('GRABLC', 'GRA', 'BLC', 'Black Cosmic', 'Igneous', 'Canonical natural stone (GRA + BLC)'),
    ('GRABLD', 'GRA', 'BLD', 'Black Diamond', 'Igneous', 'Canonical natural stone (GRA + BLD)'),
    ('GRABLE', 'GRA', 'BLE', 'Blanc Espere', 'Igneous', 'Canonical natural stone (GRA + BLE)'),
    ('GRABLF', 'GRA', 'BLF', 'Black Fantasy', 'Igneous', 'Canonical natural stone (GRA + BLF)'),
    ('GRABLG', 'GRA', 'BLG', 'Black Galaxy', 'Igneous', 'Canonical natural stone (GRA + BLG)'),
    ('GRABLI', 'GRA', 'BLI', 'Black Indian', 'Igneous', 'Canonical natural stone (GRA + BLI)'),
    ('GRABLJ', 'GRA', 'BLJ', 'Blue Jeans', 'Igneous', 'Canonical natural stone (GRA + BLJ)'),
    ('GRABLL', 'GRA', 'BLL', 'Black Lunar', 'Igneous', 'Canonical natural stone (GRA + BLL)'),
    ('GRABLM', 'GRA', 'BLM', 'Black Marinace', 'Igneous', 'Canonical natural stone (GRA + BLM)'),
    ('GRABLP', 'GRA', 'BLP', 'Black Pearl', 'Igneous', 'Canonical natural stone (GRA + BLP)'),
    ('GRABLT', 'GRA', 'BLT', 'Black Taurus', 'Igneous', 'Canonical natural stone (GRA + BLT)'),
    ('GRABLU', 'GRA', 'BLU', 'Blanc Luminix', 'Igneous', 'Canonical natural stone (GRA + BLU)'),
    ('GRABLZ', 'GRA', 'BLZ', 'Black Zwicky', 'Igneous', 'Canonical natural stone (GRA + BLZ)'),
    ('GRABMA', 'GRA', 'BMA', 'Blanco Marfim', 'Igneous', 'Canonical natural stone (GRA + BMA)'),
    ('GRABMI', 'GRA', 'BMI', 'Black Mist', 'Igneous', 'Canonical natural stone (GRA + BMI)'),
    ('GRABMN', 'GRA', 'BMN', 'Black Mountain', 'Igneous', 'Canonical natural stone (GRA + BMN)'),
    ('GRABMO', 'GRA', 'BMO', 'Black Motion', 'Igneous', 'Canonical natural stone (GRA + BMO)'),
    ('GRABMY', 'GRA', 'BMY', 'Black Myst', 'Igneous', 'Canonical natural stone (GRA + BMY)'),
    ('GRABNI', 'GRA', 'BNI', 'Blue Night', 'Igneous', 'Canonical natural stone (GRA + BNI)'),
    ('GRABRB', 'GRA', 'BRB', 'Brazilian Black', 'Igneous', 'Canonical natural stone (GRA + BRB)'),
    ('GRABRR', 'GRA', 'BRR', 'Brazilian Red', 'Igneous', 'Canonical natural stone (GRA + BRR)'),
    ('GRABSG', 'GRA', 'BSG', 'Black Sea G', 'Igneous', 'Canonical natural stone (GRA + BSG)'),
    ('GRABST', 'GRA', 'BST', 'Black Storm', 'Igneous', 'Canonical natural stone (GRA + BST)'),
    ('GRABTU', 'GRA', 'BTU', 'Blanco Tulum', 'Igneous', 'Canonical natural stone (GRA + BTU)'),
    ('GRACAI', 'GRA', 'CAI', 'Cafe Imperial', 'Igneous', 'Canonical natural stone (GRA + CAI)'),
    ('GRACAL', 'GRA', 'CAL', 'California', 'Igneous', 'Canonical natural stone (GRA + CAL)'),
    ('GRACAN', 'GRA', 'CAN', 'Candeias', 'Igneous', 'Canonical natural stone (GRA + CAN)'),
    ('GRACAP', 'GRA', 'CAP', 'Capri', 'Igneous', 'Canonical natural stone (GRA + CAP)'),
    ('GRACGO', 'GRA', 'CGO', 'Carioca Gold', 'Igneous', 'Canonical natural stone (GRA + CGO)'),
    ('GRACGR', 'GRA', 'CGR', 'Castelo Grey', 'Igneous', 'Canonical natural stone (GRA + CGR)'),
    ('GRACHE', 'GRA', 'CHE', 'Cheyenne', 'Igneous', 'Canonical natural stone (GRA + CHE)'),
    ('GRACOC', 'GRA', 'COC', 'Colonial Cream', 'Igneous', 'Canonical natural stone (GRA + COC)'),
    ('GRACOP', 'GRA', 'COP', 'Copacabana', 'Igneous', 'Canonical natural stone (GRA + COP)'),
    ('GRACRB', 'GRA', 'CRB', 'Crema Bordeaux', 'Igneous', 'Canonical natural stone (GRA + CRB)'),
    ('GRACRD', 'GRA', 'CRD', 'Crema Delicatus', 'Igneous', 'Canonical natural stone (GRA + CRD)'),
    ('GRACRJ', 'GRA', 'CRJ', 'Crema Julia', 'Igneous', 'Canonical natural stone (GRA + CRJ)'),
    ('GRACWH', 'GRA', 'CWH', 'Colonial White', 'Igneous', 'Canonical natural stone (GRA + CWH)'),
    ('GRACYG', 'GRA', 'CYG', 'Cygnus', 'Igneous', 'Canonical natural stone (GRA + CYG)'),
    ('GRADAW', 'GRA', 'DAW', 'Dalia White', 'Igneous', 'Canonical natural stone (GRA + DAW)'),
    ('GRADEW', 'GRA', 'DEW', 'Delicatus White', 'Igneous', 'Canonical natural stone (GRA + DEW)'),
    ('GRAEBA', 'GRA', 'EBA', 'Ebano', 'Igneous', 'Canonical natural stone (GRA + EBA)'),
    ('GRAECL', 'GRA', 'ECL', 'Eclipse', 'Igneous', 'Canonical natural stone (GRA + ECL)'),
    ('GRAECW', 'GRA', 'ECW', 'Eclipse White', 'Igneous', 'Canonical natural stone (GRA + ECW)'),
    ('GRAEVE', 'GRA', 'EVE', 'Everest', 'Igneous', 'Canonical natural stone (GRA + EVE)'),
    ('GRAEXB', 'GRA', 'EXB', 'Explosion Black', 'Igneous', 'Canonical natural stone (GRA + EXB)'),
    ('GRAEXW', 'GRA', 'EXW', 'Extreme White', 'Igneous', 'Canonical natural stone (GRA + EXW)'),
    ('GRAFEW', 'GRA', 'FEW', 'Feline White', 'Igneous', 'Canonical natural stone (GRA + FEW)'),
    ('GRAFIE', 'GRA', 'FIE', 'Fiesta', 'Igneous', 'Canonical natural stone (GRA + FIE)'),
    ('GRAGAW', 'GRA', 'GAW', 'Galaxy White', 'Igneous', 'Canonical natural stone (GRA + GAW)'),
    ('GRAGIC', 'GRA', 'GIC', 'Giallo Crystal', 'Igneous', 'Canonical natural stone (GRA + GIC)'),
    ('GRAGIF', 'GRA', 'GIF', 'Giallo Fiorito', 'Igneous', 'Canonical natural stone (GRA + GIF)'),
    ('GRAGIO', 'GRA', 'GIO', 'Giallo Ornamental', 'Igneous', 'Canonical natural stone (GRA + GIO)'),
    ('GRAGIV', 'GRA', 'GIV', 'Giallo Verona', 'Igneous', 'Canonical natural stone (GRA + GIV)'),
    ('GRAGIY', 'GRA', 'GIY', 'Giallo Yasmine', 'Igneous', 'Canonical natural stone (GRA + GIY)'),
    ('GRAGOC', 'GRA', 'GOC', 'Golden Crystal', 'Igneous', 'Canonical natural stone (GRA + GOC)'),
    ('GRAGOJ', 'GRA', 'GOJ', 'Golden Jaguar', 'Igneous', 'Canonical natural stone (GRA + GOJ)'),
    ('GRAGOV', 'GRA', 'GOV', 'Golden Vintage', 'Igneous', 'Canonical natural stone (GRA + GOV)'),
    ('GRAGRG', 'GRA', 'GRG', 'Grey Goose', 'Igneous', 'Canonical natural stone (GRA + GRG)'),
    ('GRAHIW', 'GRA', 'HIW', 'Himalaya White', 'Igneous', 'Canonical natural stone (GRA + HIW)'),
    ('GRAHRR', 'GRA', 'HRR', 'Hurricane', 'Igneous', 'Canonical natural stone (GRA + HRR)'),
    ('GRAHUM', 'GRA', 'HUM', 'Humaita', 'Igneous', 'Canonical natural stone (GRA + HUM)'),
    ('GRAHUR', 'GRA', 'HUR', 'Huron', 'Igneous', 'Canonical natural stone (GRA + HUR)'),
    ('GRAICA', 'GRA', 'ICA', 'Icarai', 'Igneous', 'Canonical natural stone (GRA + ICA)'),
    ('GRAIMG', 'GRA', 'IMG', 'Imperial Grey', 'Igneous', 'Canonical natural stone (GRA + IMG)'),
    ('GRAIMP', 'GRA', 'IMP', 'Imperial', 'Igneous', 'Canonical natural stone (GRA + IMP)'),
    ('GRAJAG', 'GRA', 'JAG', 'Jaguar', 'Igneous', 'Canonical natural stone (GRA + JAG)'),
    ('GRAJAS', 'GRA', 'JAS', 'Jaspe', 'Igneous', 'Canonical natural stone (GRA + JAS)'),
    ('GRAKLA', 'GRA', 'KLA', 'Kashmir Lapidus', 'Igneous', 'Canonical natural stone (GRA + KLA)'),
    ('GRAKOZ', 'GRA', 'KOZ', 'Kozmus', 'Igneous', 'Canonical natural stone (GRA + KOZ)'),
    ('GRALAB', 'GRA', 'LAB', 'Labareda', 'Igneous', 'Canonical natural stone (GRA + LAB)'),
    ('GRALAV', 'GRA', 'LAV', 'Lava Vecchia', 'Igneous', 'Canonical natural stone (GRA + LAV)'),
    ('GRALEN', 'GRA', 'LEN', 'Lennon', 'Igneous', 'Canonical natural stone (GRA + LEN)'),
    ('GRALUP', 'GRA', 'LUP', 'Luna Pearl', 'Igneous', 'Canonical natural stone (GRA + LUP)'),
    ('GRAMAG', 'GRA', 'MAG', 'Magma Gold', 'Igneous', 'Canonical natural stone (GRA + MAG)'),
    ('GRAMAK', 'GRA', 'MAK', 'Makalu', 'Igneous', 'Canonical natural stone (GRA + MAK)'),
    ('GRAMAO', 'GRA', 'MAO', 'Maori', 'Igneous', 'Canonical natural stone (GRA + MAO)'),
    ('GRAMAR', 'GRA', 'MAR', 'Maracuja', 'Igneous', 'Canonical natural stone (GRA + MAR)'),
    ('GRAMAS', 'GRA', 'MAS', 'Mascalzone', 'Igneous', 'Canonical natural stone (GRA + MAS)'),
    ('GRAMAT', 'GRA', 'MAT', 'Matrix', 'Igneous', 'Canonical natural stone (GRA + MAT)'),
    ('GRAMBL', 'GRA', 'MBL', 'Mamba Black', 'Igneous', 'Canonical natural stone (GRA + MBL)'),
    ('GRAMCI', 'GRA', 'MCI', 'Metalica Cianitus', 'Igneous', 'Canonical natural stone (GRA + MCI)'),
    ('GRAMEC', 'GRA', 'MEC', 'Metal Chrome', 'Igneous', 'Canonical natural stone (GRA + MEC)'),
    ('GRAMET', 'GRA', 'MET', 'Metalicus', 'Igneous', 'Canonical natural stone (GRA + MET)'),
    ('GRAMNH', 'GRA', 'MNH', 'Manhattan', 'Igneous', 'Canonical natural stone (GRA + MNH)'),
    ('GRAMON', 'GRA', 'MON', 'Monalisa', 'Igneous', 'Canonical natural stone (GRA + MON)'),
    ('GRAMSK', 'GRA', 'MSK', 'Maskaratus', 'Igneous', 'Canonical natural stone (GRA + MSK)'),
    ('GRANAL', 'GRA', 'NAL', 'Napoli Light', 'Igneous', 'Canonical natural stone (GRA + NAL)'),
    ('GRANAN', 'GRA', 'NAN', 'Negro Angola', 'Igneous', 'Canonical natural stone (GRA + NAN)'),
    ('GRANAP', 'GRA', 'NAP', 'Napolli', 'Igneous', 'Canonical natural stone (GRA + NAP)'),
    ('GRANEA', 'GRA', 'NEA', 'Negro Absoluto', 'Igneous', 'Canonical natural stone (GRA + NEA)'),
    ('GRANEB', 'GRA', 'NEB', 'Netuno Bordeaux', 'Igneous', 'Canonical natural stone (GRA + NEB)'),
    ('GRANEC', 'GRA', 'NEC', 'New Caledonia', 'Igneous', 'Canonical natural stone (GRA + NEC)'),
    ('GRANEG', 'GRA', 'NEG', 'Negresco', 'Igneous', 'Canonical natural stone (GRA + NEG)'),
    ('GRANEV', 'GRA', 'NEV', 'Negro Venata', 'Igneous', 'Canonical natural stone (GRA + NEV)'),
    ('GRANEZ', 'GRA', 'NEZ', 'Negro Zimbawe', 'Igneous', 'Canonical natural stone (GRA + NEZ)'),
    ('GRANGA', 'GRA', 'NGA', 'Negro Galaxy', 'Igneous', 'Canonical natural stone (GRA + NGA)'),
    ('GRANGR', 'GRA', 'NGR', 'Negrito', 'Igneous', 'Canonical natural stone (GRA + NGR)'),
    ('GRANVG', 'GRA', 'NVG', 'New Venetian Gold', 'Igneous', 'Canonical natural stone (GRA + NVG)'),
    ('GRAOLY', 'GRA', 'OLY', 'Olympus', 'Igneous', 'Canonical natural stone (GRA + OLY)'),
    ('GRAOMB', 'GRA', 'OMB', 'Omega Black', 'Igneous', 'Canonical natural stone (GRA + OMB)'),
    ('GRAOPG', 'GRA', 'OPG', 'Opereta Gold', 'Igneous', 'Canonical natural stone (GRA + OPG)'),
    ('GRAORB', 'GRA', 'ORB', 'Oro Brasil', 'Igneous', 'Canonical natural stone (GRA + ORB)'),
    ('GRAORI', 'GRA', 'ORI', 'Orion', 'Igneous', 'Canonical natural stone (GRA + ORI)'),
    ('GRAORL', 'GRA', 'ORL', 'Ornamental Light', 'Igneous', 'Canonical natural stone (GRA + ORL)'),
    ('GRAOUB', 'GRA', 'OUB', 'Ouro Branco', 'Igneous', 'Canonical natural stone (GRA + OUB)'),
    ('GRAPAO', 'GRA', 'PAO', 'Panda Ouro', 'Igneous', 'Canonical natural stone (GRA + PAO)'),
    ('GRAPAT', 'GRA', 'PAT', 'Patagonia', 'Igneous', 'Canonical natural stone (GRA + PAT)'),
    ('GRAPIC', 'GRA', 'PIC', 'Pictor', 'Igneous', 'Canonical natural stone (GRA + PIC)'),
    ('GRAPIT', 'GRA', 'PIT', 'Pitaya', 'Igneous', 'Canonical natural stone (GRA + PIT)'),
    ('GRAPIW', 'GRA', 'PIW', 'Piracema White', 'Igneous', 'Canonical natural stone (GRA + PIW)'),
    ('GRAPOR', 'GRA', 'POR', 'Portofino', 'Igneous', 'Canonical natural stone (GRA + POR)'),
    ('GRAPYB', 'GRA', 'PYB', 'Python Black', 'Igneous', 'Canonical natural stone (GRA + PYB)'),
    ('GRAREB', 'GRA', 'REB', 'Red Bourdeaux', 'Igneous', 'Canonical natural stone (GRA + REB)'),
    ('GRARED', 'GRA', 'RED', 'Red Dragon', 'Igneous', 'Canonical natural stone (GRA + RED)'),
    ('GRARIW', 'GRA', 'RIW', 'River White', 'Igneous', 'Canonical natural stone (GRA + RIW)'),
    ('GRAROB', 'GRA', 'ROB', 'Royal Brown', 'Igneous', 'Canonical natural stone (GRA + ROB)'),
    ('GRAROM', 'GRA', 'ROM', 'Rocky Mountain', 'Igneous', 'Canonical natural stone (GRA + ROM)'),
    ('GRAROV', 'GRA', 'ROV', 'Rojo Verona', 'Igneous', 'Canonical natural stone (GRA + ROV)'),
    ('GRASAB', 'GRA', 'SAB', 'Salinas Black', 'Igneous', 'Canonical natural stone (GRA + SAB)'),
    ('GRASAC', 'GRA', 'SAC', 'Santa Cecilia', 'Igneous', 'Canonical natural stone (GRA + SAC)'),
    ('GRASAG', 'GRA', 'SAG', 'San Gabriel', 'Igneous', 'Canonical natural stone (GRA + SAG)'),
    ('GRASAI', 'GRA', 'SAI', 'Santa Ines', 'Igneous', 'Canonical natural stone (GRA + SAI)'),
    ('GRASAR', 'GRA', 'SAR', 'San Rafael', 'Igneous', 'Canonical natural stone (GRA + SAR)'),
    ('GRASAW', 'GRA', 'SAW', 'Salinas White', 'Igneous', 'Canonical natural stone (GRA + SAW)'),
    ('GRASBB', 'GRA', 'SBB', 'San Benedict Black', 'Igneous', 'Canonical natural stone (GRA + SBB)'),
    ('GRASBP', 'GRA', 'SBP', 'Silver Blue Pearl', 'Igneous', 'Canonical natural stone (GRA + SBP)'),
    ('GRASCC', 'GRA', 'SCC', 'Santa Cecilia Classic', 'Igneous', 'Canonical natural stone (GRA + SCC)'),
    ('GRASGY', 'GRA', 'SGY', 'Saturnia Grey', 'Igneous', 'Canonical natural stone (GRA + SGY)'),
    ('GRASIG', 'GRA', 'SIG', 'Silver Grey', 'Igneous', 'Canonical natural stone (GRA + SIG)'),
    ('GRASIL', 'GRA', 'SIL', 'Silver Gray', 'Igneous', 'Canonical natural stone (GRA + SIL)'),
    ('GRASIW', 'GRA', 'SIW', 'Siberian White', 'Igneous', 'Canonical natural stone (GRA + SIW)'),
    ('GRASKY', 'GRA', 'SKY', 'Skyfalls', 'Igneous', 'Canonical natural stone (GRA + SKY)'),
    ('GRASLR', 'GRA', 'SLR', 'Solarius', 'Igneous', 'Canonical natural stone (GRA + SLR)'),
    ('GRASNF', 'GRA', 'SNF', 'Snow Fall', 'Igneous', 'Canonical natural stone (GRA + SNF)'),
    ('GRASOD', 'GRA', 'SOD', 'Sodalita', 'Igneous', 'Canonical natural stone (GRA + SOD)'),
    ('GRASOL', 'GRA', 'SOL', 'Solar', 'Igneous', 'Canonical natural stone (GRA + SOL)'),
    ('GRASPA', 'GRA', 'SPA', 'Spartacus', 'Igneous', 'Canonical natural stone (GRA + SPA)'),
    ('GRASPB', 'GRA', 'SPB', 'Splendour Blue', 'Igneous', 'Canonical natural stone (GRA + SPB)'),
    ('GRASTG', 'GRA', 'STG', 'Steel Grey', 'Igneous', 'Canonical natural stone (GRA + STG)'),
    ('GRASTR', 'GRA', 'STR', 'Saturnia', 'Igneous', 'Canonical natural stone (GRA + STR)'),
    ('GRASUF', 'GRA', 'SUF', 'Sun Flower', 'Igneous', 'Canonical natural stone (GRA + SUF)'),
    ('GRATIG', 'GRA', 'TIG', 'Titanium Gold', 'Igneous', 'Canonical natural stone (GRA + TIG)'),
    ('GRATIT', 'GRA', 'TIT', 'Titanium', 'Igneous', 'Canonical natural stone (GRA + TIT)'),
    ('GRATOR', 'GRA', 'TOR', 'Torrentino', 'Igneous', 'Canonical natural stone (GRA + TOR)'),
    ('GRATYB', 'GRA', 'TYB', 'Typhoon Bourdeaux', 'Igneous', 'Canonical natural stone (GRA + TYB)'),
    ('GRAVAG', 'GRA', 'VAG', 'Valhala Gold', 'Igneous', 'Canonical natural stone (GRA + VAG)'),
    ('GRAVAL', 'GRA', 'VAL', 'Valhala', 'Igneous', 'Canonical natural stone (GRA + VAL)'),
    ('GRAVAN', 'GRA', 'VAN', 'Valle Nevado', 'Igneous', 'Canonical natural stone (GRA + VAN)'),
    ('GRAVEP', 'GRA', 'VEP', 'Verde Peacock', 'Igneous', 'Canonical natural stone (GRA + VEP)'),
    ('GRAVEU', 'GRA', 'VEU', 'Verde Ubatuba', 'Igneous', 'Canonical natural stone (GRA + VEU)'),
    ('GRAVIB', 'GRA', 'VIB', 'Vincent Black', 'Igneous', 'Canonical natural stone (GRA + VIB)'),
    ('GRAVIE', 'GRA', 'VIE', 'Vienna', 'Igneous', 'Canonical natural stone (GRA + VIE)'),
    ('GRAVIL', 'GRA', 'VIL', 'Via Lactea', 'Igneous', 'Canonical natural stone (GRA + VIL)'),
    ('GRAVIV', 'GRA', 'VIV', 'Vivace', 'Igneous', 'Canonical natural stone (GRA + VIV)'),
    ('GRAVIW', 'GRA', 'VIW', 'Viscon White', 'Igneous', 'Canonical natural stone (GRA + VIW)'),
    ('GRAVUL', 'GRA', 'VUL', 'Vulkon', 'Igneous', 'Canonical natural stone (GRA + VUL)'),
    ('GRAVWH', 'GRA', 'VWH', 'Viscond White', 'Igneous', 'Canonical natural stone (GRA + VWH)'),
    ('GRAWDA', 'GRA', 'WDA', 'White Dallas', 'Igneous', 'Canonical natural stone (GRA + WDA)'),
    ('GRAWHB', 'GRA', 'WHB', 'White Bourdeaux', 'Igneous', 'Canonical natural stone (GRA + WHB)'),
    ('GRAWHI', 'GRA', 'WHI', 'White Ice', 'Igneous', 'Canonical natural stone (GRA + WHI)'),
    ('GRAWHJ', 'GRA', 'WHJ', 'White Jaguar', 'Igneous', 'Canonical natural stone (GRA + WHJ)'),
    ('GRAWHO', 'GRA', 'WHO', 'White Orion', 'Igneous', 'Canonical natural stone (GRA + WHO)'),
    ('GRAWHV', 'GRA', 'WHV', 'White Verona', 'Igneous', 'Canonical natural stone (GRA + WHV)'),
    ('GRAWIW', 'GRA', 'WIW', 'Winter Wood', 'Igneous', 'Canonical natural stone (GRA + WIW)'),
    ('GRAWOR', 'GRA', 'WOR', 'White Ornamental', 'Igneous', 'Canonical natural stone (GRA + WOR)'),
    ('GRAWPE', 'GRA', 'WPE', 'White Persa', 'Igneous', 'Canonical natural stone (GRA + WPE)'),
    ('GRAWTI', 'GRA', 'WTI', 'White Tibet', 'Igneous', 'Canonical natural stone (GRA + WTI)'),
    ('MRBARA', 'MRB', 'ARA', 'Arabescato', 'Metamorphic', 'Canonical natural stone (MRB + ARA)'),
    ('MRBAVA', 'MRB', 'AVA', 'Avalanche', 'Metamorphic', 'Canonical natural stone (MRB + AVA)'),
    ('MRBBAM', 'MRB', 'BAM', 'Bambu', 'Metamorphic', 'Canonical natural stone (MRB + BAM)'),
    ('MRBBCA', 'MRB', 'BCA', 'Blanco Carrara', 'Metamorphic', 'Canonical natural stone (MRB + BCA)'),
    ('MRBBES', 'MRB', 'BES', 'Blanco Estelar', 'Metamorphic', 'Canonical natural stone (MRB + BES)'),
    ('MRBBIA', 'MRB', 'BIA', 'Blanco Ibere Avalanche', 'Metamorphic', 'Canonical natural stone (MRB + BIA)'),
    ('MRBBLO', 'MRB', 'BLO', 'Blue Orca', 'Metamorphic', 'Canonical natural stone (MRB + BLO)'),
    ('MRBBLS', 'MRB', 'BLS', 'Black Sea', 'Metamorphic', 'Canonical natural stone (MRB + BLS)'),
    ('MRBBRE', 'MRB', 'BRE', 'Breccia Di Arzo', 'Metamorphic', 'Canonical natural stone (MRB + BRE)'),
    ('MRBBUL', 'MRB', 'BUL', 'Bulgary', 'Metamorphic', 'Canonical natural stone (MRB + BUL)'),
    ('MRBCAE', 'MRB', 'CAE', 'Café Emperador', 'Metamorphic', 'Canonical natural stone (MRB + CAE)'),
    ('MRBCAG', 'MRB', 'CAG', 'Calacatta Gold', 'Metamorphic', 'Canonical natural stone (MRB + CAG)'),
    ('MRBCAV', 'MRB', 'CAV', 'Calacatta Vagli', 'Metamorphic', 'Canonical natural stone (MRB + CAV)'),
    ('MRBCBL', 'MRB', 'CBL', 'Cristalita Blue', 'Metamorphic', 'Canonical natural stone (MRB + CBL)'),
    ('MRBCPC', 'MRB', 'CPC', 'Capuccino', 'Metamorphic', 'Canonical natural stone (MRB + CPC)'),
    ('MRBCRM', 'MRB', 'CRM', 'Crema Marfil', 'Metamorphic', 'Canonical natural stone (MRB + CRM)'),
    ('MRBCRP', 'MRB', 'CRP', 'Crystal Panda', 'Metamorphic', 'Canonical natural stone (MRB + CRP)'),
    ('MRBDOV', 'MRB', 'DOV', 'Dover', 'Metamorphic', 'Canonical natural stone (MRB + DOV)'),
    ('MRBENG', 'MRB', 'ENG', 'Enigma Green', 'Metamorphic', 'Canonical natural stone (MRB + ENG)'),
    ('MRBLEP', 'MRB', 'LEP', 'Lepanto', 'Metamorphic', 'Canonical natural stone (MRB + LEP)'),
    ('MRBLUM', 'MRB', 'LUM', 'Lumen', 'Metamorphic', 'Canonical natural stone (MRB + LUM)'),
    ('MRBMAD', 'MRB', 'MAD', 'Madagascar', 'Metamorphic', 'Canonical natural stone (MRB + MAD)'),
    ('MRBMDA', 'MRB', 'MDA', 'Medusa Dark', 'Metamorphic', 'Canonical natural stone (MRB + MDA)'),
    ('MRBMED', 'MRB', 'MED', 'Medusa', 'Metamorphic', 'Canonical natural stone (MRB + MED)'),
    ('MRBNEM', 'MRB', 'NEM', 'Negro Marquina', 'Metamorphic', 'Canonical natural stone (MRB + NEM)'),
    ('MRBNEQ', 'MRB', 'NEQ', 'Negro Queretaro', 'Metamorphic', 'Canonical natural stone (MRB + NEQ)'),
    ('MRBNES', 'MRB', 'NES', 'Nestos', 'Metamorphic', 'Canonical natural stone (MRB + NES)'),
    ('MRBNOS', 'MRB', 'NOS', 'Notte Stellata', 'Metamorphic', 'Canonical natural stone (MRB + NOS)'),
    ('MRBNUV', 'MRB', 'NUV', 'Nuvole', 'Metamorphic', 'Canonical natural stone (MRB + NUV)'),
    ('MRBPAM', 'MRB', 'PAM', 'Panda Marmol', 'Metamorphic', 'Canonical natural stone (MRB + PAM)'),
    ('MRBPNZ', 'MRB', 'PNZ', 'Paonazzo', 'Metamorphic', 'Canonical natural stone (MRB + PNZ)'),
    ('MRBRAI', 'MRB', 'RAI', 'Rainbow', 'Metamorphic', 'Canonical natural stone (MRB + RAI)'),
    ('MRBRFG', 'MRB', 'RFG', 'Rain Forest Green', 'Metamorphic', 'Canonical natural stone (MRB + RFG)'),
    ('MRBRIB', 'MRB', 'RIB', 'River Blue', 'Metamorphic', 'Canonical natural stone (MRB + RIB)'),
    ('MRBSAT', 'MRB', 'SAT', 'Santo Tomas', 'Metamorphic', 'Canonical natural stone (MRB + SAT)'),
    ('MRBSEB', 'MRB', 'SEB', 'Sequoia Brown', 'Metamorphic', 'Canonical natural stone (MRB + SEB)'),
    ('MRBSPG', 'MRB', 'SPG', 'Spider Green', 'Metamorphic', 'Canonical natural stone (MRB + SPG)'),
    ('MRBTHA', 'MRB', 'THA', 'Thassos', 'Metamorphic', 'Canonical natural stone (MRB + THA)'),
    ('MRBVEI', 'MRB', 'VEI', 'Verde Indio', 'Metamorphic', 'Canonical natural stone (MRB + VEI)'),
    ('MRBVOL', 'MRB', 'VOL', 'Volakas', 'Metamorphic', 'Canonical natural stone (MRB + VOL)'),
    ('MRBWHD', 'MRB', 'WHD', 'White Diamond', 'Metamorphic', 'Canonical natural stone (MRB + WHD)'),
    ('QTEACR', 'QTE', 'ACR', 'Acará Ruby', 'Metamorphic', 'Canonical natural stone (QTE + ACR)'),
    ('QTEADA', 'QTE', 'ADA', 'Adamantium', 'Metamorphic', 'Canonical natural stone (QTE + ADA)'),
    ('QTEADB', 'QTE', 'ADB', 'Admiral Blue', 'Metamorphic', 'Canonical natural stone (QTE + ADB)'),
    ('QTEADM', 'QTE', 'ADM', 'Azul Do Mar', 'Metamorphic', 'Canonical natural stone (QTE + ADM)'),
    ('QTEAGR', 'QTE', 'AGR', 'Alvorada Green', 'Metamorphic', 'Canonical natural stone (QTE + AGR)'),
    ('QTEALB', 'QTE', 'ALB', 'All Black', 'Metamorphic', 'Canonical natural stone (QTE + ALB)'),
    ('QTEALG', 'QTE', 'ALG', 'Alpinus Gold', 'Metamorphic', 'Canonical natural stone (QTE + ALG)'),
    ('QTEALL', 'QTE', 'ALL', 'Allure', 'Metamorphic', 'Canonical natural stone (QTE + ALL)'),
    ('QTEAMR', 'QTE', 'AMR', 'Amarula', 'Metamorphic', 'Canonical natural stone (QTE + AMR)'),
    ('QTEART', 'QTE', 'ART', 'Artemis', 'Metamorphic', 'Canonical natural stone (QTE + ART)'),
    ('QTEASW', 'QTE', 'ASW', 'Asgard White', 'Metamorphic', 'Canonical natural stone (QTE + ASW)'),
    ('QTEAZB', 'QTE', 'AZB', 'Azurra Bay', 'Metamorphic', 'Canonical natural stone (QTE + AZB)'),
    ('QTEBCI', 'QTE', 'BCI', 'Blue Capri', 'Metamorphic', 'Canonical natural stone (QTE + BCI)'),
    ('QTEBDE', 'QTE', 'BDE', 'Blue Deep', 'Metamorphic', 'Canonical natural stone (QTE + BDE)'),
    ('QTEBEL', 'QTE', 'BEL', 'Bellagio', 'Metamorphic', 'Canonical natural stone (QTE + BEL)'),
    ('QTEBFY', 'QTE', 'BFY', 'Brown Fantasy', 'Metamorphic', 'Canonical natural stone (QTE + BFY)'),
    ('QTEBIL', 'QTE', 'BIL', 'Blue Illusion', 'Metamorphic', 'Canonical natural stone (QTE + BIL)'),
    ('QTEBIS', 'QTE', 'BIS', 'Bianco Superiore', 'Metamorphic', 'Canonical natural stone (QTE + BIS)'),
    ('QTEBLD', 'QTE', 'BLD', 'Black Diamond', 'Metamorphic', 'Canonical natural stone (QTE + BLD)'),
    ('QTEBLN', 'QTE', 'BLN', 'Blue Moon', 'Metamorphic', 'Canonical natural stone (QTE + BLN)'),
    ('QTEBLR', 'QTE', 'BLR', 'Blue Roma', 'Metamorphic', 'Canonical natural stone (QTE + BLR)'),
    ('QTEBMS', 'QTE', 'BMS', 'Blue Macaubas', 'Metamorphic', 'Canonical natural stone (QTE + BMS)'),
    ('QTEBPH', 'QTE', 'BPH', 'Black Phatus', 'Metamorphic', 'Canonical natural stone (QTE + BPH)'),
    ('QTEBRA', 'QTE', 'BRA', 'Bramante', 'Metamorphic', 'Canonical natural stone (QTE + BRA)'),
    ('QTEBRF', 'QTE', 'BRF', 'Brazilian Fossil', 'Metamorphic', 'Canonical natural stone (QTE + BRF)'),
    ('QTEBUC', 'QTE', 'BUC', 'Bugatti Cristallo', 'Metamorphic', 'Canonical natural stone (QTE + BUC)'),
    ('QTECAC', 'QTE', 'CAC', 'Calacata Caravaggio', 'Metamorphic', 'Canonical natural stone (QTE + CAC)'),
    ('QTECAM', 'QTE', 'CAM', 'Calacatta Matarazzo', 'Metamorphic', 'Canonical natural stone (QTE + CAM)'),
    ('QTECAS', 'QTE', 'CAS', 'Caribean Sky', 'Metamorphic', 'Canonical natural stone (QTE + CAS)'),
    ('QTECDM', 'QTE', 'CDM', 'Cristallo De Mare', 'Metamorphic', 'Canonical natural stone (QTE + CDM)'),
    ('QTECHA', 'QTE', 'CHA', 'Chantilly', 'Metamorphic', 'Canonical natural stone (QTE + CHA)'),
    ('QTECLU', 'QTE', 'CLU', 'Calacatta Lux', 'Metamorphic', 'Canonical natural stone (QTE + CLU)'),
    ('QTECMA', 'QTE', 'CMA', 'Cristalizzato Maestro', 'Metamorphic', 'Canonical natural stone (QTE + CMA)'),
    ('QTECOE', 'QTE', 'COE', 'Costa Esmeralda', 'Metamorphic', 'Canonical natural stone (QTE + COE)'),
    ('QTECOS', 'QTE', 'COS', 'Cosmopolitan', 'Metamorphic', 'Canonical natural stone (QTE + COS)'),
    ('QTECOW', 'QTE', 'COW', 'Coastal White', 'Metamorphic', 'Canonical natural stone (QTE + COW)'),
    ('QTECRF', 'QTE', 'CRF', 'Crystallo Fire', 'Metamorphic', 'Canonical natural stone (QTE + CRF)'),
    ('QTECRG', 'QTE', 'CRG', 'Crystal Grey', 'Metamorphic', 'Canonical natural stone (QTE + CRG)'),
    ('QTECRI', 'QTE', 'CRI', 'Cristally Illuminatus', 'Metamorphic', 'Canonical natural stone (QTE + CRI)'),
    ('QTECRL', 'QTE', 'CRL', 'Cristallo', 'Metamorphic', 'Canonical natural stone (QTE + CRL)'),
    ('QTECRW', 'QTE', 'CRW', 'Crystal White', 'Metamorphic', 'Canonical natural stone (QTE + CRW)'),
    ('QTECRY', 'QTE', 'CRY', 'Crystal', 'Metamorphic', 'Canonical natural stone (QTE + CRY)'),
    ('QTECSB', 'QTE', 'CSB', 'Casablanca', 'Metamorphic', 'Canonical natural stone (QTE + CSB)'),
    ('QTECWG', 'QTE', 'CWG', 'Crystal White Gemstone', 'Metamorphic', 'Canonical natural stone (QTE + CWG)'),
    ('QTEDAV', 'QTE', 'DAV', 'Da Vinci', 'Metamorphic', 'Canonical natural stone (QTE + DAV)'),
    ('QTEDEM', 'QTE', 'DEM', 'Del Mare', 'Metamorphic', 'Canonical natural stone (QTE + DEM)'),
    ('QTEDEP', 'QTE', 'DEP', 'Deep Purple', 'Metamorphic', 'Canonical natural stone (QTE + DEP)'),
    ('QTEDOG', 'QTE', 'DOG', 'Dominic Green', 'Metamorphic', 'Canonical natural stone (QTE + DOG)'),
    ('QTEDUM', 'QTE', 'DUM', 'Dumont', 'Metamorphic', 'Canonical natural stone (QTE + DUM)'),
    ('QTEDWQ', 'QTE', 'DWQ', 'Diamond White Q', 'Metamorphic', 'Canonical natural stone (QTE + DWQ)'),
    ('QTEEBL', 'QTE', 'EBL', 'Explosion Blue', 'Metamorphic', 'Canonical natural stone (QTE + EBL)'),
    ('QTEELG', 'QTE', 'ELG', 'Elegant Grey', 'Metamorphic', 'Canonical natural stone (QTE + ELG)'),
    ('QTEELY', 'QTE', 'ELY', 'Elysium', 'Metamorphic', 'Canonical natural stone (QTE + ELY)'),
    ('QTEEMG', 'QTE', 'EMG', 'Emerald Green', 'Metamorphic', 'Canonical natural stone (QTE + EMG)'),
    ('QTEENI', 'QTE', 'ENI', 'Enigma', 'Metamorphic', 'Canonical natural stone (QTE + ENI)'),
    ('QTEEUB', 'QTE', 'EUB', 'Euphoria Boreale', 'Metamorphic', 'Canonical natural stone (QTE + EUB)'),
    ('QTEFAB', 'QTE', 'FAB', 'Fantasy Brown', 'Metamorphic', 'Canonical natural stone (QTE + FAB)'),
    ('QTEFAL', 'QTE', 'FAL', 'Fantasy Lux', 'Metamorphic', 'Canonical natural stone (QTE + FAL)'),
    ('QTEFCP', 'QTE', 'FCP', 'Fusion Crystal Premium', 'Metamorphic', 'Canonical natural stone (QTE + FCP)'),
    ('QTEFRA', 'QTE', 'FRA', 'Frapuccino', 'Metamorphic', 'Canonical natural stone (QTE + FRA)'),
    ('QTEFUS', 'QTE', 'FUS', 'Fusion', 'Metamorphic', 'Canonical natural stone (QTE + FUS)'),
    ('QTEGAL', 'QTE', 'GAL', 'Galapagos', 'Metamorphic', 'Canonical natural stone (QTE + GAL)'),
    ('QTEGOS', 'QTE', 'GOS', 'Golden Storm', 'Metamorphic', 'Canonical natural stone (QTE + GOS)'),
    ('QTEGRC', 'QTE', 'GRC', 'Grand Canyon', 'Metamorphic', 'Canonical natural stone (QTE + GRC)'),
    ('QTEGWH', 'QTE', 'GWH', 'Gaya White', 'Metamorphic', 'Canonical natural stone (QTE + GWH)'),
    ('QTEIJB', 'QTE', 'IJB', 'Ijen Blue', 'Metamorphic', 'Canonical natural stone (QTE + IJB)'),
    ('QTEILL', 'QTE', 'ILL', 'Illusion', 'Metamorphic', 'Canonical natural stone (QTE + ILL)'),
    ('QTEINW', 'QTE', 'INW', 'Infinity White', 'Metamorphic', 'Canonical natural stone (QTE + INW)'),
    ('QTEIWH', 'QTE', 'IWH', 'Invictus White', 'Metamorphic', 'Canonical natural stone (QTE + IWH)'),
    ('QTEJAC', 'QTE', 'JAC', 'Jacaranda', 'Metamorphic', 'Canonical natural stone (QTE + JAC)'),
    ('QTEKAB', 'QTE', 'KAB', 'Kalahari Blue', 'Metamorphic', 'Canonical natural stone (QTE + KAB)'),
    ('QTEKAL', 'QTE', 'KAL', 'Kalahari', 'Metamorphic', 'Canonical natural stone (QTE + KAL)'),
    ('QTEKIL', 'QTE', 'KIL', 'Kilimanjaro', 'Metamorphic', 'Canonical natural stone (QTE + KIL)'),
    ('QTEKRI', 'QTE', 'KRI', 'Kripton', 'Metamorphic', 'Canonical natural stone (QTE + KRI)'),
    ('QTEKRY', 'QTE', 'KRY', 'Krystallus', 'Metamorphic', 'Canonical natural stone (QTE + KRY)'),
    ('QTELAP', 'QTE', 'LAP', 'Laponia', 'Metamorphic', 'Canonical natural stone (QTE + LAP)'),
    ('QTELON', 'QTE', 'LON', 'London', 'Metamorphic', 'Canonical natural stone (QTE + LON)'),
    ('QTELOS', 'QTE', 'LOS', 'London Sky', 'Metamorphic', 'Canonical natural stone (QTE + LOS)'),
    ('QTEMAB', 'QTE', 'MAB', 'Magma Blue', 'Metamorphic', 'Canonical natural stone (QTE + MAB)'),
    ('QTEMAE', 'QTE', 'MAE', 'Maestro', 'Metamorphic', 'Canonical natural stone (QTE + MAE)'),
    ('QTEMAF', 'QTE', 'MAF', 'Macaubas Fantasy', 'Metamorphic', 'Canonical natural stone (QTE + MAF)'),
    ('QTEMAJ', 'QTE', 'MAJ', 'Madre Jade', 'Metamorphic', 'Canonical natural stone (QTE + MAJ)'),
    ('QTEMAL', 'QTE', 'MAL', 'Maldive', 'Metamorphic', 'Canonical natural stone (QTE + MAL)'),
    ('QTEMAN', 'QTE', 'MAN', 'Mandrake', 'Metamorphic', 'Canonical natural stone (QTE + MAN)'),
    ('QTEMAP', 'QTE', 'MAP', 'Madre Perola', 'Metamorphic', 'Canonical natural stone (QTE + MAP)'),
    ('QTEMBE', 'QTE', 'MBE', 'Marine Blue', 'Metamorphic', 'Canonical natural stone (QTE + MBE)'),
    ('QTEMBI', 'QTE', 'MBI', 'Mare Bianco', 'Metamorphic', 'Canonical natural stone (QTE + MBI)'),
    ('QTEMBO', 'QTE', 'MBO', 'Maldive Bourbon', 'Metamorphic', 'Canonical natural stone (QTE + MBO)'),
    ('QTEMBP', 'QTE', 'MBP', 'Mont Blanc Premium', 'Metamorphic', 'Canonical natural stone (QTE + MBP)'),
    ('QTEMDE', 'QTE', 'MDE', 'Madero', 'Metamorphic', 'Canonical natural stone (QTE + MDE)'),
    ('QTEMDR', 'QTE', 'MDR', 'Madeirus', 'Metamorphic', 'Canonical natural stone (QTE + MDR)'),
    ('QTEMER', 'QTE', 'MER', 'Meridian', 'Metamorphic', 'Canonical natural stone (QTE + MER)'),
    ('QTEMEX', 'QTE', 'MEX', 'Marrom Exuberante', 'Metamorphic', 'Canonical natural stone (QTE + MEX)'),
    ('QTEMGN', 'QTE', 'MGN', 'Magnus', 'Metamorphic', 'Canonical natural stone (QTE + MGN)'),
    ('QTEMGR', 'QTE', 'MGR', 'Magnus Grey', 'Metamorphic', 'Canonical natural stone (QTE + MGR)'),
    ('QTEMID', 'QTE', 'MID', 'Midnight', 'Metamorphic', 'Canonical natural stone (QTE + MID)'),
    ('QTEMIK', 'QTE', 'MIK', 'Mikonos', 'Metamorphic', 'Canonical natural stone (QTE + MIK)'),
    ('QTEMNL', 'QTE', 'MNL', 'Montebello', 'Metamorphic', 'Canonical natural stone (QTE + MNL)'),
    ('QTEMNT', 'QTE', 'MNT', 'Montblanc', 'Metamorphic', 'Canonical natural stone (QTE + MNT)'),
    ('QTEMOB', 'QTE', 'MOB', 'Mont Blue', 'Metamorphic', 'Canonical natural stone (QTE + MOB)'),
    ('QTEMOH', 'QTE', 'MOH', 'Mohave', 'Metamorphic', 'Canonical natural stone (QTE + MOH)'),
    ('QTEMON', 'QTE', 'MON', 'Monalisa', 'Metamorphic', 'Canonical natural stone (QTE + MON)'),
    ('QTENAC', 'QTE', 'NAC', 'Nacarado', 'Metamorphic', 'Canonical natural stone (QTE + NAC)'),
    ('QTENAI', 'QTE', 'NAI', 'Naica', 'Metamorphic', 'Canonical natural stone (QTE + NAI)'),
    ('QTENEG', 'QTE', 'NEG', 'Negresco', 'Metamorphic', 'Canonical natural stone (QTE + NEG)'),
    ('QTENOW', 'QTE', 'NOW', 'Norohna Waves', 'Metamorphic', 'Canonical natural stone (QTE + NOW)'),
    ('QTENUA', 'QTE', 'NUA', 'Nuage', 'Metamorphic', 'Canonical natural stone (QTE + NUA)'),
    ('QTEOCB', 'QTE', 'OCB', 'Ocean Blue', 'Metamorphic', 'Canonical natural stone (QTE + OCB)'),
    ('QTEOCF', 'QTE', 'OCF', 'Ocean Fantasy', 'Metamorphic', 'Canonical natural stone (QTE + OCF)'),
    ('QTEOVV', 'QTE', 'OVV', 'Onix Verde Vein Cut', 'Metamorphic', 'Canonical natural stone (QTE + OVV)'),
    ('QTEPAC', 'QTE', 'PAC', 'Panda Cuarcita', 'Metamorphic', 'Canonical natural stone (QTE + PAC)'),
    ('QTEPAG', 'QTE', 'PAG', 'Patagonia Green', 'Metamorphic', 'Canonical natural stone (QTE + PAG)'),
    ('QTEPAT', 'QTE', 'PAT', 'Patagonia', 'Metamorphic', 'Canonical natural stone (QTE + PAT)'),
    ('QTEPDA', 'QTE', 'PDA', 'Platinum Dark', 'Metamorphic', 'Canonical natural stone (QTE + PDA)'),
    ('QTEPEV', 'QTE', 'PEV', 'Perla Venata', 'Metamorphic', 'Canonical natural stone (QTE + PEV)'),
    ('QTEPGR', 'QTE', 'PGR', 'Polaris Green', 'Metamorphic', 'Canonical natural stone (QTE + PGR)'),
    ('QTEPLB', 'QTE', 'PLB', 'Platinum Black', 'Metamorphic', 'Canonical natural stone (QTE + PLB)'),
    ('QTEPLD', 'QTE', 'PLD', 'Platino Dark', 'Metamorphic', 'Canonical natural stone (QTE + PLD)'),
    ('QTEPOG', 'QTE', 'POG', 'Polaris Gold', 'Metamorphic', 'Canonical natural stone (QTE + POG)'),
    ('QTEPOL', 'QTE', 'POL', 'Polaris', 'Metamorphic', 'Canonical natural stone (QTE + POL)'),
    ('QTEPOP', 'QTE', 'POP', 'Polaris Pearl', 'Metamorphic', 'Canonical natural stone (QTE + POP)'),
    ('QTEPOV', 'QTE', 'POV', 'Porto Venere', 'Metamorphic', 'Canonical natural stone (QTE + POV)'),
    ('QTEPOW', 'QTE', 'POW', 'Polaris White', 'Metamorphic', 'Canonical natural stone (QTE + POW)'),
    ('QTEPRL', 'QTE', 'PRL', 'Prism Lake', 'Metamorphic', 'Canonical natural stone (QTE + PRL)'),
    ('QTEROI', 'QTE', 'ROI', 'Roma Imperial', 'Metamorphic', 'Canonical natural stone (QTE + ROI)'),
    ('QTESAN', 'QTE', 'SAN', 'Sandalus', 'Metamorphic', 'Canonical natural stone (QTE + SAN)'),
    ('QTESCR', 'QTE', 'SCR', 'Scarlet Crystal', 'Metamorphic', 'Canonical natural stone (QTE + SCR)'),
    ('QTESEP', 'QTE', 'SEP', 'Sea Pearl', 'Metamorphic', 'Canonical natural stone (QTE + SEP)'),
    ('QTESGO', 'QTE', 'SGO', 'Santorini Gold', 'Metamorphic', 'Canonical natural stone (QTE + SGO)'),
    ('QTESGR', 'QTE', 'SGR', 'Santorini Grey', 'Metamorphic', 'Canonical natural stone (QTE + SGR)'),
    ('QTESHG', 'QTE', 'SHG', 'Sheeran Grey', 'Metamorphic', 'Canonical natural stone (QTE + SHG)'),
    ('QTESKP', 'QTE', 'SKP', 'Sky Pearl', 'Metamorphic', 'Canonical natural stone (QTE + SKP)'),
    ('QTESNT', 'QTE', 'SNT', 'Santorini', 'Metamorphic', 'Canonical natural stone (QTE + SNT)'),
    ('QTESPC', 'QTE', 'SPC', 'Spider Cristallo', 'Metamorphic', 'Canonical natural stone (QTE + SPC)'),
    ('QTESTA', 'QTE', 'STA', 'Statuario', 'Metamorphic', 'Canonical natural stone (QTE + STA)'),
    ('QTESTW', 'QTE', 'STW', 'Stone Wood', 'Metamorphic', 'Canonical natural stone (QTE + STW)'),
    ('QTETAJ', 'QTE', 'TAJ', 'Taj Mahal', 'Metamorphic', 'Canonical natural stone (QTE + TAJ)'),
    ('QTETAP', 'QTE', 'TAP', 'Taj Mahal Perla', 'Metamorphic', 'Canonical natural stone (QTE + TAP)'),
    ('QTETEG', 'QTE', 'TEG', 'Tempest Green', 'Metamorphic', 'Canonical natural stone (QTE + TEG)'),
    ('QTETHU', 'QTE', 'THU', 'Thunderbird', 'Metamorphic', 'Canonical natural stone (QTE + THU)'),
    ('QTETMP', 'QTE', 'TMP', 'Temp Stone', 'Metamorphic', 'Canonical natural stone (QTE + TMP)'),
    ('QTETMS', 'QTE', 'TMS', 'Taj Mahal Super Premium', 'Metamorphic', 'Canonical natural stone (QTE + TMS)'),
    ('QTEVAB', 'QTE', 'VAB', 'Vanta Black', 'Metamorphic', 'Canonical natural stone (QTE + VAB)'),
    ('QTEVEF', 'QTE', 'VEF', 'Velvet Fantasy', 'Metamorphic', 'Canonical natural stone (QTE + VEF)'),
    ('QTEVEO', 'QTE', 'VEO', 'Verde Okavango', 'Metamorphic', 'Canonical natural stone (QTE + VEO)'),
    ('QTEVEV', 'QTE', 'VEV', 'Veyron Velvet', 'Metamorphic', 'Canonical natural stone (QTE + VEV)'),
    ('QTEVGO', 'QTE', 'VGO', 'Van Gogh', 'Metamorphic', 'Canonical natural stone (QTE + VGO)'),
    ('QTEVIF', 'QTE', 'VIF', 'Victoria Falls', 'Metamorphic', 'Canonical natural stone (QTE + VIF)'),
    ('QTEVNC', 'QTE', 'VNC', 'Vancouver', 'Metamorphic', 'Canonical natural stone (QTE + VNC)'),
    ('QTEWHM', 'QTE', 'WHM', 'White Macaubas', 'Metamorphic', 'Canonical natural stone (QTE + WHM)'),
    ('QTEWHP', 'QTE', 'WHP', 'White Pearl', 'Metamorphic', 'Canonical natural stone (QTE + WHP)'),
    ('QTEWHT', 'QTE', 'WHT', 'White Tempest', 'Metamorphic', 'Canonical natural stone (QTE + WHT)'),
    ('QTEYOS', 'QTE', 'YOS', 'Yosemite', 'Metamorphic', 'Canonical natural stone (QTE + YOS)'),
    ('QTZARG', 'QTZ', 'ARG', 'Arabescato Grey', 'Engineered', 'Canonical natural stone (QTZ + ARG)'),
    ('QTZATL', 'QTZ', 'ATL', 'Atlantis', 'Engineered', 'Canonical natural stone (QTZ + ATL)'),
    ('QTZAVL', 'QTZ', 'AVL', 'Avorio Linea', 'Engineered', 'Canonical natural stone (QTZ + AVL)'),
    ('QTZBIE', 'QTZ', 'BIE', 'Bisque Eclair', 'Engineered', 'Canonical natural stone (QTZ + BIE)'),
    ('QTZBPE', 'QTZ', 'BPE', 'Bianco Pearl', 'Engineered', 'Canonical natural stone (QTZ + BPE)'),
    ('QTZBRU', 'QTZ', 'BRU', 'Brule', 'Engineered', 'Canonical natural stone (QTZ + BRU)'),
    ('QTZBSP', 'QTZ', 'BSP', 'Black Sparkle', 'Engineered', 'Canonical natural stone (QTZ + BSP)'),
    ('QTZCAG', 'QTZ', 'CAG', 'Calacatta Gold', 'Engineered', 'Canonical natural stone (QTZ + CAG)'),
    ('QTZCAO', 'QTZ', 'CAO', 'Calacatta Orion', 'Engineered', 'Canonical natural stone (QTZ + CAO)'),
    ('QTZCAR', 'QTZ', 'CAR', 'Carrara Royale', 'Engineered', 'Canonical natural stone (QTZ + CAR)'),
    ('QTZCAZ', 'QTZ', 'CAZ', 'Calacatta Zen', 'Engineered', 'Canonical natural stone (QTZ + CAZ)'),
    ('QTZCBG', 'QTZ', 'CBG', 'Calacatta Bellino Gris', 'Engineered', 'Canonical natural stone (QTZ + CBG)'),
    ('QTZCCA', 'QTZ', 'CCA', 'Calacatta Venetian Grey & Gold', 'Engineered', 'Canonical natural stone (QTZ + CCA)'),
    ('QTZCCG', 'QTZ', 'CCG', 'Calacatta Convoy Grey', 'Engineered', 'Canonical natural stone (QTZ + CCG)'),
    ('QTZCEG', 'QTZ', 'CEG', 'Cemento Grey', 'Engineered', 'Canonical natural stone (QTZ + CEG)'),
    ('QTZCGN', 'QTZ', 'CGN', 'Calacatta Green', 'Engineered', 'Canonical natural stone (QTZ + CGN)'),
    ('QTZCGY', 'QTZ', 'CGY', 'Coral Gray', 'Engineered', 'Canonical natural stone (QTZ + CGY)'),
    ('QTZCLA', 'QTZ', 'CLA', 'Calacatta Milano Gold', 'Engineered', 'Canonical natural stone (QTZ + CLA)'),
    ('QTZCLC', 'QTZ', 'CLC', 'Calacatta Liri Grey', 'Engineered', 'Canonical natural stone (QTZ + CLC)'),
    ('QTZCLD', 'QTZ', 'CLD', 'Calacatta Liri Duo', 'Engineered', 'Canonical natural stone (QTZ + CLD)'),
    ('QTZCLG', 'QTZ', 'CLG', 'Calacatta Liri Gold', 'Engineered', 'Canonical natural stone (QTZ + CLG)'),
    ('QTZCLR', 'QTZ', 'CLR', 'Clarino', 'Engineered', 'Canonical natural stone (QTZ + CLR)'),
    ('QTZCLY', 'QTZ', 'CLY', 'Calacatta Venetian Grey', 'Engineered', 'Canonical natural stone (QTZ + CLY)'),
    ('QTZCMG', 'QTZ', 'CMG', 'Calacatta Matisse Gold', 'Engineered', 'Canonical natural stone (QTZ + CMG)'),
    ('QTZCMR', 'QTZ', 'CMR', 'Calacatta Matisse Royale', 'Engineered', 'Canonical natural stone (QTZ + CMR)'),
    ('QTZCNG', 'QTZ', 'CNG', 'Calacatta Nero Gold', 'Engineered', 'Canonical natural stone (QTZ + CNG)'),
    ('QTZCNM', 'QTZ', 'CNM', 'Calacatta New Milano Gold', 'Engineered', 'Canonical natural stone (QTZ + CNM)'),
    ('QTZCOG', 'QTZ', 'COG', 'Concreto Grey', 'Engineered', 'Canonical natural stone (QTZ + COG)'),
    ('QTZCOR', 'QTZ', 'COR', 'Carrara Oro', 'Engineered', 'Canonical natural stone (QTZ + COR)'),
    ('QTZCPG', 'QTZ', 'CPG', 'Calacatta Perla Gold', 'Engineered', 'Canonical natural stone (QTZ + CPG)'),
    ('QTZCPH', 'QTZ', 'CPH', 'Calacatta Phoenix', 'Engineered', 'Canonical natural stone (QTZ + CPH)'),
    ('QTZCRN', 'QTZ', 'CRN', 'Calacatta Regal Black Night', 'Engineered', 'Canonical natural stone (QTZ + CRN)'),
    ('QTZCRS', 'QTZ', 'CRS', 'Carrara Royale (Super Jumbo)', 'Engineered', 'Canonical natural stone (QTZ + CRS)'),
    ('QTZCRV', 'QTZ', 'CRV', 'Calacatta Royal Venetian Gold', 'Engineered', 'Canonical natural stone (QTZ + CRV)'),
    ('QTZCSH', 'QTZ', 'CSH', 'Carrara Shadow', 'Engineered', 'Canonical natural stone (QTZ + CSH)'),
    ('QTZCTD', 'QTZ', 'CTD', 'Calacatta Tahoma Duo', 'Engineered', 'Canonical natural stone (QTZ + CTD)'),
    ('QTZCVA', 'QTZ', 'CVA', 'Cascade Valley', 'Engineered', 'Canonical natural stone (QTZ + CVA)'),
    ('QTZCVG', 'QTZ', 'CVG', 'Calacatta Venetian Gold', 'Engineered', 'Canonical natural stone (QTZ + CVG)'),
    ('QTZDVI', 'QTZ', 'DVI', 'Dolce Vita', 'Engineered', 'Canonical natural stone (QTZ + DVI)'),
    ('QTZDWH', 'QTZ', 'DWH', 'Dazzle White', 'Engineered', 'Canonical natural stone (QTZ + DWH)'),
    ('QTZFWH', 'QTZ', 'FWH', 'Feather White', 'Engineered', 'Canonical natural stone (QTZ + FWH)'),
    ('QTZGCO', 'QTZ', 'GCO', 'Gold Coast', 'Engineered', 'Canonical natural stone (QTZ + GCO)'),
    ('QTZGGR', 'QTZ', 'GGR', 'Giotto Grey', 'Engineered', 'Canonical natural stone (QTZ + GGR)'),
    ('QTZGIG', 'QTZ', 'GIG', 'Giotto Gold', 'Engineered', 'Canonical natural stone (QTZ + GIG)'),
    ('QTZICW', 'QTZ', 'ICW', 'Iceberg White', 'Engineered', 'Canonical natural stone (QTZ + ICW)'),
    ('QTZIVC', 'QTZ', 'IVC', 'Ivory Coast', 'Engineered', 'Canonical natural stone (QTZ + IVC)'),
    ('QTZMAW', 'QTZ', 'MAW', 'Mapple White', 'Engineered', 'Canonical natural stone (QTZ + MAW)'),
    ('QTZNEL', 'QTZ', 'NEL', 'Nero Linea', 'Engineered', 'Canonical natural stone (QTZ + NEL)'),
    ('QTZNMR', 'QTZ', 'NMR', 'Nero Marquina Royale', 'Engineered', 'Canonical natural stone (QTZ + NMR)'),
    ('QTZNTM', 'QTZ', 'NTM', 'New! Taj Mahal', 'Engineered', 'Canonical natural stone (QTZ + NTM)'),
    ('QTZOCB', 'QTZ', 'OCB', 'Ocean Blue', 'Engineered', 'Canonical natural stone (QTZ + OCB)'),
    ('QTZPCL', 'QTZ', 'PCL', 'Panda Classico', 'Engineered', 'Canonical natural stone (QTZ + PCL)'),
    ('QTZPGY', 'QTZ', 'PGY', 'Picasso Grey', 'Engineered', 'Canonical natural stone (QTZ + PGY)'),
    ('QTZPIG', 'QTZ', 'PIG', 'Picasso Gold', 'Engineered', 'Canonical natural stone (QTZ + PIG)'),
    ('QTZPUW', 'QTZ', 'PUW', 'Pure White', 'Engineered', 'Canonical natural stone (QTZ + PUW)'),
    ('QTZRDT', 'QTZ', 'RDT', 'Rio De Taj', 'Engineered', 'Canonical natural stone (QTZ + RDT)'),
    ('QTZREG', 'QTZ', 'REG', 'Regal Gold', 'Engineered', 'Canonical natural stone (QTZ + REG)'),
    ('QTZSES', 'QTZ', 'SES', 'Seattle Sky', 'Engineered', 'Canonical natural stone (QTZ + SES)'),
    ('QTZSWH', 'QTZ', 'SWH', 'Supreme White', 'Engineered', 'Canonical natural stone (QTZ + SWH)'),
    ('QTZTAG', 'QTZ', 'TAG', 'Tahoma Gold', 'Engineered', 'Canonical natural stone (QTZ + TAG)'),
    ('QTZTGR', 'QTZ', 'TGR', 'Tahoma Grey', 'Engineered', 'Canonical natural stone (QTZ + TGR)'),
    ('QTZWTM', 'QTZ', 'WTM', 'Wow! Taj Mahal', 'Engineered', 'Canonical natural stone (QTZ + WTM)'),
    ('SCHBLT', 'SCH', 'BLT', 'Black Taurus', 'Metamorphic', 'Canonical natural stone (SCH + BLT)'),
    ('SOABSO', 'SOA', 'BSO', 'Black Soapstone', 'Metamorphic', 'Canonical natural stone (SOA + BSO)'),
    ('SOAMBK', 'SOA', 'MBK', 'Marine Black', 'Metamorphic', 'Canonical natural stone (SOA + MBK)'),
    ('TRVSER', 'TRV', 'SER', 'Serpentino', 'Sedimentary', 'Canonical natural stone (TRV + SER)'),
    ('TRVTFP', 'TRV', 'TFP', 'Travertino Fiorito Puebla', 'Sedimentary', 'Canonical natural stone (TRV + TFP)'),
    ('TRVTPR', 'TRV', 'TPR', 'Travertino Puebla Romano', 'Sedimentary', 'Canonical natural stone (TRV + TPR)'),
    ('TRVTRV', 'TRV', 'TRV', 'Travertino Veracruz', 'Sedimentary', 'Canonical natural stone (TRV + TRV)')
)
INSERT INTO tcf.stones (organization_id, stone_id, stone_class_id, stone_species_id, name, category, description)
SELECT o.id, s.stone_id, s.stone_class_id, s.stone_species_id, s.name, s.category, s.description
FROM tenants.organizations o
CROSS JOIN canonical_stones s
JOIN tcf.stone_species sp
  ON sp.organization_id = o.id
  AND sp.stone_species_id = s.stone_species_id
ON CONFLICT (organization_id, stone_id) DO UPDATE
SET
  name = EXCLUDED.name,
  category = EXCLUDED.category,
  description = EXCLUDED.description;


-- 11. Backfill canonical 33 TCF stone finishes per organization (idempotent)
-- across all organizations, preserving existing POL, HON, and LTH IDs and foreign keys.

WITH canonical_stone_finishes(stone_finish_id, name, description) AS (
  VALUES
    -- Smooth finishes
    ('POL', 'Polished', 'Smooth — a high-gloss mirror surface made by progressively finer abrasives. It shows the stone''s color and pattern most fully.'),
    ('HON', 'Honed (Matte)', 'Smooth — smooth and flat with no gloss. Its depth varies, with a "high hone" having a slight sheen.'),
    ('SAT', 'Satin (Satinado, Silk)', 'Smooth — a low sheen between honed and polished.'),
    ('LAP', 'Lappato (Semi-Polished)', 'Smooth — a mix of polished high points and matte low points. Mostly used on porcelain, and sometimes on stone.'),
    ('GLS', 'Glossy or High-Gloss', 'Smooth — used mainly for engineered quartz and sintered stone.'),
    -- Textured, soft-touch finishes
    ('LTH', 'Leathered (Leather, Antique Leather)', 'Textured, soft-touch — brushed with diamond brushes to a soft, slightly undulating texture. Popular on granite and quartzite.'),
    ('BRS', 'Brushed', 'Textured, soft-touch — a worn, gently textured surface made with abrasive brushes.'),
    ('SUE', 'Suede, Velvet or Caressed', 'Textured, soft-touch — very soft, matte, touchable finishes; often brand names for brushed or leathered variants.'),
    ('ANT', 'Antiqued (Aged)', 'Textured, soft-touch — looks worn, made with acid washing, brushing or both.'),
    ('ACD', 'Acid-Washed (Acid-Etched)', 'Textured, soft-touch — a matte, slightly pitted surface made by an acid treatment. Used on marble and limestone.'),
    ('RIV', 'River-Washed (Riverwashed, River-Polished)', 'Textured, soft-touch — smooth but wavy, like stone worn by water.'),
    ('SLK', 'Silk Finish', 'Textured, soft-touch — a smooth, low-sheen texture, usually on engineered quartz.'),
    ('RMT', 'Concrete or Rough Matte', 'Textured, soft-touch — textured quartz finishes made to look like concrete.'),
    -- Rough and heat- or impact-made finishes
    ('FLM', 'Flamed (Thermal, Flameado, Fiammato)', 'Rough / exterior — a torch-blasted surface that fractures the crystals; rough and slip-resistant, mainly on granite.'),
    ('BSH', 'Bush-Hammered (Martelinado, Bocciardato)', 'Rough / exterior — a pitted texture made with a toothed hammer.'),
    ('SBL', 'Sandblasted', 'Rough / exterior — a uniform matte, grainy texture.'),
    ('SHB', 'Shot-Blasted', 'Rough / exterior — similar to sandblasted, but made with steel shot.'),
    ('WJT', 'Waterjet (Hydro-Finished)', 'Rough / exterior — a rough texture made with high-pressure water.'),
    ('CHS', 'Chiseled, Pointed or Picked', 'Rough / exterior — grooves or pockmarks made by hand or by machine.'),
    ('GRV', 'Grooved or Striated (Rigato)', 'Rough / exterior — parallel lines cut into the surface for traction.'),
    ('TLD', 'Tooled (Rusticated, Rock-Pitched)', 'Rough / exterior — traditional masonry dressings with patterned or rough-hewn faces.'),
    -- Natural and as-cut finishes
    ('NAT', 'Natural', 'Natural / as-cut — the stone''s own surface with no added treatment.'),
    ('SWN', 'Sawn (Sawn-Cut, Diamond-Sawn, Gang-Sawn)', 'Natural / as-cut — straight off the saw, with saw marks often visible.'),
    ('SPL', 'Split-Face (Natural Cleft)', 'Natural / as-cut — the raw face left when the stone is split. Common on slate and wall cladding.'),
    ('TMB', 'Tumbled', 'Natural / as-cut — rounded edges and a softened, rustic surface made by tumbling small pieces in a drum.'),
    ('RCK', 'Rockface (Pitched Face)', 'Natural / as-cut — a rough, irregular face shaped by hand.'),
    -- Treatments often listed alongside finishes
    ('FIL', 'Filled or Unfilled', 'Treatment — for travertine, whether the natural holes are filled with resin or cement.'),
    ('RSN', 'Resined (Resinado)', 'Treatment — resin applied to the slab to strengthen it and fill tiny pores.'),
    ('MSH', 'Mesh-Backed or Reinforced', 'Treatment — fiberglass mesh on the back for strength. Common on marble and onyx.'),
    ('VCT', 'Vein-Cut or Cross-Cut', 'Treatment / cut — how the block is cut (linear veins vs. cloudy pattern), often shown in the finish field.'),
    -- Combination finishes
    ('DUL', 'Dual Finish', 'Combination — two finishes on one slab (e.g. polished with leathered, polished with honed, or flamed with brushed).'),
    ('FLB', 'Flamed and Brushed', 'Combination — the roughness of flaming softened for interior use.'),
    ('LHN', 'Leathered and Honed', 'Combination — the texture of leather with a flatter feel.')
)
INSERT INTO tcf.stone_finishes (organization_id, stone_finish_id, name, description)
SELECT o.id, f.stone_finish_id, f.name, f.description
FROM tenants.organizations o
CROSS JOIN canonical_stone_finishes f
ON CONFLICT (organization_id, stone_finish_id) DO UPDATE
SET
  name = EXCLUDED.name,
  description = EXCLUDED.description;


-- 12. Make the 5 universal TCF catalog tables global and zero-duplicate (idempotent)
-- (tcf.stone_classes, tcf.stone_species, tcf.stones, tcf.stone_finishes, tcf.material_codes),
-- keeping tcf.stone_suppliers and tcf.material_order_codes tenant-scoped with forced RLS.

-- 1. Drop tenant-scoped FKs referencing the 5 global tables
ALTER TABLE tcf.material_order_codes DROP CONSTRAINT IF EXISTS material_order_codes_org_material_fk;
ALTER TABLE tcf.material_codes DROP CONSTRAINT IF EXISTS material_codes_org_species_class_fk;
ALTER TABLE tcf.material_codes DROP CONSTRAINT IF EXISTS material_codes_org_finish_fk;
ALTER TABLE tcf.stones DROP CONSTRAINT IF EXISTS stones_org_class_fk;
ALTER TABLE tcf.stones DROP CONSTRAINT IF EXISTS stones_org_species_fk;
ALTER TABLE tcf.stone_species DROP CONSTRAINT IF EXISTS stone_species_org_class_fk;

-- 2. Disable tenant RLS on the 5 global reference tables
DROP POLICY IF EXISTS tenant_isolation_policy ON tcf.material_codes;
DROP POLICY IF EXISTS tenant_isolation_policy ON tcf.stones;
DROP POLICY IF EXISTS tenant_isolation_policy ON tcf.stone_species;
DROP POLICY IF EXISTS tenant_isolation_policy ON tcf.stone_finishes;
DROP POLICY IF EXISTS tenant_isolation_policy ON tcf.stone_classes;
ALTER TABLE tcf.material_codes NO FORCE ROW LEVEL SECURITY;
ALTER TABLE tcf.material_codes DISABLE ROW LEVEL SECURITY;
ALTER TABLE tcf.stones NO FORCE ROW LEVEL SECURITY;
ALTER TABLE tcf.stones DISABLE ROW LEVEL SECURITY;
ALTER TABLE tcf.stone_species NO FORCE ROW LEVEL SECURITY;
ALTER TABLE tcf.stone_species DISABLE ROW LEVEL SECURITY;
ALTER TABLE tcf.stone_finishes NO FORCE ROW LEVEL SECURITY;
ALTER TABLE tcf.stone_finishes DISABLE ROW LEVEL SECURITY;
ALTER TABLE tcf.stone_classes NO FORCE ROW LEVEL SECURITY;
ALTER TABLE tcf.stone_classes DISABLE ROW LEVEL SECURITY;

-- 3. Deduplicate each table to 1 canonical row per identifier/code (preferring org 1, then lowest id)
DELETE FROM tcf.material_codes a
USING (
  SELECT id, row_number() OVER (
    PARTITION BY material_code
    ORDER BY (organization_id = 1) DESC, id ASC
  ) AS rn
  FROM tcf.material_codes
) b
WHERE a.id = b.id AND b.rn > 1;

DELETE FROM tcf.stones a
USING (
  SELECT id, row_number() OVER (
    PARTITION BY stone_id
    ORDER BY (organization_id = 1) DESC, id ASC
  ) AS rn
  FROM tcf.stones
) b
WHERE a.id = b.id AND b.rn > 1;

DELETE FROM tcf.stone_species a
USING (
  SELECT id, row_number() OVER (
    PARTITION BY stone_species_id
    ORDER BY (organization_id = 1) DESC, id ASC
  ) AS rn
  FROM tcf.stone_species
) b
WHERE a.id = b.id AND b.rn > 1;

DELETE FROM tcf.stone_classes a
USING (
  SELECT id, row_number() OVER (
    PARTITION BY stone_class_id
    ORDER BY (organization_id = 1) DESC, id ASC
  ) AS rn
  FROM tcf.stone_classes
) b
WHERE a.id = b.id AND b.rn > 1;

DELETE FROM tcf.stone_finishes a
USING (
  SELECT id, row_number() OVER (
    PARTITION BY stone_finish_id
    ORDER BY (organization_id = 1) DESC, id ASC
  ) AS rn
  FROM tcf.stone_finishes
) b
WHERE a.id = b.id AND b.rn > 1;

-- 4. Drop old org-scoped unique indexes and organization_id columns
DROP INDEX IF EXISTS tcf.stone_classes_org_code_uidx;
DROP INDEX IF EXISTS tcf.stone_species_org_code_uidx;
DROP INDEX IF EXISTS tcf.stone_species_org_class_code_uidx;
DROP INDEX IF EXISTS tcf.stones_org_stone_id_uidx;
DROP INDEX IF EXISTS tcf.stones_org_class_species_uidx;
DROP INDEX IF EXISTS tcf.stone_finishes_org_code_uidx;
DROP INDEX IF EXISTS tcf.material_codes_org_code_uidx;
DROP INDEX IF EXISTS tcf.material_codes_org_code_parts_uidx;

ALTER TABLE tcf.material_codes DROP COLUMN IF EXISTS organization_id;
ALTER TABLE tcf.stones DROP COLUMN IF EXISTS organization_id;
ALTER TABLE tcf.stone_species DROP COLUMN IF EXISTS organization_id;
ALTER TABLE tcf.stone_classes DROP COLUMN IF EXISTS organization_id;
ALTER TABLE tcf.stone_finishes DROP COLUMN IF EXISTS organization_id;

-- 5. Enforce global unique constraints (zero duplicates possible)
CREATE UNIQUE INDEX IF NOT EXISTS stone_classes_code_uidx
  ON tcf.stone_classes (stone_class_id);
CREATE UNIQUE INDEX IF NOT EXISTS stone_species_code_uidx
  ON tcf.stone_species (stone_species_id);
CREATE UNIQUE INDEX IF NOT EXISTS stones_stone_id_uidx
  ON tcf.stones (stone_id);
CREATE UNIQUE INDEX IF NOT EXISTS stones_class_species_uidx
  ON tcf.stones (stone_class_id, stone_species_id);
CREATE UNIQUE INDEX IF NOT EXISTS stone_finishes_code_uidx
  ON tcf.stone_finishes (stone_finish_id);
CREATE UNIQUE INDEX IF NOT EXISTS material_codes_code_uidx
  ON tcf.material_codes (material_code);
CREATE UNIQUE INDEX IF NOT EXISTS material_codes_parts_uidx
  ON tcf.material_codes (stone_class_id, stone_species_id, stone_finish_id);

-- Ensure every material_code pair exists in tcf.stones before adding FK
INSERT INTO tcf.stones (stone_id, stone_class_id, stone_species_id, name, category, description)
SELECT DISTINCT
  mc.stone_class_id || mc.stone_species_id,
  mc.stone_class_id,
  mc.stone_species_id,
  sp.name,
  '',
  'Backfilled from material_codes'
FROM tcf.material_codes mc
JOIN tcf.stone_species sp ON sp.stone_species_id = mc.stone_species_id
ON CONFLICT (stone_id) DO NOTHING;

-- 6. Add clean global foreign keys
ALTER TABLE tcf.stone_species
  DROP CONSTRAINT IF EXISTS stone_species_class_fk,
  ADD CONSTRAINT stone_species_class_fk
    FOREIGN KEY (stone_class_id) REFERENCES tcf.stone_classes (stone_class_id);

ALTER TABLE tcf.stones
  DROP CONSTRAINT IF EXISTS stones_class_fk,
  ADD CONSTRAINT stones_class_fk
    FOREIGN KEY (stone_class_id) REFERENCES tcf.stone_classes (stone_class_id);

ALTER TABLE tcf.stones
  DROP CONSTRAINT IF EXISTS stones_species_fk,
  ADD CONSTRAINT stones_species_fk
    FOREIGN KEY (stone_species_id) REFERENCES tcf.stone_species (stone_species_id);

ALTER TABLE tcf.material_codes
  DROP CONSTRAINT IF EXISTS material_codes_stone_fk,
  ADD CONSTRAINT material_codes_stone_fk
    FOREIGN KEY (stone_class_id, stone_species_id)
    REFERENCES tcf.stones (stone_class_id, stone_species_id);

ALTER TABLE tcf.material_codes
  DROP CONSTRAINT IF EXISTS material_codes_finish_fk,
  ADD CONSTRAINT material_codes_finish_fk
    FOREIGN KEY (stone_finish_id) REFERENCES tcf.stone_finishes (stone_finish_id);

ALTER TABLE tcf.material_order_codes
  DROP CONSTRAINT IF EXISTS material_order_codes_material_fk,
  ADD CONSTRAINT material_order_codes_material_fk
    FOREIGN KEY (material_code) REFERENCES tcf.material_codes (material_code);


-- 13. Create and backfill global tcf.user_roles catalog (idempotent)
-- (10 tenant roles + 2 platform-internal roles restricted to master-admin / internal platform invites).

CREATE TABLE IF NOT EXISTS tcf.user_roles (
  id serial PRIMARY KEY,
  role_code text NOT NULL,
  name text NOT NULL,
  scope text NOT NULL DEFAULT 'tenant',
  description text NOT NULL DEFAULT '',
  is_platform_internal boolean NOT NULL DEFAULT false,
  is_invitable boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT user_roles_code_format_chk CHECK (role_code ~ '^[A-Z0-9]{3}$'),
  CONSTRAINT user_roles_scope_chk CHECK (scope IN ('tenant', 'platform'))
);
CREATE UNIQUE INDEX IF NOT EXISTS user_roles_code_uidx
  ON tcf.user_roles (role_code);
CREATE UNIQUE INDEX IF NOT EXISTS user_roles_name_uidx
  ON tcf.user_roles (name);

WITH canonical_user_roles(role_code, name, scope, description, is_platform_internal, is_invitable, sort_order) AS (
  VALUES
    ('OWN', 'Owner', 'tenant', 'Everything. Holds one of the two keys needed to delete data. Manages billing and users.', false, true, 1),
    ('ADM', 'Admin', 'tenant', 'Settings, users, den names, overrides to the canonical data. Can hold the second deletion key.', false, true, 2),
    ('ACC', 'Finance', 'tenant', 'Landed cost, cost of goods sold, price differences, payments, closing orders (the 3.0.1 gate). Approves price differences beyond the tolerance.', false, true, 3),
    ('PRO', 'Procurement', 'tenant', 'Purchase orders, supplier documents and the 0.x dens. Approves HOU-IN (1.0.0) once documents 1–16 are on file.', false, true, 4),
    ('WHM', 'Warehouse Manager', 'tenant', 'Approves receiving counts and rollbacks for their site. Assigns dens.', false, true, 5),
    ('WHA', 'Warehouse Associate', 'tenant', 'Records movement memos and unpacks at 1.0.1 and 2.0.1, at their own site only. Can''t approve anything.', false, true, 6),
    ('SLM', 'Sales Manager', 'tenant', 'Sets quote prices at 2.0.1, approves discounts and rollbacks in sales stages, and sees every rep''s quotes.', false, true, 7),
    ('SLS', 'Sales Rep', 'tenant', 'Uses the quote builder, holds slabs and issues their own quotes and invoices.', false, true, 8),
    ('VWR', 'Viewer', 'tenant', 'Read-only reports and inventory. Useful for owners'' partners or investors.', false, true, 9),
    ('EXT', 'External', 'tenant', 'Document access only, limited to specific orders and time-limited. For a CPA, customs broker or inspector.', false, true, 10),
    ('MAD', 'Master Admin', 'platform', 'Platform-internal master admin (etch.rocks.admin@gmail.com; available for internal platform invites). Full platform governance, role management, and tenant oversight.', true, true, 100),
    ('SAD', 'Super Admin', 'platform', 'Platform-internal super admin for users invited into the etch.rocks.admin@gmail.com account. Audited cross-tenant support and operations console access.', true, true, 101)
)
INSERT INTO tcf.user_roles (role_code, name, scope, description, is_platform_internal, is_invitable, sort_order)
SELECT role_code, name, scope, description, is_platform_internal, is_invitable, sort_order
FROM canonical_user_roles
ON CONFLICT (role_code) DO UPDATE
SET
  name = EXCLUDED.name,
  scope = EXCLUDED.scope,
  description = EXCLUDED.description,
  is_platform_internal = EXCLUDED.is_platform_internal,
  is_invitable = EXCLUDED.is_invitable,
  sort_order = EXCLUDED.sort_order;


-- 14. Create and backfill global tcf.conversion_factors (4 significant digits hard rule, idempotent)
-- Hard rule: 4 significant digits, sourced from the 1959 International Yard and Pound Agreement.

CREATE TABLE IF NOT EXISTS tcf.conversion_factors (
  id serial PRIMARY KEY,
  factor_code text NOT NULL,
  from_unit text NOT NULL,
  to_unit text NOT NULL,
  dimension text NOT NULL,
  significant_digits integer NOT NULL DEFAULT 4,
  factor_value numeric(12, 4) NOT NULL,
  exact_factor_value numeric(18, 8) NOT NULL,
  source_standard text NOT NULL DEFAULT '1959 International Yard and Pound Agreement',
  notes text NOT NULL DEFAULT '',
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT conversion_factors_positive_chk CHECK (factor_value > 0 AND exact_factor_value > 0),
  CONSTRAINT conversion_factors_sig_digits_chk CHECK (significant_digits = 4)
);
CREATE UNIQUE INDEX IF NOT EXISTS conversion_factors_code_uidx
  ON tcf.conversion_factors (factor_code);
CREATE UNIQUE INDEX IF NOT EXISTS conversion_factors_units_uidx
  ON tcf.conversion_factors (from_unit, to_unit);

WITH canonical_factors(factor_code, from_unit, to_unit, dimension, significant_digits, factor_value, exact_factor_value, source_standard, notes) AS (
  VALUES
    ('LB_TO_KG', 'lb', 'kg', 'mass', 4, 0.4536, 0.45359237, '1959 International Yard and Pound Agreement', '1 lb = 0.45359237 kg exactly; multiply lb by 0.4536 (e.g. 150 lb * 0.4536 = 68.04 kg).'),
    ('KG_TO_LB', 'kg', 'lb', 'mass', 4, 2.2046, 2.20462262, '1959 International Yard and Pound Agreement', '1 kg ≈ 2.2046 lb (exact reciprocal of 0.45359237).'),
    ('FT_TO_M',  'ft', 'm',  'length', 4, 0.3048, 0.30480000, '1959 International Yard and Pound Agreement', '1 ft = 0.3048 m exactly; multiply ft by 0.3048 (e.g. 6 ft * 0.3048 = 1.829 m).'),
    ('M_TO_FT',  'm',  'ft', 'length', 4, 3.2808, 3.28083990, '1959 International Yard and Pound Agreement', '1 m ≈ 3.2808 ft (exact reciprocal of 0.3048).')
)
INSERT INTO tcf.conversion_factors (
  factor_code, from_unit, to_unit, dimension, significant_digits,
  factor_value, exact_factor_value, source_standard, notes
)
SELECT
  factor_code, from_unit, to_unit, dimension, significant_digits,
  factor_value, exact_factor_value, source_standard, notes
FROM canonical_factors
ON CONFLICT (factor_code) DO UPDATE
SET
  from_unit = EXCLUDED.from_unit,
  to_unit = EXCLUDED.to_unit,
  dimension = EXCLUDED.dimension,
  significant_digits = EXCLUDED.significant_digits,
  factor_value = EXCLUDED.factor_value,
  exact_factor_value = EXCLUDED.exact_factor_value,
  source_standard = EXCLUDED.source_standard,
  notes = EXCLUDED.notes;


-- 15. Create and backfill global QBR Foundational Standards tables (idempotent)
-- (tcf.qbr_birthstone_tokens, tcf.qbr_birthstone_compositions, tcf.qbr_segments, tcf.qbr_identifiers)
-- to prevent identifier, segment, and composition drift across the application.

CREATE TABLE IF NOT EXISTS tcf.qbr_birthstone_tokens (
  id serial PRIMARY KEY,
  token_code text NOT NULL,
  identifier_name text NOT NULL,
  identifies text NOT NULL,
  char_length integer NOT NULL DEFAULT 3,
  regex_pattern text NOT NULL DEFAULT '^[A-Z0-9]{3}$',
  examples text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT qbr_birthstone_tokens_len_chk CHECK (char_length = 3)
);
CREATE UNIQUE INDEX IF NOT EXISTS qbr_birthstone_tokens_code_uidx
  ON tcf.qbr_birthstone_tokens (token_code);
CREATE UNIQUE INDEX IF NOT EXISTS qbr_birthstone_tokens_ident_uidx
  ON tcf.qbr_birthstone_tokens (identifier_name);

CREATE TABLE IF NOT EXISTS tcf.qbr_birthstone_compositions (
  id serial PRIMARY KEY,
  identifier_name text NOT NULL,
  formed_by text NOT NULL,
  char_length integer NOT NULL,
  regex_pattern text NOT NULL,
  example text NOT NULL,
  reads_as text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT qbr_birthstone_compositions_len_chk CHECK (char_length IN (6, 9, 12))
);
CREATE UNIQUE INDEX IF NOT EXISTS qbr_birthstone_compositions_ident_uidx
  ON tcf.qbr_birthstone_compositions (identifier_name);

CREATE TABLE IF NOT EXISTS tcf.qbr_segments (
  id serial PRIMARY KEY,
  segment_code text NOT NULL,
  meaning text NOT NULL,
  rules text NOT NULL,
  regex_pattern text NOT NULL,
  example text NOT NULL,
  is_birthstone boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS qbr_segments_code_uidx
  ON tcf.qbr_segments (segment_code);

CREATE TABLE IF NOT EXISTS tcf.qbr_identifiers (
  id serial PRIMARY KEY,
  identifier_name text NOT NULL,
  form text NOT NULL,
  example text NOT NULL,
  regex_pattern text NOT NULL,
  is_immutable boolean NOT NULL DEFAULT true,
  description text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS qbr_identifiers_name_uidx
  ON tcf.qbr_identifiers (identifier_name);

-- 1. Backfill tcf.qbr_birthstone_tokens (4 atomic birthstones)
WITH canonical_tokens(token_code, identifier_name, identifies, char_length, regex_pattern, examples, sort_order) AS (
  VALUES
    ('SUP', 'stone_supplier_id', 'The stone supplier', 3, '^[A-Z0-9]{3}$', 'THR Thor, TGM', 1),
    ('CLS', 'stone_class_id', 'The stone class', 3, '^[A-Z0-9]{3}$', 'GRA granite, QTE quartzite', 2),
    ('SPE', 'stone_species_id', 'The stone species', 3, '^[A-Z0-9]{3}$', 'BEL Bellagio, MAS Maestro, TAJ Taj Mahal', 3),
    ('FIN', 'stone_finish_id', 'The stone finish', 3, '^[A-Z0-9]{3}$', 'LTH leathered, POL polished, RIV river washed', 4)
)
INSERT INTO tcf.qbr_birthstone_tokens (token_code, identifier_name, identifies, char_length, regex_pattern, examples, sort_order)
SELECT token_code, identifier_name, identifies, char_length, regex_pattern, examples, sort_order
FROM canonical_tokens
ON CONFLICT (token_code) DO UPDATE
SET
  identifier_name = EXCLUDED.identifier_name,
  identifies = EXCLUDED.identifies,
  char_length = EXCLUDED.char_length,
  regex_pattern = EXCLUDED.regex_pattern,
  examples = EXCLUDED.examples,
  sort_order = EXCLUDED.sort_order;

-- 2. Backfill tcf.qbr_birthstone_compositions (3 composed birthstone identifiers)
WITH canonical_compositions(identifier_name, formed_by, char_length, regex_pattern, example, reads_as, sort_order) AS (
  VALUES
    ('natural_stone_id', '(CLS)(SPE)', 6, '^[A-Z0-9]{6}$', 'QTETAJ', 'Taj Mahal is a quartzite', 1),
    ('material_code', 'natural_stone_id + (FIN)', 9, '^[A-Z0-9]{9}$', 'QTETAJPOL', 'This Taj Mahal has a polished finish', 2),
    ('material_order_code', '(SUP) + material_code', 12, '^[A-Z0-9]{12}$', 'THRQTETAJPOL', 'Polished Taj Mahal ordered from Thor', 3)
)
INSERT INTO tcf.qbr_birthstone_compositions (identifier_name, formed_by, char_length, regex_pattern, example, reads_as, sort_order)
SELECT identifier_name, formed_by, char_length, regex_pattern, example, reads_as, sort_order
FROM canonical_compositions
ON CONFLICT (identifier_name) DO UPDATE
SET
  formed_by = EXCLUDED.formed_by,
  char_length = EXCLUDED.char_length,
  regex_pattern = EXCLUDED.regex_pattern,
  example = EXCLUDED.example,
  reads_as = EXCLUDED.reads_as,
  sort_order = EXCLUDED.sort_order;

-- 3. Backfill tcf.qbr_segments (10 QBR segments)
WITH canonical_segments(segment_code, meaning, rules, regex_pattern, example, is_birthstone, sort_order) AS (
  VALUES
    ('container_id', 'Assigned by the supplier on the supplier invoice. Anchors the etch standard, supplier_packing_list_id, and customs documentation.', 'Always the form ABCD1234567: four letters and seven digits. Example: FCIU6384095.', '^[A-Z]{4}[0-9]{7}$', 'FCIU6384095', false, 1),
    ('N-one', 'The order number with a specific supplier for the year.', 'Three digits (four in edge cases). The last two digits are always the year. Rolls over to 1 every year: 1YY, 2YY, 3YY and so on. 426 is the 4th order of 2026, and 1026 is the 10th.', '^[1-9][0-9]{2,3}$', '426', false, 2),
    ('N-two', 'The total number of bundles or crates in the order (in an order_id) or in the material order (in a material_order_id).', 'Positive integer representing bundle/crate count.', '^[1-9][0-9]*$', '7', false, 3),
    ('SUP', 'stone_supplier_id', 'Birthstone (3 uppercase alphanumeric characters).', '^[A-Z0-9]{3}$', 'THR', true, 4),
    ('CLS', 'stone_class_id', 'Birthstone (3 uppercase alphanumeric characters).', '^[A-Z0-9]{3}$', 'QTE', true, 5),
    ('SPE', 'stone_species_id', 'Birthstone (3 uppercase alphanumeric characters). Must align with CLS.', '^[A-Z0-9]{3}$', 'TAJ', true, 6),
    ('FIN', 'stone_finish_id', 'Birthstone (3 uppercase alphanumeric characters).', '^[A-Z0-9]{3}$', 'POL', true, 7),
    ('N-three', 'The bundle number. With a material_order_id it forms the bundle_id.', 'One digit (two in rare edge cases). Can never be greater than N-two.', '^[1-9][0-9]?$', '2', false, 8),
    ('N-four', 'The slab number. With a bundle_id it forms the slab_id.', 'One digit (two in rare edge cases).', '^[1-9][0-9]?$', '7', false, 9),
    ('den_id', 'The internal identifier for near-real-time inventory tracking through the product journey (Section 3).', '(N-site).(N-bay).(N-slot). Mutable as the item progresses through stages.', '^[0-3]\.[0-9]+\.[0-9]+(\..+)?$', '2.1.4', false, 10)
)
INSERT INTO tcf.qbr_segments (segment_code, meaning, rules, regex_pattern, example, is_birthstone, sort_order)
SELECT segment_code, meaning, rules, regex_pattern, example, is_birthstone, sort_order
FROM canonical_segments
ON CONFLICT (segment_code) DO UPDATE
SET
  meaning = EXCLUDED.meaning,
  rules = EXCLUDED.rules,
  regex_pattern = EXCLUDED.regex_pattern,
  example = EXCLUDED.example,
  is_birthstone = EXCLUDED.is_birthstone,
  sort_order = EXCLUDED.sort_order;

-- 4. Backfill tcf.qbr_identifiers (QBR string + 6 identifiers formed from it)
WITH canonical_identifiers(identifier_name, form, example, regex_pattern, is_immutable, description, sort_order) AS (
  VALUES
    ('qbr_string', '(container_id)_(N-one).(N-two).(SUP)(CLS)(SPE)(FIN).(N-three).(N-four)_(den_id)', 'FCIU6384095_426.3.THRQTETAJPOL.2.7_2.1.4', '^[A-Z]{4}[0-9]{7}_[1-9][0-9]{2,3}\.[1-9][0-9]*\.[A-Z0-9]{12}\.[1-9][0-9]?\.[1-9][0-9]?_[0-3]\.[0-9]+\.[0-9]+(\..+)?$', false, 'Powers queryable business reporting (QBR) and is the foundation of the etch standard. Visually semantic, atomic, and anchored on container_id (den_id updates as the item moves).', 0),
    ('supplier_invoice_id', '(container_id)_(N-one).7.(SUP)', 'FCIU6384095_426.7.THR', '^[A-Z]{4}[0-9]{7}_[1-9][0-9]{2,3}\.7\.[A-Z0-9]{3}$', true, 'Document 7 identifier formed from the QBR string for the supplier commercial invoice.', 1),
    ('supplier_packing_list_id', '(container_id)_(N-one).8.(SUP)', 'FCIU6384095_426.8.THR', '^[A-Z]{4}[0-9]{7}_[1-9][0-9]{2,3}\.8\.[A-Z0-9]{3}$', true, 'Document 8 identifier formed from the QBR string for the supplier packing list.', 2),
    ('order_id', '(N-one).(N-two).(SUP)', '426.7.THR', '^[1-9][0-9]{2,3}\.[1-9][0-9]*\.[A-Z0-9]{3}$', true, 'Physical container / supplier order identifier where N-two is total bundles in the order.', 3),
    ('material_order_id', '(N-one).(N-two).(material_order_code)', '426.3.THRQTETAJPOL', '^[1-9][0-9]{2,3}\.[1-9][0-9]*\.[A-Z0-9]{12}$', true, 'Material order identifier where N-two is total bundles of that material.', 4),
    ('bundle_id', '(material_order_id).(N-three)', '426.3.THRQTETAJPOL.2', '^[1-9][0-9]{2,3}\.[1-9][0-9]*\.[A-Z0-9]{12}\.[1-9][0-9]?$', true, 'Bundle identifier formed by appending bundle sequence N-three (<= N-two) to material_order_id.', 5),
    ('slab_id', '(bundle_id).(N-four)', '426.3.THRQTETAJPOL.2.7', '^[1-9][0-9]{2,3}\.[1-9][0-9]*\.[A-Z0-9]{12}\.[1-9][0-9]?\.[1-9][0-9]?$', true, 'Slab identifier formed by appending slab sequence N-four to bundle_id.', 6)
)
INSERT INTO tcf.qbr_identifiers (identifier_name, form, example, regex_pattern, is_immutable, description, sort_order)
SELECT identifier_name, form, example, regex_pattern, is_immutable, description, sort_order
FROM canonical_identifiers
ON CONFLICT (identifier_name) DO UPDATE
SET
  form = EXCLUDED.form,
  example = EXCLUDED.example,
  regex_pattern = EXCLUDED.regex_pattern,
  is_immutable = EXCLUDED.is_immutable,
  description = EXCLUDED.description,
  sort_order = EXCLUDED.sort_order;


-- 16. Create and backfill global tcf.product_journey table (23 stages, idempotent)
-- Stores all 23 canonical product journey stages (-2..20) across 0.x, 1.x, 2.x, and 3.x.

CREATE TABLE IF NOT EXISTS tcf.product_journey (
  id serial PRIMARY KEY,
  stage integer NOT NULL,
  site_prefix integer NOT NULL,
  zone_label text NOT NULL,
  den_pattern text NOT NULL,
  movement_memo_event text NOT NULL,
  sales_stage integer,
  sales_event text,
  operations_notes text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT product_journey_stage_range_chk CHECK (stage BETWEEN -2 AND 20),
  CONSTRAINT product_journey_site_prefix_chk CHECK (site_prefix BETWEEN 0 AND 3)
);
CREATE UNIQUE INDEX IF NOT EXISTS product_journey_stage_uidx
  ON tcf.product_journey (stage);
CREATE UNIQUE INDEX IF NOT EXISTS product_journey_den_pattern_uidx
  ON tcf.product_journey (den_pattern);

WITH canonical_journey(
  stage, site_prefix, zone_label, den_pattern, movement_memo_event,
  sales_stage, sales_event, operations_notes, sort_order
) AS (
  VALUES
    -- 0.x: En route
    (-2, 0, '0.x: En route', '0.0.0', 'Open; Ordered', NULL::integer, NULL::text, 'Inspection report; purchase order', 1),
    (-1, 0, '0.x: En route', '0.0.1', 'Approved material orders; awaiting export', NULL, NULL, 'Signed proforma; prepacking list issued', 2),
    (0,  0, '0.x: En route', '0.0.2', 'En route to port of unloading', NULL, NULL, 'Bill of lading; final packing list issued', 3),
    (1,  0, '0.x: En route', '0.0.3', 'At port of unloading', NULL, NULL, 'Arrival notice starts the free time before demurrage', 4),
    (2,  0, '0.x: En route', '0.0.4', 'Customs processing at the port of unloading', NULL, NULL, 'CBP 7501 entry', 5),
    (3,  0, '0.x: En route', '0.0.5', 'Released by customs at the port of unloading; awaiting domestic delivery to HOU', NULL, NULL, 'CBP release notice', 6),
    (4,  0, '0.x: En route', '0.0.6', 'En route to HOU', NULL, NULL, 'Delivery order', 7),
    -- 1.x: Houston (HOU)
    (5,  1, '1.x: Houston (HOU)', '1.0.0', 'HOU-IN: order_ids / container_ids are approved; the container or order and its nested material_orders move to the 1.0.1 den', NULL, NULL, 'Signed proof of delivery. Gate: documents 1–16 on file.', 8),
    (6,  1, '1.x: Houston (HOU)', '1.0.1', 'HOU-DELTA: containers are unpacked; ordered crates are assigned bundle_ids using the bundle_codes and block_codes from the final supplier packing list; bundles and their nested slabs move to the 1.0.2 den', NULL, NULL, 'Count checked against the final packing list (the receiving record)', 9),
    (7,  1, '1.x: Houston (HOU)', '1.0.2', 'HOU-HOLD-IN: bundle_ids and their nested slabs are assigned an available HOU den', NULL, NULL, '', 10),
    (8,  1, '1.x: Houston (HOU)', '1.(1-10).(0-9)', 'HOU-LOCATION: available HOU dens', NULL, NULL, '', 11),
    (9,  1, '1.x: Houston (HOU)', '1.11.bundle_id', 'HOU-HOLD-OUT', NULL, NULL, '', 12),
    (10, 1, '1.x: Houston (HOU)', '1.12.bundle_id', 'HOU-OUT', NULL, NULL, '', 13),
    (11, 1, '1.x: Houston (HOU)', '1.13', 'En route to TCF', NULL, NULL, 'Transfer cost belongs in landed cost', 14),
    -- 2.x: TCF
    (12, 2, '2.x: TCF', '2.0.0', 'TCF-IN: bundle_ids are approved; the bundle and its nested slabs move to the 2.0.1 den', NULL, NULL, '', 15),
    (13, 2, '2.x: TCF', '2.0.1', 'TCF-DELTA: bundles are unpacked and each slab_id is assigned a sales_quote_price; slabs move to the 2.0.2 den', NULL, NULL, 'Quote prices are set from landed cost, not FOB', 16),
    (14, 2, '2.x: TCF', '2.0.2', 'TCF-HOLD-IN: slab_ids with a sales_quote_price are assigned an available TCF den, 2.(1-10).(0-9)', -1, 'Open sales draft', 'The quote builder appends slab_ids from the available 2.(1-10).(0-9) dens to the 2.0.2 den. Once selected, they are unavailable to other sales reps. Inventory on closed sales quotes (stage 2, status 1) and closed sales invoices (stage 3, status 1) returns to the 2.0.2 den to be reassigned an available den, recorded by movement memo.', 17),
    (15, 2, '2.x: TCF', '2.(1-10).(0-9)', 'TCF-LOCATION: individual slab_ids are stored and available as line items in the sales quote builder; once attached to a sales quote, slabs move to the dynamic 2.11.<sales_quote_id> den', 0, 'Closed sales draft', 'If a draft is closed without being sent, its slab_ids return to their original dens. If it is sent to the client, the draft and its details are saved, and the slab_ids are bundled together and moved to the 2.11.<sales_quote_id> den.', 18),
    (16, 2, '2.x: TCF', '2.11.sales_quote_id', 'TCF-HOLD-OUT: quotes in this den are available to be finalized; slabs attached to the quote move to the dynamic 2.12.<sales_invoice_id> den', 1, 'Sales quote', 'The sales quote is created once it is emailed to the client. The den of every slab_id held by the quote is updated, and the move is recorded in each slab''s movement memo.', 19),
    (17, 2, '2.x: TCF', '2.12.sales_invoice_id', 'TCF-OUT: sales invoices available for payment (Square)', 2, 'Sales invoice', 'Sales quote finalizer. Movement recorded in each slab''s movement memo. Slabs are allocated to the sale.', 20),
    (18, 2, '2.x: TCF', '2.13', 'Sales invoices in payment', 3, 'Sales invoice in payment', 'Each slab''s movement memo is appended to the client packing list.', 21),
    -- 3.x: Sold
    (19, 3, '3.x: Sold', '3.0.0', 'Sold: paid in full, but still eligible for return or refund', 4, 'Sales invoice paid in full', 'Client packing list issued to the client. Each slab''s landed cost moves to COGS.', 22),
    (20, 3, '3.x: Sold', '3.0.1', 'CLOSED: after two days, all sales are final', 5, 'Sales invoice closed', 'Accounts receivable / finance. Gate: documents 17–18 attached before the order closes in finance.', 23)
)
INSERT INTO tcf.product_journey (
  stage, site_prefix, zone_label, den_pattern, movement_memo_event,
  sales_stage, sales_event, operations_notes, sort_order
)
SELECT
  stage, site_prefix, zone_label, den_pattern, movement_memo_event,
  sales_stage, sales_event, operations_notes, sort_order
FROM canonical_journey
ON CONFLICT (stage) DO UPDATE
SET
  site_prefix = EXCLUDED.site_prefix,
  zone_label = EXCLUDED.zone_label,
  den_pattern = EXCLUDED.den_pattern,
  movement_memo_event = EXCLUDED.movement_memo_event,
  sales_stage = EXCLUDED.sales_stage,
  sales_event = EXCLUDED.sales_event,
  operations_notes = EXCLUDED.operations_notes,
  sort_order = EXCLUDED.sort_order;


-- 17. Per-tenant AI provider BYOK config and metadata-only AI execution ledger (idempotent)
-- and metadata-only AI execution audit ledger (forced RLS, organization_id NOT NULL).

CREATE TABLE IF NOT EXISTS tenants.ai_provider_configs (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
  provider text NOT NULL DEFAULT 'anthropic',
  use_own_key boolean NOT NULL DEFAULT false,
  encrypted_credentials text,
  credential_hint text,
  custom_base_url text,
  zero_data_retention boolean NOT NULL DEFAULT false,
  max_concurrent_requests integer NOT NULL DEFAULT 3,
  max_requests_per_minute integer NOT NULL DEFAULT 20,
  updated_by text,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT ai_provider_configs_limits_chk CHECK (max_concurrent_requests >= 1 AND max_requests_per_minute >= 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_provider_configs_org_id_uidx
  ON tenants.ai_provider_configs (organization_id);

CREATE TABLE IF NOT EXISTS tenants.ai_execution_logs (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
  actor_id text,
  purpose text NOT NULL,
  model text NOT NULL,
  used_tenant_key boolean NOT NULL DEFAULT false,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  latency_ms integer NOT NULL DEFAULT 0,
  request_sha256 text NOT NULL,
  status text NOT NULL DEFAULT 'ok',
  error_code text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT ai_execution_logs_status_chk CHECK (status IN ('ok', 'rate_limited', 'error'))
);
CREATE INDEX IF NOT EXISTS ai_execution_logs_org_created_idx
  ON tenants.ai_execution_logs (organization_id, created_at);


-- 18. Per-tenant files registry, monthly storage/egress usage ledger & optional enterprise bucket (idempotent)
-- (`tenants.tenant_storage_usage`), and optional dedicated enterprise `storage_bucket` on `tenants.organizations`.

ALTER TABLE tenants.organizations
  ADD COLUMN IF NOT EXISTS storage_bucket text;

CREATE TABLE IF NOT EXISTS tenants.files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
  storage_key text NOT NULL,
  storage_bucket text,
  original_name text,
  mime_type text,
  size_bytes bigint NOT NULL DEFAULT 0,
  checksum text,
  uploaded_by text,
  status text NOT NULL DEFAULT 'pending',
  google_drive_file_id text,
  google_drive_web_url text,
  google_drive_synced_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  deleted_at timestamp with time zone,
  CONSTRAINT tenant_files_status_chk CHECK (status IN ('pending', 'scanned', 'ready', 'deleted')),
  CONSTRAINT tenant_files_size_nonneg_chk CHECK (size_bytes >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS tenant_files_org_storage_key_uidx
  ON tenants.files (organization_id, storage_key);
CREATE INDEX IF NOT EXISTS tenant_files_org_status_created_idx
  ON tenants.files (organization_id, status, created_at);

CREATE TABLE IF NOT EXISTS tenants.tenant_storage_usage (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
  month text NOT NULL,
  storage_bytes bigint NOT NULL DEFAULT 0,
  egress_bytes bigint NOT NULL DEFAULT 0,
  requests integer NOT NULL DEFAULT 0,
  processing_units integer NOT NULL DEFAULT 0,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT tenant_storage_usage_nonneg_chk CHECK (
    storage_bytes >= 0 AND egress_bytes >= 0 AND requests >= 0 AND processing_units >= 0
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS tenant_storage_usage_org_month_uidx
  ON tenants.tenant_storage_usage (organization_id, month);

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

CREATE UNIQUE INDEX IF NOT EXISTS supplier_invoice_items_org_id_uq
  ON procurement.supplier_invoice_items (organization_id, id);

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

ALTER TABLE procurement.supplier_packing_lists
  DROP CONSTRAINT IF EXISTS supplier_packing_lists_list_type_chk,
  ADD CONSTRAINT supplier_packing_lists_list_type_chk CHECK (list_type IN ('PRE', 'FINAL'));

CREATE UNIQUE INDEX IF NOT EXISTS supplier_packing_lists_org_id_uq
  ON procurement.supplier_packing_lists (organization_id, id);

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

CREATE UNIQUE INDEX IF NOT EXISTS supplier_packing_list_items_org_id_uq
  ON procurement.supplier_packing_list_items (organization_id, id);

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
ALTER TABLE procurement.supplier_packing_list_bundles ENABLE ROW LEVEL SECURITY;
ALTER TABLE procurement.supplier_packing_list_bundles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON procurement.supplier_packing_list_bundles;
CREATE POLICY tenant_isolation_policy ON procurement.supplier_packing_list_bundles
  USING (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR (
      NULLIF(current_setting('app.current_organization_id', true), '') IS NOT NULL
      AND organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
    )
  ) WITH CHECK (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR (
      NULLIF(current_setting('app.current_organization_id', true), '') IS NOT NULL
      AND organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
    )
  );

ALTER TABLE finance.standard_costs ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.standard_costs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON finance.standard_costs;
CREATE POLICY tenant_isolation_policy ON finance.standard_costs
  USING (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR (
      NULLIF(current_setting('app.current_organization_id', true), '') IS NOT NULL
      AND organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
    )
  ) WITH CHECK (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR (
      NULLIF(current_setting('app.current_organization_id', true), '') IS NOT NULL
      AND organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
    )
  );

ALTER TABLE finance.cost_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.cost_allocations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON finance.cost_allocations;
CREATE POLICY tenant_isolation_policy ON finance.cost_allocations
  USING (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR (
      NULLIF(current_setting('app.current_organization_id', true), '') IS NOT NULL
      AND organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
    )
  ) WITH CHECK (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR (
      NULLIF(current_setting('app.current_organization_id', true), '') IS NOT NULL
      AND organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
    )
  );

ALTER TABLE finance.inventory_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.inventory_receipts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON finance.inventory_receipts;
CREATE POLICY tenant_isolation_policy ON finance.inventory_receipts
  USING (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR (
      NULLIF(current_setting('app.current_organization_id', true), '') IS NOT NULL
      AND organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
    )
  ) WITH CHECK (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR (
      NULLIF(current_setting('app.current_organization_id', true), '') IS NOT NULL
      AND organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
    )
  );

ALTER TABLE finance.inventory_issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.inventory_issues FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON finance.inventory_issues;
CREATE POLICY tenant_isolation_policy ON finance.inventory_issues
  USING (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR (
      NULLIF(current_setting('app.current_organization_id', true), '') IS NOT NULL
      AND organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
    )
  ) WITH CHECK (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR (
      NULLIF(current_setting('app.current_organization_id', true), '') IS NOT NULL
      AND organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
    )
  );

-- =============================================================================
-- 0020: Organization COGS Overhead Rates (Equipment Wear & Tear + Employment $/ft²)
-- =============================================================================
ALTER TABLE tenants.organizations
  ADD COLUMN IF NOT EXISTS equipment_wear_cost_per_sqft NUMERIC(10, 4) NOT NULL DEFAULT 0.3300,
  ADD COLUMN IF NOT EXISTS employment_cost_per_sqft NUMERIC(10, 4) NOT NULL DEFAULT 0.3300;

-- =============================================================================
-- 0021: Customizable Multi-KPI Sales Goals (sales.sales_goals.kpi_targets)
-- =============================================================================
ALTER TABLE sales.sales_goals
  ADD COLUMN IF NOT EXISTS kpi_targets JSONB NOT NULL DEFAULT '[]'::jsonb;

-- =============================================================================
-- 0022: Configurable Deposit Percent (default 50%) on Sales Quotes & Invoices
-- =============================================================================
ALTER TABLE sales.sales_quotes
  ADD COLUMN IF NOT EXISTS deposit_percent double precision NOT NULL DEFAULT 50;
ALTER TABLE sales.sales_invoices
  ADD COLUMN IF NOT EXISTS deposit_percent double precision NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS deposit_amount double precision NOT NULL DEFAULT 0;

-- =============================================================================
-- 0023: community.ship_to_contacts & Ship To snapshot columns on quotes/invoices
-- =============================================================================
CREATE TABLE IF NOT EXISTS community.ship_to_contacts (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL DEFAULT 1 REFERENCES tenants.organizations(id),
  client_id integer REFERENCES community.clients(id),
  name text NOT NULL,
  company text NOT NULL,
  email text NOT NULL,
  phone text NOT NULL,
  address text,
  status integer NOT NULL DEFAULT 1,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT ship_to_contacts_org_id_uq UNIQUE (organization_id, id),
  CONSTRAINT ship_to_contacts_org_client_fk FOREIGN KEY (organization_id, client_id) REFERENCES community.clients(organization_id, id)
);
CREATE INDEX IF NOT EXISTS ship_to_contacts_org_client_idx ON community.ship_to_contacts (organization_id, client_id);
ALTER TABLE community.ship_to_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE community.ship_to_contacts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON community.ship_to_contacts;
CREATE POLICY tenant_isolation ON community.ship_to_contacts
  USING (
    current_setting('app.rls_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_organization_id', true), '') IS NOT NULL
      AND organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
    )
  ) WITH CHECK (
    current_setting('app.rls_bypass', true) = 'on'
    OR (
      NULLIF(current_setting('app.current_organization_id', true), '') IS NOT NULL
      AND organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
    )
  );
ALTER TABLE sales.sales_quotes
  ADD COLUMN IF NOT EXISTS ship_to_contact_id integer REFERENCES community.ship_to_contacts(id),
  ADD COLUMN IF NOT EXISTS ship_to_name text,
  ADD COLUMN IF NOT EXISTS ship_to_company text,
  ADD COLUMN IF NOT EXISTS ship_to_email text,
  ADD COLUMN IF NOT EXISTS ship_to_phone text,
  ADD COLUMN IF NOT EXISTS ship_to_address text;
ALTER TABLE sales.sales_invoices
  ADD COLUMN IF NOT EXISTS ship_to_contact_id integer REFERENCES community.ship_to_contacts(id),
  ADD COLUMN IF NOT EXISTS ship_to_name text,
  ADD COLUMN IF NOT EXISTS ship_to_company text,
  ADD COLUMN IF NOT EXISTS ship_to_email text,
  ADD COLUMN IF NOT EXISTS ship_to_phone text,
  ADD COLUMN IF NOT EXISTS ship_to_address text;

-- =============================================================================
-- 0024: Tenant time zone for date-based sales quote identifiers
-- =============================================================================
ALTER TABLE tenants.organizations
  ADD COLUMN IF NOT EXISTS time_zone text NOT NULL DEFAULT 'America/Chicago';

-- =============================================================================
-- 0025: Append-only tenant audit trail for quote and unpaid invoice edits
-- =============================================================================
CREATE TABLE IF NOT EXISTS sales.quote_edit_events (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES tenants.organizations(id),
  quote_id INTEGER NOT NULL,
  actor_user_id TEXT NOT NULL,
  actor_user_code TEXT NOT NULL,
  reason TEXT NOT NULL,
  before_state JSONB NOT NULL,
  after_state JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT quote_edit_events_org_quote_fk
    FOREIGN KEY (organization_id, quote_id)
    REFERENCES sales.sales_quotes(organization_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS quote_edit_events_org_quote_created_idx
  ON sales.quote_edit_events (organization_id, quote_id, created_at);
ALTER TABLE sales.quote_edit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.quote_edit_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON sales.quote_edit_events;
CREATE POLICY tenant_isolation_policy ON sales.quote_edit_events
  USING (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR (
      NULLIF(current_setting('app.current_organization_id', true), '') IS NOT NULL
      AND organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
    )
  )
  WITH CHECK (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR (
      NULLIF(current_setting('app.current_organization_id', true), '') IS NOT NULL
      AND organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
    )
  );
ALTER TABLE inventory.bundles
  ADD COLUMN IF NOT EXISTS external_image_url text;
ALTER TABLE inventory.slabs
  ADD COLUMN IF NOT EXISTS external_image_url text;

-- =============================================================================
-- 0026: Composite performance indexes for hot multi-tenant queries
-- =============================================================================
CREATE INDEX IF NOT EXISTS org_memberships_user_active_idx
  ON tenants.organization_memberships (user_id, is_active);

CREATE INDEX IF NOT EXISTS slabs_org_active_quote_idx
  ON inventory.slabs (organization_id, active_quote_id)
  WHERE active_quote_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS slabs_org_status_wh_stage_idx
  ON inventory.slabs (organization_id, status, wh_id, movement_stage);

CREATE INDEX IF NOT EXISTS slabs_org_container_idx
  ON inventory.slabs (organization_id, container_id);

CREATE INDEX IF NOT EXISTS slabs_org_material_order_idx
  ON inventory.slabs (organization_id, material_order_row_id);

CREATE INDEX IF NOT EXISTS sales_quotes_org_status_created_idx
  ON sales.sales_quotes (organization_id, status, created_at);

CREATE INDEX IF NOT EXISTS sales_quotes_org_rep_idx
  ON sales.sales_quotes (organization_id, sales_rep_user_id);

CREATE INDEX IF NOT EXISTS payment_transactions_org_invoice_idx
  ON payments.payment_transactions (organization_id, sales_invoice_id);

CREATE INDEX IF NOT EXISTS payment_transactions_org_quote_idx
  ON payments.payment_transactions (organization_id, sales_quote_id);

CREATE INDEX IF NOT EXISTS movement_memos_org_created_idx
  ON operations.movement_memos (organization_id, created_at);

CREATE INDEX IF NOT EXISTS deletion_requests_org_status_idx
  ON tenants.deletion_requests (organization_id, status);

-- =============================================================================
-- Vanessa onboarding state: user-bound before org creation, tenant-bound after
-- =============================================================================
CREATE TABLE IF NOT EXISTS tenants.onboarding_assistant_states (
  id SERIAL PRIMARY KEY,
  user_id VARCHAR NOT NULL REFERENCES users.users(id) ON DELETE CASCADE,
  organization_id INTEGER REFERENCES tenants.organizations(id) ON DELETE CASCADE,
  current_step TEXT NOT NULL DEFAULT 'intro'
    CHECK (current_step IN ('intro', 'inventory', 'review', 'warehouse', 'distribution', 'showroom', 'payments', 'terms', 'complete')),
  completed_steps TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  skipped_steps TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  data JSONB NOT NULL DEFAULT '{}'::JSONB,
  messages JSONB NOT NULL DEFAULT '[]'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT onboarding_assistant_states_user_uidx UNIQUE (user_id)
);
CREATE INDEX IF NOT EXISTS onboarding_assistant_states_org_user_idx
  ON tenants.onboarding_assistant_states (organization_id, user_id);
ALTER TABLE tenants.onboarding_assistant_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants.onboarding_assistant_states FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON tenants.onboarding_assistant_states;
CREATE POLICY tenant_isolation_policy ON tenants.onboarding_assistant_states
  USING (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR (
      NULLIF(current_setting('app.current_organization_id', true), '') IS NOT NULL
      AND organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
    )
  )
  WITH CHECK (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR (
      NULLIF(current_setting('app.current_organization_id', true), '') IS NOT NULL
      AND organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
    )
  );

-- Align legacy procurement.supplier_invoice_items.material_order_code -> material_order_id
ALTER TABLE procurement.supplier_invoice_items
  RENAME COLUMN material_order_code TO material_order_id;

-- Payments & Finance additive schema (densities, split settings, variance workflow, 3-way match, QuickBooks OAuth/sync)
ALTER TABLE tcf.stone_classes
  ADD COLUMN IF NOT EXISTS density_kg_per_m3 NUMERIC(8,2);

UPDATE tcf.stone_classes SET density_kg_per_m3 = 2700.00 WHERE density_kg_per_m3 IS NULL AND LOWER(name) LIKE '%granite%';
UPDATE tcf.stone_classes SET density_kg_per_m3 = 2650.00 WHERE density_kg_per_m3 IS NULL AND LOWER(name) LIKE '%quartzite%';
UPDATE tcf.stone_classes SET density_kg_per_m3 = 2710.00 WHERE density_kg_per_m3 IS NULL AND LOWER(name) LIKE '%marble%';
UPDATE tcf.stone_classes SET density_kg_per_m3 = 2850.00 WHERE density_kg_per_m3 IS NULL AND LOWER(name) LIKE '%dolomite%';
UPDATE tcf.stone_classes SET density_kg_per_m3 = 2980.00 WHERE density_kg_per_m3 IS NULL AND LOWER(name) LIKE '%soapstone%';
UPDATE tcf.stone_classes SET density_kg_per_m3 = 2500.00 WHERE density_kg_per_m3 IS NULL AND (LOWER(name) LIKE '%limestone%' OR LOWER(name) LIKE '%travertine%');
UPDATE tcf.stone_classes SET density_kg_per_m3 = 2400.00 WHERE density_kg_per_m3 IS NULL AND (LOWER(name) LIKE '%quartz%' OR LOWER(name) LIKE '%porcelain%');
UPDATE tcf.stone_classes SET density_kg_per_m3 = 2700.00 WHERE density_kg_per_m3 IS NULL;

ALTER TABLE finance.pricing_variances
  ADD COLUMN IF NOT EXISTS supplier_invoice_id INTEGER REFERENCES procurement.supplier_invoices(id),
  ADD COLUMN IF NOT EXISTS supplier_invoice_item_id INTEGER REFERENCES procurement.supplier_invoice_items(id),
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'open',
  ADD COLUMN IF NOT EXISTS resolution_note TEXT,
  ADD COLUMN IF NOT EXISTS resolved_by TEXT,
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;

ALTER TABLE finance.pricing_variances
  DROP CONSTRAINT IF EXISTS pricing_variances_status_chk;
ALTER TABLE finance.pricing_variances
  ADD CONSTRAINT pricing_variances_status_chk CHECK (status IN ('open', 'explained', 'approved'));

CREATE TABLE IF NOT EXISTS finance.stone_class_density_overrides (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES tenants.organizations(id),
  stone_class_id TEXT NOT NULL REFERENCES tcf.stone_classes(stone_class_id),
  density_kg_per_m3 NUMERIC(8,2) NOT NULL CHECK (density_kg_per_m3 > 0),
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT stone_class_density_overrides_org_class_uidx UNIQUE (organization_id, stone_class_id)
);
CREATE INDEX IF NOT EXISTS stone_class_density_overrides_org_idx
  ON finance.stone_class_density_overrides (organization_id);

CREATE TABLE IF NOT EXISTS finance.cost_allocation_settings (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES tenants.organizations(id),
  cost_type TEXT NOT NULL CHECK (cost_type IN ('supplier_invoice', 'duty', 'customs', 'brokerage', 'ocean_freight', 'drayage', 'trucking', 'delivery')),
  split_by TEXT NOT NULL CHECK (split_by IN ('sqft', 'weight')),
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT cost_allocation_settings_org_type_uidx UNIQUE (organization_id, cost_type)
);
CREATE INDEX IF NOT EXISTS cost_allocation_settings_org_idx
  ON finance.cost_allocation_settings (organization_id);

CREATE TABLE IF NOT EXISTS finance.supplier_invoice_matches (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES tenants.organizations(id),
  supplier_invoice_id INTEGER NOT NULL REFERENCES procurement.supplier_invoices(id),
  match_status TEXT NOT NULL DEFAULT 'missing_receipt'
    CHECK (match_status IN ('matched', 'quantity_mismatch', 'price_mismatch', 'missing_receipt', 'missing_invoice')),
  payable_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (payable_status IN ('pending', 'ready_to_pay', 'paid')),
  paid_at TIMESTAMPTZ,
  paid_amount_cents BIGINT,
  override_approved_by TEXT,
  override_reason TEXT,
  override_approved_at TIMESTAMPTZ,
  po_expected_cents BIGINT NOT NULL DEFAULT 0,
  invoiced_cents BIGINT NOT NULL DEFAULT 0,
  expected_slabs INTEGER NOT NULL DEFAULT 0,
  received_slabs INTEGER NOT NULL DEFAULT 0,
  expected_sqft NUMERIC(12,4) NOT NULL DEFAULT 0,
  received_sqft NUMERIC(12,4) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT supplier_invoice_matches_org_inv_uidx UNIQUE (organization_id, supplier_invoice_id)
);
CREATE INDEX IF NOT EXISTS supplier_invoice_matches_org_status_idx
  ON finance.supplier_invoice_matches (organization_id, payable_status, match_status);

CREATE TABLE IF NOT EXISTS finance.quickbooks_connections (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES tenants.organizations(id),
  realm_id TEXT NOT NULL,
  environment TEXT NOT NULL DEFAULT 'sandbox' CHECK (environment IN ('sandbox', 'production')),
  encrypted_tokens TEXT NOT NULL,
  connected_by TEXT NOT NULL,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_sync_at TIMESTAMPTZ,
  last_error TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT quickbooks_connections_org_uidx UNIQUE (organization_id)
);

CREATE TABLE IF NOT EXISTS finance.accounting_sync_events (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES tenants.organizations(id),
  entity_type TEXT NOT NULL CHECK (entity_type IN ('customer_invoice', 'customer_payment', 'supplier_bill', 'cogs_journal', 'processing_fee')),
  entity_id INTEGER NOT NULL,
  entity_ref TEXT NOT NULL,
  amount_cents BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'synced', 'error')),
  external_id TEXT,
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TIMESTAMPTZ,
  synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS accounting_sync_events_org_status_idx
  ON finance.accounting_sync_events (organization_id, status, created_at);

ALTER TABLE finance.stone_class_density_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.stone_class_density_overrides FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON finance.stone_class_density_overrides;
CREATE POLICY tenant_isolation_policy ON finance.stone_class_density_overrides
  USING (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
  )
  WITH CHECK (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
  );

ALTER TABLE finance.cost_allocation_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.cost_allocation_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON finance.cost_allocation_settings;
CREATE POLICY tenant_isolation_policy ON finance.cost_allocation_settings
  USING (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
  )
  WITH CHECK (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
  );

ALTER TABLE finance.supplier_invoice_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.supplier_invoice_matches FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON finance.supplier_invoice_matches;
CREATE POLICY tenant_isolation_policy ON finance.supplier_invoice_matches
  USING (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
  )
  WITH CHECK (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
  );

ALTER TABLE finance.quickbooks_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.quickbooks_connections FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON finance.quickbooks_connections;
CREATE POLICY tenant_isolation_policy ON finance.quickbooks_connections
  USING (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
  )
  WITH CHECK (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
  );

ALTER TABLE finance.accounting_sync_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.accounting_sync_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON finance.accounting_sync_events;
CREATE POLICY tenant_isolation_policy ON finance.accounting_sync_events
  USING (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
  )
  WITH CHECK (
    COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
    OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
  );
