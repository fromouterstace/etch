-- Migration 0005: Separate tenants and users schemas, eliminate nullable organization_id,
-- and enforce composite foreign keys + leading tenant indexes.

CREATE SCHEMA IF NOT EXISTS tenants;
CREATE SCHEMA IF NOT EXISTS users;

-- 1. Move tenant-domain tables from public -> tenants (preserves all rows, sequences, and FKs)
ALTER TABLE IF EXISTS public.organizations SET SCHEMA tenants;
ALTER TABLE IF EXISTS public.organization_memberships SET SCHEMA tenants;
ALTER TABLE IF EXISTS public.organization_invitations SET SCHEMA tenants;
ALTER TABLE IF EXISTS public.organization_usage_events SET SCHEMA tenants;
ALTER TABLE IF EXISTS public.app_settings SET SCHEMA tenants;
ALTER TABLE IF EXISTS public.email_provider_configs SET SCHEMA tenants;
ALTER TABLE IF EXISTS public.deletion_requests SET SCHEMA tenants;

-- 2. Move user-domain & platform-admin tables from public -> users
ALTER TABLE IF EXISTS public.users SET SCHEMA users;
ALTER TABLE IF EXISTS public.system_users SET SCHEMA users;
ALTER TABLE IF EXISTS public.user_activity_events SET SCHEMA users;
ALTER TABLE IF EXISTS public.platform_admin_roles SET SCHEMA users;
ALTER TABLE IF EXISTS public.platform_admin_audit_events SET SCHEMA users;
ALTER TABLE IF EXISTS public.platform_admin_account_controls SET SCHEMA users;
ALTER TABLE IF EXISTS public.platform_admin_account_merges SET SCHEMA users;
ALTER TABLE IF EXISTS public.platform_admin_impersonation_sessions SET SCHEMA users;

-- 3. Create tenant-scoped override tables for feature flags & SEO audits (strictly NOT NULL organization_id)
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

-- 4. Migrate existing tenant-scoped rows out of platform_feature_flags & super_admin_seo_audits
INSERT INTO tenants.tenant_feature_flag_overrides (
  id, organization_id, flag_key, scope_key, enabled, kill_switch, rollout_percent,
  description, created_by, updated_by, created_at, updated_at
)
SELECT
  id, organization_id, flag_key, scope_key, enabled, kill_switch, rollout_percent,
  description, created_by, updated_by, created_at, updated_at
FROM public.platform_feature_flags
WHERE organization_id IS NOT NULL
ON CONFLICT (organization_id, flag_key) DO NOTHING;

DELETE FROM public.platform_feature_flags WHERE organization_id IS NOT NULL;

DROP POLICY IF EXISTS tenant_isolation_policy ON public.platform_feature_flags;
ALTER TABLE public.platform_feature_flags DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_feature_flags DROP CONSTRAINT IF EXISTS platform_feature_flags_scope_check;
ALTER TABLE public.platform_feature_flags DROP COLUMN IF EXISTS organization_id;
ALTER TABLE public.platform_feature_flags ADD CONSTRAINT platform_feature_flags_scope_check CHECK (
  (scope_type = 'global' AND scope_key = 'global' AND user_id IS NULL)
  OR (scope_type = 'user' AND user_id IS NOT NULL)
);
DROP INDEX IF EXISTS public.platform_feature_flags_scope_idx;
CREATE INDEX IF NOT EXISTS platform_feature_flags_scope_idx
  ON public.platform_feature_flags (scope_type, user_id);

INSERT INTO tenants.tenant_seo_audits (
  id, organization_id, target_url, seo_score, aeo_score, geo_score,
  checks_json, recommendations_json, claude_summary, audited_at
)
SELECT
  id, organization_id, target_url, seo_score, aeo_score, geo_score,
  checks_json, recommendations_json, claude_summary, audited_at
FROM public.super_admin_seo_audits
WHERE organization_id IS NOT NULL
ON CONFLICT (id) DO NOTHING;

DELETE FROM public.super_admin_seo_audits WHERE organization_id IS NOT NULL;

DROP INDEX IF EXISTS public.super_admin_seo_audits_org_audited_idx;
ALTER TABLE public.super_admin_seo_audits DROP COLUMN IF EXISTS organization_id;
CREATE INDEX IF NOT EXISTS super_admin_seo_audits_audited_idx
  ON public.super_admin_seo_audits (audited_at);

-- 5. Backfill & enforce NOT NULL on supplier_contacts.organization_id
UPDATE public.supplier_contacts AS c
SET organization_id = s.organization_id
FROM public.suppliers AS s
WHERE c.supplier_id = s.id AND c.organization_id IS NULL;

ALTER TABLE public.supplier_contacts ALTER COLUMN organization_id SET NOT NULL;

-- 6. Composite UNIQUE (organization_id, id) keys on parent tables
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

-- 7. Composite foreign keys (organization_id, <fk>) across tenant boundaries
ALTER TABLE public.supplier_contacts DROP CONSTRAINT IF EXISTS supplier_contacts_org_supplier_fk;
ALTER TABLE public.supplier_contacts
  ADD CONSTRAINT supplier_contacts_org_supplier_fk
  FOREIGN KEY (organization_id, supplier_id)
  REFERENCES public.suppliers (organization_id, id) ON DELETE CASCADE;

ALTER TABLE procurement.procurement_plan_lines DROP CONSTRAINT IF EXISTS procurement_plan_lines_org_plan_fk;
ALTER TABLE procurement.procurement_plan_lines
  ADD CONSTRAINT procurement_plan_lines_org_plan_fk
  FOREIGN KEY (organization_id, plan_id)
  REFERENCES procurement.procurement_plans (organization_id, id);

ALTER TABLE procurement.physical_containers DROP CONSTRAINT IF EXISTS physical_containers_org_order_fk;
ALTER TABLE procurement.physical_containers
  ADD CONSTRAINT physical_containers_org_order_fk
  FOREIGN KEY (organization_id, order_row_id)
  REFERENCES procurement.orders (organization_id, id);

ALTER TABLE procurement.material_orders DROP CONSTRAINT IF EXISTS material_orders_org_physical_container_fk;
ALTER TABLE procurement.material_orders
  ADD CONSTRAINT material_orders_org_physical_container_fk
  FOREIGN KEY (organization_id, physical_container_row_id)
  REFERENCES procurement.physical_containers (organization_id, id);

ALTER TABLE procurement.supplier_invoice_items DROP CONSTRAINT IF EXISTS supplier_invoice_items_org_inv_fk;
ALTER TABLE procurement.supplier_invoice_items
  ADD CONSTRAINT supplier_invoice_items_org_inv_fk
  FOREIGN KEY (organization_id, supplier_invoice_id)
  REFERENCES procurement.supplier_invoices (organization_id, id) ON DELETE CASCADE;

ALTER TABLE inventory.bundles DROP CONSTRAINT IF EXISTS bundles_org_container_fk;
ALTER TABLE inventory.bundles
  ADD CONSTRAINT bundles_org_container_fk
  FOREIGN KEY (organization_id, container_id)
  REFERENCES procurement.containers (organization_id, id);

ALTER TABLE inventory.bundles DROP CONSTRAINT IF EXISTS bundles_org_material_order_fk;
ALTER TABLE inventory.bundles
  ADD CONSTRAINT bundles_org_material_order_fk
  FOREIGN KEY (organization_id, material_order_row_id)
  REFERENCES procurement.material_orders (organization_id, id);

ALTER TABLE inventory.bundles DROP CONSTRAINT IF EXISTS bundles_org_physical_container_fk;
ALTER TABLE inventory.bundles
  ADD CONSTRAINT bundles_org_physical_container_fk
  FOREIGN KEY (organization_id, physical_container_row_id)
  REFERENCES procurement.physical_containers (organization_id, id);

ALTER TABLE inventory.slabs DROP CONSTRAINT IF EXISTS slabs_org_bundle_fk;
ALTER TABLE inventory.slabs
  ADD CONSTRAINT slabs_org_bundle_fk
  FOREIGN KEY (organization_id, bundle_id)
  REFERENCES inventory.bundles (organization_id, id);

ALTER TABLE inventory.slabs DROP CONSTRAINT IF EXISTS slabs_org_container_fk;
ALTER TABLE inventory.slabs
  ADD CONSTRAINT slabs_org_container_fk
  FOREIGN KEY (organization_id, container_id)
  REFERENCES procurement.containers (organization_id, id);

ALTER TABLE inventory.slabs DROP CONSTRAINT IF EXISTS slabs_org_active_quote_fk;
ALTER TABLE inventory.slabs
  ADD CONSTRAINT slabs_org_active_quote_fk
  FOREIGN KEY (organization_id, active_quote_id)
  REFERENCES sales.sales_quotes (organization_id, id);

ALTER TABLE inventory.bundle_photos DROP CONSTRAINT IF EXISTS bundle_photos_org_bundle_fk;
ALTER TABLE inventory.bundle_photos
  ADD CONSTRAINT bundle_photos_org_bundle_fk
  FOREIGN KEY (organization_id, bundle_id)
  REFERENCES inventory.bundles (organization_id, id) ON DELETE CASCADE;

ALTER TABLE finance.slab_cost_ledger DROP CONSTRAINT IF EXISTS slab_cost_ledger_org_slab_fk;
ALTER TABLE finance.slab_cost_ledger
  ADD CONSTRAINT slab_cost_ledger_org_slab_fk
  FOREIGN KEY (organization_id, slab_id)
  REFERENCES inventory.slabs (organization_id, id) ON DELETE CASCADE;

ALTER TABLE sales.sales_quotes DROP CONSTRAINT IF EXISTS sales_quotes_org_client_fk;
ALTER TABLE sales.sales_quotes
  ADD CONSTRAINT sales_quotes_org_client_fk
  FOREIGN KEY (organization_id, client_id)
  REFERENCES community.clients (organization_id, id);

ALTER TABLE sales.quote_line_items DROP CONSTRAINT IF EXISTS quote_line_items_org_quote_fk;
ALTER TABLE sales.quote_line_items
  ADD CONSTRAINT quote_line_items_org_quote_fk
  FOREIGN KEY (organization_id, quote_id)
  REFERENCES sales.sales_quotes (organization_id, id) ON DELETE CASCADE;

ALTER TABLE sales.quote_line_items DROP CONSTRAINT IF EXISTS quote_line_items_org_slab_fk;
ALTER TABLE sales.quote_line_items
  ADD CONSTRAINT quote_line_items_org_slab_fk
  FOREIGN KEY (organization_id, slab_id)
  REFERENCES inventory.slabs (organization_id, id);

ALTER TABLE sales.sales_invoices DROP CONSTRAINT IF EXISTS sales_invoices_org_source_quote_fk;
ALTER TABLE sales.sales_invoices
  ADD CONSTRAINT sales_invoices_org_source_quote_fk
  FOREIGN KEY (organization_id, source_quote_id)
  REFERENCES sales.sales_quotes (organization_id, id) ON DELETE RESTRICT;

ALTER TABLE sales.sales_invoices DROP CONSTRAINT IF EXISTS sales_invoices_org_client_fk;
ALTER TABLE sales.sales_invoices
  ADD CONSTRAINT sales_invoices_org_client_fk
  FOREIGN KEY (organization_id, client_id)
  REFERENCES community.clients (organization_id, id);

ALTER TABLE sales.sales_invoice_items DROP CONSTRAINT IF EXISTS sales_invoice_items_org_invoice_fk;
ALTER TABLE sales.sales_invoice_items
  ADD CONSTRAINT sales_invoice_items_org_invoice_fk
  FOREIGN KEY (organization_id, invoice_id)
  REFERENCES sales.sales_invoices (organization_id, id) ON DELETE CASCADE;

ALTER TABLE sales.sales_invoice_items DROP CONSTRAINT IF EXISTS sales_invoice_items_org_slab_fk;
ALTER TABLE sales.sales_invoice_items
  ADD CONSTRAINT sales_invoice_items_org_slab_fk
  FOREIGN KEY (organization_id, slab_id)
  REFERENCES inventory.slabs (organization_id, id);

-- 8. Leading (organization_id, ...) indexes on hot lookup paths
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
