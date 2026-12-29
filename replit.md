# etch

Multi-tenant SaaS natural stone inventory, warehouse Den tracking, 23-stage Movement Memo lifecycle, Claude supplier invoice/packing-list ingestion, reservation-locked sales quoting & invoicing, Stripe tenant billing, and super-admin support OS.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — build and run API server (port `8080`)
- `pnpm --filter @workspace/nqt run dev` — run web app (port `25843`, `BASE_PATH=/`)
- `pnpm run canon-check` — automated secret hygiene, invariant/test-matrix and gate-list sync, RLS registry, tenant gate, route-module, and dynamic facility guardrail checks
- `pnpm run lint` — ESLint checks for JavaScript/TypeScript and cyclomatic/cognitive complexity
- `pnpm run typecheck` — full TypeScript check across libs, artifacts, and scripts
- `pnpm run test` — run unit, API contract, and monitor tests (`node:test` + `tsx`) and web screen tests (Vitest, `artifacts/nqt/src/**/*.ui.test.tsx`)
- `pnpm run monitors` — run seven local Discord monitors, including app logs and logging documentation
- `pnpm run logs-monitor` — run only the app logs and documentation monitor
- `pnpm run smoke` — run live smoke checks against running API (`8080`), web (`25843`), and PostgreSQL SSOT/RLS invariants
- `pnpm run check` — run all six gates in sequence (`canon-check`, `lint`, `typecheck`, `test`, `smoke`, `build`)
- `PORT=25843 BASE_PATH=/ pnpm --filter @workspace/nqt run build` — production web build
- `pnpm --filter @workspace/api-server run build` — production API bundle (`esbuild`)
- `pnpm --filter @workspace/api-spec run codegen` — regenerate OpenAPI Zod schemas and React Query hooks
- `pnpm --filter @workspace/db run push` — push Drizzle schema changes to dev Postgres
- Required env: `DATABASE_URL`, `SESSION_SECRET`, `AI_INTEGRATIONS_ANTHROPIC_API_KEY`, `AI_INTEGRATIONS_ANTHROPIC_BASE_URL`, `DEFAULT_OBJECT_STORAGE_BUCKET_ID`

## Stack

- pnpm monorepo, Node.js 24, TypeScript 5.9
- API: Express 5, Pino logging, Replit Auth (OIDC + session cookie), Anthropic Claude SDK
- DB: PostgreSQL + Drizzle ORM (`lib/db`)
- Validation & API Contract: OpenAPI 3.1 (`lib/api-spec/openapi.yaml`), Zod v4 (`lib/api-zod`), Orval React Query client (`lib/api-client-react`)
- Web: React + Vite + Tailwind CSS + shadcn/ui + wouter (`artifacts/nqt`)
- Tests & Gates: Node built-in `node:test` + `tsx`, registered validation gates (`canon-check`, `lint`, `typecheck`, `test`, `smoke`, `build`)

## Where things live

- `docs/domain-canon.md` — authoritative etch ID formats, 23-stage Zone 0 Den taxonomy, SSOT invariants, and UI/API guardrails
- `docs/testing-canon.md` — testing standards, size limits, and invariant checklist
- `docs/test-coverage-audit.md` — canon-to-test traceability and verified coverage gaps
- `lib/db/src/schema/` — Postgres schema (`tcf-catalog.ts` for normalized TCF catalog; `procurement.ts` for physical containers and material orders; `inventory.ts`, `birthstones.ts` legacy compatibility, `supplier-packing-lists.ts`, `sales.ts`, `auth.ts`)
- `lib/api-spec/openapi.yaml` — OpenAPI source of truth (always run `codegen` after edits)
- `artifacts/api-server/src/lib/nqt-standards.ts` — Material Code, Material Order Code, QBR, 23-stage (`-2..20`), and Den resolution canon
- `artifacts/api-server/src/routes/inventory.ts` — canonical `/api/physical-containers` and `/api/material-orders`, plus transitional containers, bundles, slabs, and Movement Memos
- `artifacts/api-server/src/routes/invoice-ingest.ts` — Claude supplier invoice ingestion and commit
- `artifacts/api-server/src/routes/packing-list-ingest.ts` — Claude packing-list ingestion, deterministic slab mapping, and signed commit revalidation
- `artifacts/api-server/src/routes/birthstones.ts` — supplier records, POCs, transitional material-catalog endpoint, and supplier performance refs
- `artifacts/api-server/src/routes/dashboard.ts` — `/api/dens/map` and `/api/dashboard/summary`
- `artifacts/api-server/src/lib/inventory-rollups.ts` — shared tenant-scoped order, material-order, bundle, slab, and square-foot rollups
- `artifacts/nqt/src/pages/warehouse.tsx` — Interactive Warehouse Grid and Den drawers
- `artifacts/nqt/src/pages/inventory.tsx` — Natural Stone Inventory (Slabs, Bundles, Material Orders, Containers)
- `artifacts/nqt/src/pages/supplier-detail.tsx` — Supplier detail ledger (Site breakdown, Birthstones, Containers, Invoices, Packing Lists, Slabs)
- `scripts/src/smoke.ts` — live API + Web + SSOT invariant smoke script
- `docs/observability-and-logging.md` — logging coverage, privacy, Discord alerts, retention, and runbook
- `docs/network-boundaries.md` — inbound access, outbound integration allowlists, public-URL fetch rules, and platform egress limits

## Architecture decisions

- **Single Source of Truth (SSOT) via 1-3-7 Double Play Movement Memos:** Every container, bundle, and slab transition writes an auditable Movement Memo and keeps `whId` strictly equal to the leading integer of `denCode`.
- **Physical Container vs. Material Order Separation:** The development database now has normalized `physical_containers` and `material_orders` tables with a verified backfill. Manual creation, supplier-invoice ingestion, and trial onboarding inventory seeding dual-write; inventory rollups, quote/invoice/public-showroom material lookups, shipment-cost invoice-item links, bundle photos/confirmation, supplier performance, business reporting, governance container soft-deletion, super-admin tenant export/deletion, physical-container stage advancement (`POST /api/physical-containers/:id/advance`), the Natural Stone Inventory Material Orders and Physical Containers tabs, and Warehouse Den drawer order advancement all use normalized records (with legacy fallbacks only for unlinked legacy rows). Remaining transitional compatibility paths (`seed.ts`, procurement plan lines, packing-list ingest dual-updates) remain until legacy tables/columns are explicitly retired; do not drop legacy tables or columns until every reader and writer has switched and data integrity is verified.
- **Deterministic Signed Packing-List Commit:** Claude packing-list analysis returns a 30-minute HMAC-signed token; `commit-packing-list` revalidates identity, counts, and row-sorted `comparePackingList` hashes before writing `supplier_packing_list_items` and advancing from `1.0.1` to `1.0.2`.
- **Direct Bundle Moves (`targetStage`):** `POST /api/bundles/:id/advance` defaults to `+1` stage when `targetStage` is omitted and supports direct moves across stages `7..15` (`1.0.2`, `1.(1-N).(0-M)`, `1.0.4.<bundle_id>`, `1.0.5.<bundle_id>`, `1.0.6.<bundle_id>`, `2.0.0`).
- **Soft-Delete Hierarchy:** Records are soft-deleted via `status = -1` (never hard-deleted), and parent rows must never remain active (`status = 1`) with 0 active children.
- **Multi-Tenant Isolation & RLS:** Operational routes enforce `requireAuth, requireTenant`, bind the selected organization to a request-local DB transaction, then enforce write-trial gating. PostgreSQL RLS is forced and fails closed without tenant context; only audited token/state-validated pre-tenant routes and super-admin routes may use the explicit trusted bypass. Payment webhooks resolve an organization, then verify and process in its tenant-scoped transaction. Operational queries still use explicit organization filters, and tenant-owned inserts set `organizationId`. Client and Ship To master records live in `community.clients` and `community.ship_to_contacts`; quotes, immutable quote-edit history, frozen invoices, invoice items, and payment transactions live in their sales/payment schemas. Reports use open quotes for pipeline, invoice snapshots for finalized-sale values, and paid payment-ledger rows for collected revenue. Supplier contacts carry `organization_id` from their parent supplier. Bundles and slabs have database CHECK constraints for `wh_id`/Den parity and `status IN (-1, 1)`. Site 1 (`wh_id = 1`) is a nonpublic-facing warehouse; Site 2 (`wh_id = 2`) is a public-facing retail storefront powering `/showroom/:slug`.
- **Canonical Inventory Rollups:** Inventory summary, Den-map warehouse totals, supplier performance, and reporting use the shared rollup rules; use `slab_sqft` for area and count physical orders by `order_id` with legacy grouping isolated to the backend.
- **SaaS Billing, Quotas & Super-Admin:** Organizations have `plan_tier` (`trial`, `starter`, `pro`, `enterprise`) and `trial_ends_at` enforcing active seat, active slab, and monthly AI-ingest limits (HTTP `402`) plus read-only expired-trial enforcement. The master admin (`etch.rocks.admin@gmail.com`) manages platform roles and accesses `/super-admin` for user/org lookup, required-reason audit history, DAU/WAU/MAU, abandoned carts, tenant support actions, and Claude-powered SEO/AEO/GEO monitoring.

## Product

- **Brand:** `etch` — unified landing/login experience on `/`, `/login`, and `/login?mode=trial` with top-right "Log In" and "Start your Organization's Freeish Trial" actions.
- **Core Workflows:** Procurement planning (`0.0.0–0.0.1`) & Claude invoice ingest -> OTW transit (`0.0.2–0.0.6`) -> Site 1 arrival review (`1.0.0`) -> Claude packing-list ingest & ID assignment (`1.0.1`) -> Site 1 bundle slotting (`1.0.2` -> `1.0.3` / `1.(1-N).(0-M)`) -> Site 1 outbound transfer (`1.0.4–1.0.6.<bundle_id>`) -> Site 2 intake (`2.0.0–2.0.2`) -> Showroom & Quote Builder (`2.0.3` / `2.(1-N).(0-M)`, `2.0.4–2.0.6`) -> Sold/Closed (`3.0.0–3.0.1`) -> Business Reporting Suite (`/reporting`).

## User preferences

- Follow `docs/testing-canon.md` for all tests: single business rule per test, `<=50` lines and zero I/O for unit tests, seeded clocks, canonical etch fixtures, and explicit SSOT invariant assertions.
- Never mention internal authentication provider names in user-facing UI copy.

## Gotchas

- **OpenAPI Codegen Required:** Any change to `lib/api-spec/openapi.yaml` must be followed by `pnpm --filter @workspace/api-spec run codegen` before typechecking.
- **Connection Boundaries:** Keep browser API requests same-origin by default; deliberate cross-origin clients must use exact HTTPS origins in `CORS_ALLOWED_ORIGINS`. Keep server `fetch` calls behind the outbound host guard, and route user-supplied website reads through the DNS-pinned public fetch helper. Public showroom pages remain link-accessible, but production framing is self-origin only; do not generate customer-site iframe snippets. Development CSP may additionally allow Replit preview origins. Signature-verified webhooks remain intentionally reachable.
- **Before changing auth, CORS, build, dependencies, brand, or monitors:** follow domain canon sections 6 and 11-14; `canon-check` enforces the security, build, and supply-chain rules.
- **Packing-List Revalidation Order:** Always preserve and sort by `rowNumber` before revalidating `slabItems` in `commit-packing-list`, or regrouped rows will fail the assignment hash check with HTTP 409.
- **Site TCF Slab Count:** Count all slabs with `whId === 2` (including intake stages 12–14 at `2.0.0–2.0.2`), not just showroom + quoted slabs.
- **Build Env Vars:** Building `@workspace/nqt` from the shell requires `PORT=25843 BASE_PATH=/`.

## Pointers

- Domain Canon & Guardrails: `docs/domain-canon.md`
- Testing Canon: `docs/testing-canon.md`
- Foundational Standards PDF: `attached_assets/etch_Foundational_Standards_1796954323805.pdf`
