# App Test and Canon Coverage Audit

This map connects the 27 mandatory rules in `docs/testing-canon.md` to current automated evidence. “Covered” means a focused test or gate exists for the core rule; it does not claim exhaustive combinations or live-provider testing. “Partial” identifies a specific boundary that still lacks direct verification.

At this audit snapshot, Express registers 220 unique API method/path operations. The runtime route test checks all 201 session-protected operations, with 19 explicit public, mobile-token, or webhook exceptions. The same test verifies all 110 operations declared in `openapi.yaml` are mounted, enforces exact alignment between OpenAPI `security` declarations (`sessionCookie` / `bearerAuth` vs. `security: []`) and runtime auth rules, and requires every remaining runtime route to match an explicit exclusion policy.

## Canon-to-Test Traceability

| # | Rule | Current evidence | Status |
| --- | --- | --- | --- |
| 1 | No active parent without active children | `api-contract.test.ts`, `inventory-rollups.test.ts`, `canon-check`, `smoke` | Covered |
| 2 | Warehouse ID matches the leading Den segment | `api-contract.test.ts`, `nqt-boundaries.test.ts`, `smoke` | Covered |
| 3 | OTW + Site 1 + Site 2 intake/storefront + SOLD equals total slabs | `inventory-rollups.test.ts`, `smoke` | Covered |
| 4 | Supplier invoice and packing-list IDs are deterministic and paired | `procurement.test.ts`, `slab-packing-list-contract.test.ts`, `canon-check` | Covered |
| 5 | Packing-list ordering, exact slab mapping, and commit revalidation | `packing-list-validation.test.ts`, `slab-packing-list-contract.test.ts`, `bundle-confirm.test.ts`, `canon-check` | Covered |
| 6 | Den stage-to-location mapping is deterministic | `nqt-standards.test.ts`, `nqt-boundaries.test.ts`, `smoke` | Covered |
| 7 | Tenant isolation, RLS, composite constraints, and session route protection | `tenant-isolation.test.ts`, `rls-and-composite-uniques.test.ts`, `rls-context.test.ts`, `tenant-secondary-ssot.test.ts`, `api-route-auth.test.ts`, `smoke` | Covered |
| 8 | Organization switching checks active membership and suspension | `multi-org-switcher.test.ts`, `tenant-membership-guardrails.test.ts`, `smoke` | Covered |
| 9 | Quotas and expired-trial write restrictions | `usage-quotas.test.ts`, `saas-unit-boundaries.test.ts`, `smoke` | Covered |
| 10 | Super-admin access and deterministic operational metrics | `super-admin.test.ts`, `platform-operations.test.ts`, `platform-account-support.test.ts` | Covered |
| 11 | Per-supplier yearly order ordinals and material-order IDs | `procurement.test.ts`, `organization-identity.test.ts`, `nqt-standards.test.ts` | Covered |
| 12 | Tenant-scoped reporting uses the correct sales/payment sources | `reporting.test.ts`, `reporting-api.test.ts`, `reports-schema.test.ts`, `smoke` | Covered |
| 13 | Material orders and child bundles retain physical-order parentage | `procurement.test.ts`, `container-plan-api.test.ts`, `api-contract.test.ts` | Covered |
| 14 | Supplier contacts inherit their parent supplier's tenant | `tenant-secondary-ssot.test.ts`, `tenant-isolation.test.ts` | Covered |
| 15 | Paid-invoice refund-window transition and inventory closure | `refund-window-transitions.test.ts`, `sales-invoicing.test.ts` | Covered |
| 16 | Test activity and audit records do not pollute operational metrics | `security-and-db-contracts.test.ts`, `smoke` | Covered |
| 17 | Master-admin routes enforce role, trusted context, reasons, and mutation limits | `platform-operations.test.ts`, `super-admin.test.ts`, `platform-account-support.test.ts`, `smoke` | Covered |
| 18 | Identity schemas, non-null tenant columns, and composite tenant FKs | `organization-identity.test.ts`, `rls-and-composite-uniques.test.ts`, `canon-check`, `smoke` | Covered |
| 19 | Reports views use `security_invoker`; saved reports enforce RLS | `reports-schema.test.ts`, `reporting-api.test.ts`, `canon-check`, `smoke` | Covered |
| 20 | COGS, landed-cost allocations, and remnants conserve cents and tenant ownership | `finance-cogs.test.ts`, `finance-cogs.unit.test.ts`, `finance-costing.test.ts`, `line-item-costing.unit.test.ts`, `order-cost-basis.test.ts`, `order-cost-basis-api.test.ts` | Covered |
| 21 | Ship To required fields, optional address, and same-tenant client ownership | `ship-to-contact-contract.test.ts`, `clients-api.test.ts`, `api-route-auth.test.ts`, `smoke`, Stagehand browser verification (`/clients` expanded row) | Covered |
| 22 | Sales quote IDs use tenant-local dates | `quotes-settings-api.test.ts`, `nqt-standards.test.ts` | Covered |
| 23 | Leaving the builder cancels the draft and releases held slabs | `quotes-settings-api.test.ts` (held-slab release + Movement Memo on `/cancel-draft`), `quote-draft-exit.test.ts` (`pagehide`/unmount `keepalive` cleanup) | Covered for API & exit controller; live browser `pagehide` not covered |
| 24 | Invoice step order, edit audit, and payment/refund protections | `sales-invoicing.test.ts`, `rls-and-composite-uniques.test.ts`, `payment-providers.test.ts`, `quotes-settings-api.test.ts`, Stagehand browser verification (`/sales-invoicing`, `/quotes/521`) | Covered |
| 25 | Cross-origin, CSRF, session rotation, and framing boundaries | `session-security.test.ts`, `network-boundaries.test.ts`, `security-and-db-contracts.test.ts`, `social-oauth.test.ts`, `api-route-auth.test.ts`, `canon-check`, `smoke` | Covered for Google web login, expiry, and logout; other providers share the cookie code but are not exercised |
| 26 | Startup route loading, direct externals, no web source maps, registry-only packages | `api-route-auth.test.ts`, `canon-check` | Covered |
| 27 | Monitor logs name events and initiators, redacted | `monitor-event-log.test.ts`, `monitor-initiator.test.ts`, `canon-check` | Covered |

## Domain Canon Traceability

Evidence was located by test names and targeted searches; it is not a line-by-line review of every clause. “Partial” and “Not covered” name what is still open.

| Domain canon rule | Evidence | Status |
| --- | --- | --- |
| §1 Identifier formats | `nqt-standards.test.ts`, `nqt-boundaries.test.ts`, `sales-quote-builder.test.ts` | Covered |
| §2 Den taxonomy and procurement milestones | `nqt-standards.test.ts`, `container-plan-api.test.ts`, `canon-check` | Covered |
| §3 Den drawer layouts and page actions | `warehouse-drawer.ui.test.tsx`, `warehouse-grid.test.ts` | Partial: Dens `1.0.0`, `1.0.1`, `1.0.2`, `2.0.0`, `2.0.2` are tested; physical bays, sales-order Dens, `2.0.1` confirmation, and quote and invoice screens are not |
| §3 Quote and invoice flows, public showroom | `sales-quote-builder.test.ts`, `sales-invoicing.test.ts`, `public-inventory.test.ts`, `smoke` | Covered at the API |
| §3 Signed payment webhooks and tenant email | `billing-email-webhooks.test.ts`, `payment-webhook-reconcile.test.ts`, `tenant-email-delivery.test.ts` | Covered against stand-in providers for Stripe, Square, Resend, and Postmark; workspace Gmail and real provider accounts are not exercised |
| §4 Hierarchy and soft delete | `inventory-rollups.test.ts`, `supplier-delete-api.test.ts`, `destructive-guardrails.test.ts`, `canon-check`, `smoke` | Covered; permanent tenant deletion is the one documented exception |
| §5 Stage 6 to 7 packing-list gate | `destructive-guardrails.test.ts` | Covered for supplier-invoice orders. Open decision: hand-added stock has no invoice, cannot have a packing list, and is not gated |
| §5 Packing-list mapping, AI gateway, bundle photos | `packing-list-validation.test.ts`, `tenant-claude.unit.test.ts`, `bundle-photos.test.ts`, `canon-check` | Covered |
| §6 Auth, sessions, origins | `session-security.test.ts`, `social-oauth.test.ts`, `network-boundaries.test.ts` | Covered; HSTS and MFA are outside repository tests |
| §7 Tenant isolation and file storage | `tenant-isolation.test.ts`, `rls-and-composite-uniques.test.ts`, `tenant-files-storage-cost.test.ts` | Covered |
| §8 Plans, quotas, trial | `usage-quotas.test.ts` | Covered |
| §9 Super-admin, anchor protection, SEO scoring | `super-admin.test.ts`, `platform-operations.test.ts`, `destructive-guardrails.test.ts` | Covered |
| §10 Reporting, finance, unit conversion | `reporting.test.ts`, `finance-cogs.test.ts`, `unit-conversions.unit.test.ts` | Covered |
| §11 Brand | `canon-check` | Partial: tagline and new retyped wordmarks are checked; three older screens still retype the logo, and header/footer colour is not checked |
| §12-§13 Build and dependencies | `api-route-auth.test.ts`, `canon-check` | Covered for startup loading, externals, source maps, registry, release age, and undeclared imports; bundle-size warnings are reviewed by hand |
| §14 Monitor logs | `monitor-event-log.test.ts`, `monitor-initiator.test.ts`, `canon-check` | Covered |

## Verified Gaps

1. **Frontend interaction coverage:** screen tests (`*.ui.test.tsx`, Vitest with jsdom) cover the main warehouse drawer actions. Other pages, including the invoice stepper and Ship To, have no permanent screen tests.
2. **Draft exit/cancellation boundary:** `quote-draft-exit.test.ts` now verifies `pagehide`/unmount `keepalive` cancellation, deduplication, and finalize/cancel suppression, and `quotes-settings-api.test.ts` proves `POST /api/quotes/:id/cancel-draft` releases held showroom slabs to their original bay and writes a Movement Memo. Only a live-browser `pagehide` run remains uncovered.
3. **OpenAPI/runtime parity:** all 110 operations declared in `openapi.yaml` (including Ship To contacts, Quote Builder, and Invoice Builder routes) map to mounted runtime operations and carry explicit `security` rules (`sessionCookie` / `bearerAuth` default, `security: []` on public routes) verified against runtime auth enforcement in `api-route-auth.test.ts`. The remaining 110 runtime operations (OAuth redirects, raw-body webhooks, binary streams, public feeds, and internal settings/finance/reporting/super-admin groups) are explicitly categorized in `OPENAPI_EXCLUDED_PREFIXES`, so new undocumented routes fail `pnpm run test`.
4. **Test-structure enforcement:** `docs/testing-canon.md` sets unit-test purity, line-count, and focused-case limits, but the current gates do not automatically enforce those limits. ESLint checks code quality and complexity, not test-body size or I/O.
5. **Manual smoke coverage:** `scripts/src/smoke.ts` intentionally probes a curated sample of protected routes and core web pages rather than every route. The runtime route-auth test now checks every discovered session-protected API operation, but role-specific authorization and tenant data isolation still rely on focused contract suites.
6. **External-provider paths:** AI ingestion, OAuth, and payment integrations have deterministic contract/unit coverage, but this suite does not perform real Claude, OAuth-provider, hosted-checkout, refund, or dispute transactions. Such live tests require separate test accounts and must not run in the normal `check` gate.
7. **Non-blocking warnings:** the API test suite emits a PostgreSQL client-query deprecation warning. Bundle size has no automated budget gate.
8. **Security features not present:** MFA is not implemented. HSTS comes from the hosting platform and has no repository check. The production database role's RLS bypass status for the published API is unverified.

## Gate Alignment

`pnpm run check` is the canonical serial gate: `canon-check`, `lint`, `typecheck`, `test`, `smoke`, and `build`. The Replit Project workflow must invoke the same six named checks. `smoke` verifies live service readiness and selected SSOT/RLS rules; contract tests provide deterministic route and domain coverage.

## Recommended Follow-Up Order

1. Add screen tests for the invoice and Ship To workflows.
2. Close the open items in the domain canon traceability table.
3. Decide whether test-body purity and size limits should become enforceable lint rules.
