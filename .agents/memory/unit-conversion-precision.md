---
name: Unit conversion 4 significant digits
description: Standing rule to use 4 significant digits and canonical 1959 International Yard and Pound Agreement factors for unit conversions
---

Use **4 significant digits** as a hard rule for unit conversions across etch, backed by `tcf.conversion_factors`:
- `LB_TO_KG`: `0.4536` (exact `0.45359237`)
- `KG_TO_LB`: `2.2046` (exact `2.20462262`)
- `FT_TO_M`: `0.3048` (exact `0.30480000`)
- `M_TO_FT`: `3.2808` (exact `3.28083990`)

**Why:** The user stated 4 significant digits is a hard rule for the app based on the 1959 International Yard and Pound Agreement.

**How to apply:** Whenever converting or displaying converted weight/length measurements, use `tcf.conversion_factors` and `roundToSignificantDigits(value, 4)` rather than ad-hoc decimal constants.
