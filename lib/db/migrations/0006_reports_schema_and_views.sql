-- Migration 0006: Create reports schema with security_invoker views and saved_reports table.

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
