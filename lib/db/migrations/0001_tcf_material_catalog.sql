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
  created_at timestamp NOT NULL DEFAULT now(),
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
  created_at timestamp NOT NULL DEFAULT now(),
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
  created_at timestamp NOT NULL DEFAULT now(),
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
  created_at timestamp NOT NULL DEFAULT now(),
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
  created_at timestamp NOT NULL DEFAULT now(),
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
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT material_order_codes_code_format_chk
    CHECK (material_order_code ~ '^[A-Z0-9]{12}$'),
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
