---
name: Testing Canon
description: Project-wide test design, size, and single-issue guardrails for etch / NQT
---

Follow the etch / NQT Testing Canon in docs/testing-canon.md whenever adding or updating tests:
- Name each test after the business rule it proves; keep failure messages explicit about which rule broke and why.
- Unit tests: <=50 lines, 1 act step, <=3 assertions (outcome + invariants), zero I/O, seeded clocks, canonical NQT fixtures (valid QBR strings, realistic container/invoice IDs).
- Integration/contract tests: <=120-150 lines, 1 boundary behavior, assert both result and SSOT/Den invariants (no orphan rows, deterministic IDs, whId/denCode parity).
- Every production bug gets a permanent regression test.
- Never use synthetic accounts, organizations, or tenant records in tests; use canonical fixtures only. Keep testing unit-only and do not write to approved development tenants.

**Why:** The user explicitly set a canonical-only testing rule and prohibited writes to approved development tenants.
**How to apply:** Apply to every new test and do not run database-backed test workflows against approved tenants unless the user changes this rule.
