-- Migration 0014: Create global, zero-duplicate tcf.conversion_factors table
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
