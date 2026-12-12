INSERT INTO tcf.stone_suppliers (
  organization_id,
  stone_supplier_id,
  name,
  description,
  country,
  contact_name,
  contact_email,
  contact_phone
)
SELECT
  organization_id,
  supplier_code,
  name,
  coalesce(notes, ''),
  country,
  contact_name,
  contact_email,
  contact_phone
FROM public.suppliers
ON CONFLICT (organization_id, stone_supplier_id) DO NOTHING;

INSERT INTO tcf.stone_suppliers (organization_id, stone_supplier_id, name)
SELECT DISTINCT
  b.organization_id,
  upper(b.supplier_id),
  b.supplier_name
FROM public.birthstones b
WHERE NOT EXISTS (
  SELECT 1
  FROM tcf.stone_suppliers s
  WHERE s.organization_id = b.organization_id
    AND s.stone_supplier_id = upper(b.supplier_id)
)
ON CONFLICT (organization_id, stone_supplier_id) DO NOTHING;

INSERT INTO tcf.stone_classes (organization_id, stone_class_id, name)
SELECT organization_id, upper(stone_class_id), min(stone_class_name)
FROM public.birthstones
GROUP BY organization_id, upper(stone_class_id)
ON CONFLICT (organization_id, stone_class_id) DO NOTHING;

INSERT INTO tcf.stone_species (organization_id, stone_species_id, stone_class_id, name)
SELECT organization_id, upper(stone_species_id), upper(stone_class_id), min(stone_species_name)
FROM public.birthstones
GROUP BY organization_id, upper(stone_species_id), upper(stone_class_id)
ON CONFLICT (organization_id, stone_species_id) DO NOTHING;

INSERT INTO tcf.stone_finishes (organization_id, stone_finish_id, name)
SELECT organization_id, upper(stone_finish_id), min(stone_finish_name)
FROM public.birthstones
GROUP BY organization_id, upper(stone_finish_id)
ON CONFLICT (organization_id, stone_finish_id) DO NOTHING;

WITH components AS (
  SELECT
    organization_id,
    upper(stone_class_id) AS stone_class_id,
    upper(stone_species_id) AS stone_species_id,
    upper(stone_finish_id) AS stone_finish_id,
    stone_species_name,
    stone_finish_name
  FROM public.birthstones
)
INSERT INTO tcf.material_codes (
  organization_id,
  material_code,
  stone_class_id,
  stone_species_id,
  stone_finish_id,
  name
)
SELECT
  organization_id,
  stone_class_id || stone_species_id || stone_finish_id,
  stone_class_id,
  stone_species_id,
  stone_finish_id,
  min(stone_species_name || ' ' || stone_finish_name)
FROM components
GROUP BY
  organization_id,
  stone_class_id,
  stone_species_id,
  stone_finish_id
ON CONFLICT (organization_id, material_code) DO NOTHING;

WITH components AS (
  SELECT
    organization_id,
    upper(supplier_id) AS stone_supplier_id,
    upper(stone_class_id) || upper(stone_species_id) || upper(stone_finish_id) AS material_code,
    upper(stone_class_id) AS stone_class_id,
    upper(stone_species_id) AS stone_species_id,
    upper(stone_finish_id) AS stone_finish_id,
    default_price_per_sq_ft
  FROM public.birthstones
)
INSERT INTO tcf.material_order_codes (
  organization_id,
  material_order_code,
  stone_supplier_id,
  material_code,
  default_price_per_sq_ft
)
SELECT
  organization_id,
  stone_supplier_id || material_code,
  stone_supplier_id,
  material_code,
  max(default_price_per_sq_ft)
FROM components
GROUP BY
  organization_id,
  stone_supplier_id,
  material_code
ON CONFLICT (organization_id, material_order_code) DO NOTHING;
