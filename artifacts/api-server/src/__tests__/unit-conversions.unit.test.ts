import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CANONICAL_CONVERSION_FACTORS,
  CANONICAL_SIGNIFICANT_DIGITS,
  convertMeasurement,
  roundToSignificantDigits,
} from "../lib/unit-conversions.js";

describe("Unit Conversions — 4 Significant Digits Hard Rule", () => {
  it("enforces 4 significant digits as the canonical rounding rule", () => {
    assert.equal(CANONICAL_SIGNIFICANT_DIGITS, 4);
    assert.equal(roundToSignificantDigits(68.0388555), 68.04);
    assert.equal(roundToSignificantDigits(1.8288), 1.829);
    assert.equal(roundToSignificantDigits(0), 0);
  });

  it("converts pounds/kilograms and feet/meters using the 1959 agreement factors", () => {
    assert.equal(CANONICAL_CONVERSION_FACTORS.LB_TO_KG, 0.4536);
    assert.equal(CANONICAL_CONVERSION_FACTORS.KG_TO_LB, 2.2046);
    assert.equal(CANONICAL_CONVERSION_FACTORS.FT_TO_M, 0.3048);
    assert.equal(CANONICAL_CONVERSION_FACTORS.M_TO_FT, 3.2808);
    assert.equal(convertMeasurement(150, "LB_TO_KG"), 68.04);
    assert.equal(convertMeasurement(6, "FT_TO_M"), 1.829);
    assert.equal(convertMeasurement(1, "KG_TO_LB"), 2.205);
    assert.equal(convertMeasurement(1, "M_TO_FT"), 3.281);
  });
});
