---
name: Testing Canon
description: Project-wide test design, size, and single-issue guardrails for etch / NQT
---

Follow the etch / NQT Testing Canon in docs/testing-canon.md whenever adding or updating tests:
- Name each test after the business rule it proves; keep failure messages explicit about which rule broke and why.
- Unit tests: <=50 lines, 1 act step, <=3 assertions (outcome + invariants), zero I/O, seeded clocks, canonical NQT fixtures (valid QBR strings, realistic container/invoice IDs).
- Integration/contract tests: <=120-150 lines, 1 boundary behavior, assert both result and SSOT/Den invariants (no orphan rows, deterministic IDs, whId/denCode parity).
- Every production bug gets a permanent regression test.

**Why:** User explicitly provided and requested this testing standard for etch / NQT.
**How to apply:** Apply to every new unit, integration/contract, or smoke test added in this project.
