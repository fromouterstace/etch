-- Migration 0015: Create global, zero-duplicate QBR Foundational Standards tables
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
