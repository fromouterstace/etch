# etch / NQT Testing Canon

Distilled standards for writing meaningful, fast, deterministic tests across the etch (NaturalQuoteTracker) workspace.

## Core Principles

1. **Test intent -> business truth** — Name each test after the business rule it proves (one sentence). Prefer user-visible outcomes and domain invariants over implementation details.
2. **Arrange-Act-Assert with invariants** — Use minimal, canonical NQT fixtures (valid QBR strings like `126.3.THRQTETAJPOL.2.1`, realistic container/invoice IDs like `FCIU 638409-5` / `TH-0236/25`). Assert both the outcome and the invariants (SSOT preserved, deterministic IDs, no orphan rows, Den/warehouse parity).
3. **FAST & reliable** — Fast, Autonomous, Stable/Deterministic, Traceable. Zero network calls in unit tests; always pass seeded dates/clocks instead of relying on wall-clock time.
4. **Risk-weighted pyramid** — Many pure unit tests -> fewer integration/contract tests -> focused smoke checks. Test the high-risk paths first.
5. **Regression harness** — Every production bug gets a failing regression test first and stays in the suite permanently.

## Size & Single-Issue Guardrails

| Layer | Max size | Act steps | Assertions | I/O |
| --- | --- | --- | --- | --- |
| Unit test | <= 50 lines | 1 | <= 3 (1 rule + invariants) | None (pure logic) |
| Integration / Contract test | <= 120-150 lines | 1 boundary flow | Outcome + SSOT/contract invariants | Local DB / in-process app |
| Smoke / E2E | <= 200 lines | Focused scenario | User-visible / endpoint health + invariants | Live local services |

### Quick Checklist
- [ ] One act per test (split if a test name needs "and")
- [ ] <= 3 assertions expressing one business rule + invariants
- [ ] Minimal canonical fixture (one item focus)
- [ ] Zero I/O in unit tests
- [ ] Seeded clock / deterministic inputs
- [ ] Failure messages state which business rule broke and why

## Commands & Validation Gates

- `pnpm run typecheck` — full workspace TypeScript project check
- `pnpm run test` — unit and API contract test suite (`node:test` + `tsx`)
- `pnpm run smoke` — live API (`8080`) and Web (`25843`) health + SSOT invariant smoke check
- `pnpm run build` — production build check for API server and web app
