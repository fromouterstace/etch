export const CANONICAL_SIGNIFICANT_DIGITS = 4 as const;

export const CANONICAL_CONVERSION_FACTORS = {
  LB_TO_KG: 0.4536,
  KG_TO_LB: 2.2046,
  FT_TO_M: 0.3048,
  M_TO_FT: 3.2808,
} as const;

export type ConversionFactorCode = keyof typeof CANONICAL_CONVERSION_FACTORS;

/**
 * Rounds a finite number to the app's hard-rule significant digits (default: 4).
 */
export function roundToSignificantDigits(
  value: number,
  significantDigits: number = CANONICAL_SIGNIFICANT_DIGITS,
): number {
  if (!Number.isFinite(value)) {
    throw new Error("Value must be finite.");
  }
  if (!Number.isInteger(significantDigits) || significantDigits <= 0) {
    throw new Error("significantDigits must be a positive integer.");
  }
  if (value === 0) return 0;
  return Number(value.toPrecision(significantDigits));
}

/**
 * Applies a canonical conversion factor and rounds the result to 4 significant digits.
 */
export function convertMeasurement(value: number, factorCode: ConversionFactorCode): number {
  if (!Number.isFinite(value)) {
    throw new Error("Measurement value must be finite.");
  }
  return roundToSignificantDigits(value * CANONICAL_CONVERSION_FACTORS[factorCode], CANONICAL_SIGNIFICANT_DIGITS);
}
