BEGIN;

CREATE TABLE procurement.physical_containers (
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
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT physical_containers_id_format_chk CHECK (container_id ~ '^[A-Z]{4}[0-9]{7}$'),
  CONSTRAINT physical_containers_status_chk CHECK (status IN (-1, 1))
);
CREATE UNIQUE INDEX physical_containers_org_container_uidx
  ON procurement.physical_containers (organization_id, container_id);
CREATE INDEX physical_containers_order_row_idx
  ON procurement.physical_containers (organization_id, order_row_id);

CREATE TABLE procurement.material_orders (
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
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT material_orders_org_material_order_code_fk
    FOREIGN KEY (organization_id, material_order_code)
    REFERENCES tcf.material_order_codes (organization_id, material_order_code),
  CONSTRAINT material_orders_id_format_chk
    CHECK (material_order_id ~ '^[0-9]+\.[0-9]+\.[A-Z0-9]{12}$'),
  CONSTRAINT material_orders_counts_chk CHECK (bundle_count >= 0 AND slab_count >= 0),
  CONSTRAINT material_orders_status_chk CHECK (status IN (-1, 1))
);
CREATE UNIQUE INDEX material_orders_org_business_id_uidx
  ON procurement.material_orders (organization_id, material_order_id);
CREATE UNIQUE INDEX material_orders_org_legacy_row_uidx
  ON procurement.material_orders (organization_id, legacy_container_row_id);
CREATE INDEX material_orders_container_row_idx
  ON procurement.material_orders (organization_id, physical_container_row_id);

ALTER TABLE procurement.supplier_invoice_items
  RENAME COLUMN material_order_row_id TO legacy_material_order_row_id;
ALTER TABLE procurement.supplier_invoice_items
  ADD COLUMN material_order_row_id integer REFERENCES procurement.material_orders(id);
CREATE INDEX supplier_invoice_items_material_order_row_idx
  ON procurement.supplier_invoice_items (organization_id, material_order_row_id);

ALTER TABLE inventory.bundles
  ADD COLUMN material_order_row_id integer REFERENCES procurement.material_orders(id),
  ADD COLUMN physical_container_row_id integer REFERENCES procurement.physical_containers(id);
CREATE INDEX bundles_material_order_row_idx
  ON inventory.bundles (organization_id, material_order_row_id);
CREATE INDEX bundles_physical_container_row_idx
  ON inventory.bundles (organization_id, physical_container_row_id);

ALTER TABLE inventory.slabs
  ADD COLUMN material_order_row_id integer REFERENCES procurement.material_orders(id),
  ADD COLUMN physical_container_row_id integer REFERENCES procurement.physical_containers(id);
CREATE INDEX slabs_material_order_row_idx
  ON inventory.slabs (organization_id, material_order_row_id);
CREATE INDEX slabs_physical_container_row_idx
  ON inventory.slabs (organization_id, physical_container_row_id);

INSERT INTO procurement.physical_containers (
  organization_id,
  order_row_id,
  supplier_invoice_id,
  container_id,
  vendor_invoice_number,
  eta_date,
  den_code,
  movement_stage,
  status,
  created_at
)
SELECT
  c.organization_id,
  min(c.order_id),
  min(c.supplier_invoice_id),
  regexp_replace(regexp_replace(upper(c.container_number), '-[0-9]+$', ''), '[^A-Z0-9]', '', 'g'),
  min(c.vendor_invoice_number),
  min(c.eta_date),
  min(c.den_code),
  min(c.movement_stage),
  max(c.status),
  min(c.created_at)
FROM procurement.containers c
GROUP BY
  c.organization_id,
  regexp_replace(regexp_replace(upper(c.container_number), '-[0-9]+$', ''), '[^A-Z0-9]', '', 'g')
ON CONFLICT (organization_id, container_id) DO NOTHING;

INSERT INTO procurement.material_orders (
  organization_id,
  order_row_id,
  physical_container_row_id,
  supplier_invoice_id,
  material_order_id,
  material_order_code,
  bundle_count,
  slab_count,
  status,
  legacy_container_row_id,
  created_at
)
SELECT
  c.organization_id,
  c.order_id,
  pc.id,
  c.supplier_invoice_id,
  c.qbr_container_id,
  b.birthstone_code,
  (SELECT count(*)::integer
   FROM inventory.bundles bundle
   WHERE bundle.organization_id = c.organization_id AND bundle.container_id = c.id),
  (SELECT count(*)::integer
   FROM inventory.slabs slab
   WHERE slab.organization_id = c.organization_id AND slab.container_id = c.id),
  c.status,
  c.id,
  c.created_at
FROM procurement.containers c
JOIN public.birthstones b
  ON b.id = c.birthstone_id AND b.organization_id = c.organization_id
JOIN procurement.physical_containers pc
  ON pc.organization_id = c.organization_id
 AND pc.container_id = regexp_replace(regexp_replace(upper(c.container_number), '-[0-9]+$', ''), '[^A-Z0-9]', '', 'g')
ON CONFLICT (organization_id, legacy_container_row_id) DO NOTHING;

UPDATE inventory.bundles bundle
SET material_order_row_id = material.id,
    physical_container_row_id = material.physical_container_row_id
FROM procurement.material_orders material
WHERE material.organization_id = bundle.organization_id
  AND material.legacy_container_row_id = bundle.container_id;

UPDATE inventory.slabs slab
SET material_order_row_id = material.id,
    physical_container_row_id = material.physical_container_row_id
FROM procurement.material_orders material
WHERE material.organization_id = slab.organization_id
  AND material.legacy_container_row_id = slab.container_id;

UPDATE procurement.supplier_invoice_items item
SET material_order_row_id = material.id
FROM procurement.material_orders material
WHERE material.organization_id = item.organization_id
  AND material.legacy_container_row_id = item.legacy_material_order_row_id;

COMMIT;
