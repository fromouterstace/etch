# etch Testing Canon

Distilled standards for writing meaningful, fast, deterministic tests across the etch workspace.

## Core Principles

1. **Test intent -> business truth** — Name each test after the business rule it proves (one sentence). Prefer user-visible outcomes and domain invariants over implementation details.
2. **Arrange-Act-Assert with invariants** — Use minimal, canonical etch fixtures (valid QBR strings like `126.3.THRQTETAJPOL.2.1`, realistic container/invoice IDs like `FCIU 638409-5` / `TH-0236/25`). Assert both the outcome and the invariants (SSOT preserved, deterministic IDs, no orphan rows, Den/warehouse parity).
3. **FAST & reliable** — Fast, Autonomous, Stable/Deterministic, Traceable. Zero network calls in unit tests; always pass seeded dates/clocks instead of relying on wall-clock time.
4. **Risk-weighted pyramid** — Many pure unit tests -> fewer integration/contract tests -> focused smoke checks. Test the high-risk paths first, and keep a traceability map from each domain invariant to at least one direct test or gate.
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
- [ ] <= 1 mock/stub per external edge (prefer none)
- [ ] Minimal canonical fixture (one item focus)
- [ ] Zero I/O in unit tests
- [ ] Seeded clock / deterministic inputs
- [ ] Deterministic IDs round-trip where applicable
- [ ] Failure messages state which business rule broke and why

## Mandatory etch Invariants Under Test

Every invariant below must have at least one direct test or gate mapped in `docs/test-coverage-audit.md`. Each individual test should assert only the business rule it names and the invariants relevant to that flow; do not copy the full checklist into unrelated tests.

1. **No Orphaned Active Parents:** Zero active (`status = 1`) bundles with `0` active slabs.
2. **Warehouse / Den Parity:** Every active slab satisfies `whId === Number(denCode.split(".")[0])`.
3. **Site Count Completeness:** `OTW (0) + HOU (1) + TCF (2, including intake 2.0.0-2.0.2) + SOLD (3) === Total Slabs`.
4. **Canonical Document IDs:** `supplierInvoiceRef` (`<CONTAINER>_<ORD>.<N>.<SUP>`) and `supplierPackingListRef` (`<CONTAINER>_<ORD>.<N+1>.<SUP>`) are deterministic and non-null for ingested orders.
5. **Packing-List Last-Page-Up Mapping, Exact Slab Parity & Revalidation Determinism:** Packing lists are always read from the last page up (descending `rowNumber`), matching crates by slab count when uneven and persisting all 13 exact per-slab fields (`slab_no`, `slab_width`, `slab_height`, `slab_cm`, `slab_sqft`, `slab_sqm`, `slab_quantity`, `bundle_code`, `slab_net_kg`, `slab_gross_kg`, `block_code`, `slab_cost_basis`, `slab_set_retail_price`, canonical anchor `126.1.THRQTEBELPOL.1.2` -> `slab_no 09` / `169460TH` / `130.31 x 76.38 in` / `3.0 cm` / `69.10 sf` / `6.42 m²` / `520.89 / 533.87 kg`). Revalidating regrouped `slabItems` sorted by `rowNumber` produces an identical `hashJson` to initial ingestion.
6. **Den Resolution Canon:** Stages `7..18` resolve deterministically to `1.0.2`, `1.(1-N).(0-M)`, `1.0.4/1.0.5/1.0.6.<bundle_ID>`, `2.0.0`, `2.(1-N).(0-M)`, `2.0.4.<quote>`, `2.0.5.<invoice>`, and `2.0.6`.
7. **Tenant Isolation & Composite Uniques:** Zero cross-tenant leakage across operational routes; PostgreSQL RLS is enabled and forced on all `TENANT_RLS_TABLES`, fails closed without a tenant context, and keeps concurrent request tenant settings isolated; identical supplier codes or clients are permitted independently across organizations.
8. **Multi-Org Switching Security:** `POST /api/auth/switch-organization` returns HTTP `403` for non-member organizations, and suspended organizations lose operational access.
9. **Usage Quotas & Trial Expiration:** Seat, slab, and monthly AI-ingest limits plus expired trials return HTTP `402` with structured codes while keeping reads and `/api/billing/*` open.
10. **Super-Admin Guard & Analytics:** Non-super-admins receive HTTP `403` on `/api/super-admin/*`; DAU/WAU/MAU, abandoned carts, and SEO/AEO/GEO scoring are deterministic under seeded clocks.
11. **Yearly Order Ordinals & Material Order IDs:** `N-one = <orderSeqInYear><YY>` increments yearly (`126 -> 226 -> 1026`), `material_order_id = <N-one>.<N-two>.<material_order_code>`, and procurement mutations enforce `organization_id` isolation.
12. **Tenant Reporting Accuracy & Isolation:** `/api/reporting/overview` and `/api/reporting/export` aggregate only active records for the authenticated organization with dynamic facility labels; open quotes drive pipeline, invoice snapshots drive finalized-sale values, and paid payment-ledger rows drive collected revenue.
13. **Physical Order Parentage:** Every newly-created material order links to a same-tenant `procurement.orders` parent; child bundles inherit that parent order ID.
14. **Supplier Contact Ownership:** Every supplier contact carries the same `organization_id` as its parent supplier, including legacy rows backfilled before RLS policies are forced.
15. **Paid Invoice Refund Window:** Only fully paid invoice inventory in Den `3.0.0` with an elapsed, non-null snapshotted refund window moves automatically to `3.0.1`; the transition closes the invoice and quote and writes Movement Memos, while a no-refund window remains manual.
16. **Real Operational Metrics & Zero Test-Data Leakage:** Automated tests must always clean up their `user_activity_events`, `platform_admin_audit_events`, and `test-org-*` records so DAU/WAU/MAU, signups, and audit logs never report synthetic data; `smoke` fails if any leaked test rows remain in dev Postgres.
17. **Master-Admin Operations, Pricing & Incomplete-Signup Attribution:** `/api/super-admin/operations/*` routes require authentication, platform-admin role, trusted RLS context, and a required reason; mutations (feature flags, quota/rate-limit overrides, announcements, Stripe pricing updates, safe job retries) require `master_admin`; incomplete signups expose founder name and email.
18. **Dedicated Identity Schemas, Non-Null Tenant Columns & Composite Foreign Keys:** `tenants.*` and `users.*` house tenant and user identity tables; zero nullable `organization_id` columns may exist anywhere in PostgreSQL (`canon-check`, `smoke`, and contract tests all enforce this); and composite `(organization_id, <fk>)` foreign keys must reject cross-tenant parent references even outside RLS.
19. **Reports Schema `security_invoker` Views & Saved Reports:** All five views in the `reports` schema must declare `security_invoker = true` in PostgreSQL catalog metadata so RLS is never bypassed, and `reports.saved_reports` must enforce forced RLS and cross-tenant isolation.
20. **Finance COGS, Landed Cost & Area-Proportional Remnants:** Landed-cost allocations across slabs and remnant cost splits must conserve exact integer cents (zero cent drift), append immutable cost layers/COGS/variance entries with currency, and enforce forced RLS and composite tenant FKs.
21. **Client Ship To Contacts:** Name, company, email, and phone are required; address may be omitted; a supplied client must be active and belong to the selected tenant. Invalid or cross-tenant client IDs must not create unlinked contacts.
22. **Tenant-Local Sales Quote IDs:** Quote ID calendar dates use the tenant's configured IANA timezone, not server or browser time.
23. **Open Sales Draft Cleanup:** Leaving the quote builder requests cancellation; cancellation marks the draft inactive and releases every held slab to its original bay with Movement Memo history. Browser page-exit cleanup must have an interaction-level regression test.
24. **Invoice Flow, Edit History & Payments:** The builder requires Client -> Quote -> Confirm Ship To -> Slabs -> Finalize. Quote and unpaid-invoice amount/slab edits require a reason and immutable audit history; payment flows must reject overpayment, prevent cash while hosted checkout is pending, and cap externally-issued refunds to collected funds.
25. **Browser Session & Connection Boundaries:** Unapproved cross-origin requests are rejected, cookie-authenticated writes require a CSRF token, login rotates the session, and production framing is self-only.
26. **Build & Supply-Chain Safety:** All routes load at startup, externalized server packages are direct dependencies, the public web build ships no source maps, and packages come only from the registry after the minimum release age.
27. **Accountable Monitor Logs:** Monitor console entries name each event and its initiator, with emails and credentials removed.

## Commands & Validation Gates

- `pnpm run canon-check` — automated secret hygiene, test focus/skip, tenant gate, schema-to-RLS coverage, startup fail-closed, and dynamic facility/prompt guardrail check
- `pnpm run lint` — ESLint rules for JavaScript/TypeScript, including complexity limits
- `pnpm run typecheck` — full workspace TypeScript project check
- `pnpm run test` — unit and API contract test suite (`node:test` + `tsx`) plus web screen tests (`*.ui.test.tsx`, Vitest + jsdom)
- `pnpm run smoke` — live API (`8080`), Web (`25843`), and PostgreSQL SSOT + forced-RLS invariant smoke check
- `pnpm run build` — production build check for API server and web app
- `pnpm run check` — runs all six gates in sequence (`canon-check`, `lint`, `typecheck`, `test`, `smoke`, `build`)

The Replit Project workflow must run the same six named gates. The API contract suite also discovers registered Express operations, verifies session-protected routes reject unauthenticated requests, and checks that OpenAPI operations are mounted; public and token/webhook routes are explicit exceptions. `canon-check` keeps the invariant matrix, referenced test files, and gate list synchronized.
