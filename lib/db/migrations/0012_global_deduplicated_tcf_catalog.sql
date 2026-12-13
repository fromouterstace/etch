-- Migration 0012: Make the 5 universal TCF catalog reference tables global and zero-duplicate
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
