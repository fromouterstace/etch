-- Migration 0013: Create global, zero-duplicate tcf.user_roles catalog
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
