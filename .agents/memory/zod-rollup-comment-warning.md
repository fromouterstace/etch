---
name: Zod Rollup comment warnings
description: Maintain the temporary Zod package patch that avoids false-positive Rollup warnings from prose comments.
---

For Zod 4.6.7, two prose comments contain the literal `@__PURE__`, which Rollup misreads as an annotation and reports as a side-effect warning. Keep the package patch limited to those comment strings and preserve executable `/*@__PURE__*/` annotations.

**Why:** The upstream wording correction is not present in the published package version currently used by this project, and suppressing Rollup warnings globally could hide real build issues.

**How to apply:** When upgrading Zod, verify whether the new release includes the wording correction. Remove the local patch and `patchedDependencies` entry once it does; otherwise refresh the narrow patch only if the false-positive warnings remain.
