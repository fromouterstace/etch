# etch

Multi-tenant SaaS platform for natural stone importers, wholesalers, and showroom operators — combining the **QBR Foundational Standards**, 23-stage **1-3-7 Double Play** Movement Memo tracking, AI-powered supplier invoice & packing-list ingestion, reservation-locked quoting & invoicing, exact-cent COGS & landed-cost accounting, Stripe tenant billing, and audited super-admin governance.

---

## Architecture & Tech Stack

- **Monorepo:** `pnpm` workspaces (`Node.js 24`, `TypeScript 5.9`)
- **API Server (`artifacts/api-server`):** Express 5, Pino structured logging, OIDC + direct Google/Microsoft OAuth (`httpOnly` sessions), Anthropic Claude SDK, Stripe & Square webhooks
- **Web App (`artifacts/nqt`):** React 19, Vite 7, Tailwind CSS, shadcn/ui, TanStack Query, Wouter
- **Database (`lib/db`):** PostgreSQL + Drizzle ORM across 12 dedicated domain schemas + `public`, with forced Row-Level Security (RLS), `NOT NULL` tenant keys, and composite `(organization_id, <fk>)` foreign keys
- **API Contract (`lib/api-spec`, `lib/api-zod`, `lib/api-client-react`):** OpenAPI 3.1 + Zod v4 + Orval React Query client
- **Guardrails & Verification (`scripts`):** 6 automated quality gates (`canon-check`, `lint`, `typecheck`, `test`, `smoke`, `build`)

---

## Workspace Layout

```text
artifacts/
  api-server/          # Express 5 API, routes, domain calculators, and node:test suite
  nqt/                 # React + Vite web application (Warehouse Grid, Inventory, Sales, Reporting, Super Admin)
  mockup-sandbox/      # Isolated UI component preview sandbox
lib/
  db/                  # Drizzle schemas, SQL migrations (0001..0016), forced RLS registry
  api-spec/            # OpenAPI 3.1 source of truth (openapi.yaml)
  api-zod/             # Generated Zod schemas
  api-client-react/    # Generated React Query hooks
  replit-auth-web/     # Client auth helpers
db/
  production-objects.sql  # Idempotent non-public schema DDL & reference data for Production SQL Console
docs/
  domain-canon.md      # Authoritative QBR taxonomy, 23-stage Den lifecycle, SSOT & security guardrails
  testing-canon.md     # Testing standards, size limits, and invariant checklist
  observability-and-logging.md # Log coverage, sources, privacy, alerts, and runbook
scripts/
  src/canon-check.ts   # Static canon, secret hygiene, RLS registry, and schema guardrails
  src/smoke.ts         # Live API, web, and PostgreSQL SSOT/RLS invariant smoke suite
```

---

## PostgreSQL Schema Architecture

| Schema | Role | Key Tables / Views |
| --- | --- | --- |
| `tenants` | Tenant identity, billing, quotas, AI & file storage | `organizations` (with optional enterprise `storage_bucket`), `organization_memberships`, `organization_invitations`, `organization_usage_events`, `app_settings`, `email_provider_configs`, `ai_provider_configs`, `ai_execution_logs`, `files`, `tenant_storage_usage`, `deletion_requests`, `tenant_feature_flag_overrides`, `tenant_seo_audits` |
| `users` | Auth accounts, internal seats & platform admin | `users`, `system_users`, `user_activity_events`, `platform_admin_roles`, `platform_admin_audit_events`, `platform_admin_impersonation_sessions`, `platform_admin_user_merges`, `platform_admin_deletion_holds` |
| `tcf` | Global zero-duplicate reference catalog + tenant supplier/order codes | **Global:** `stone_classes` (31), `stone_species` (456), `stones` (463), `stone_finishes` (33), `material_codes`, `user_roles` (12), `conversion_factors` (4), `qbr_birthstone_tokens`, `qbr_birthstone_compositions`, `qbr_segments`, `qbr_identifiers`, `product_journey` (23 stages). **Tenant-scoped (RLS):** `stone_suppliers`, `material_order_codes` |
| `community` | Customer master records | `clients` |
| `procurement` | Container plans, orders, invoices & packing lists | `orders`, `physical_containers`, `material_orders`, `supplier_invoices`, `supplier_invoice_items`, `supplier_packing_lists`, `supplier_packing_list_items`, `procurement_plans`, `procurement_plan_lines`, `shipment_documents` |
| `inventory` | Physical stone inventory & remnants | `bundles`, `slabs`, `bundle_photos`, `remnants` |
| `sales` | Reservation-locked quotes, frozen invoices & goals | `sales_quotes`, `quote_line_items`, `sales_invoices`, `sales_invoice_items`, `sales_goals` |
| `operations` | Auditable movement ledger | `movement_memos` |
| `payments` | Per-tenant payment gateways & ledger | `payment_provider_configs`, `payment_transactions` |
| `finance` | Exact-cent COGS, landed cost & variances | `slab_cost_ledger`, `landed_cost_allocations`, `cost_layers`, `cogs_entries`, `pricing_variances` |
| `warehouse` | Multi-site facility layouts & dens | `organization_facilities`, `dens` |
| `reports` | Caller-RLS `security_invoker = true` views & saved reports | `saved_reports`, `inventory_summary_v`, `sales_pipeline_v`, `finalized_sales_v`, `supplier_performance_v`, `movement_audit_v` |
| `public` | Sessions, compatibility tables & global platform ops | `sessions`, `suppliers`, `birthstones`, `supplier_contacts`, `platform_feature_flags`, `platform_quota_overrides`, `platform_rate_limit_windows`, `platform_announcements`, `platform_job_runs`, `super_admin_seo_audits`, `pricing_overrides` |

---

## Core Domain Standards

- **QBR Identity Grammar (`tcf.qbr_*`):** Every physical item is anchored on the supplier `container_id` (`ABCD1234567`) and 3-character atomic birthstones (`SUP`, `CLS`, `SPE`, `FIN`) composing into `natural_stone_id` (6), `material_code` (9), `material_order_code` (12), `order_id`, `material_order_id`, `bundle_id`, and `slab_id`.
- **23-Stage Product Journey (`tcf.product_journey`):** Tracks stone from `0.0.0` (Open; Ordered, stage `-2`) through `1.x` (nonpublic warehouse, bundles), `2.x` (public retail storefront `/showroom/:slug`, individual slabs, quote & invoice holds), to `3.0.0` (Sold / paid in full) and `3.0.1` (Closed / final after refund window).
- **4 Significant Digits Hard Rule (`tcf.conversion_factors`):** All unit conversions use 4 significant digits sourced from the 1959 International Yard and Pound Agreement (`LB_TO_KG = 0.4536`, `KG_TO_LB = 2.2046`, `FT_TO_M = 0.3048`, `M_TO_FT = 3.2808`).
- **Exact-Cent Financial Accounting (`finance.*`, `inventory.remnants`):** Landed-cost allocations, append-only cost layers, COGS entries, pricing variances, and area-proportional stone remnant splits store integer cents (`bigint`) + `currency` with zero cent drift.
- **Multi-Tenant Security:** 52 tenant-scoped tables enforce `FORCE ROW LEVEL SECURITY` with fail-closed `app.current_organization_id` policies, `NOT NULL` tenant columns, and 33 composite `(organization_id, <fk>)` foreign keys. Canonical roles live in `tcf.user_roles` (10 tenant roles + `MAD` Master Admin and `SAD` Super Admin restricted to platform-internal invites).
- **Tenant-Scoped Claude Gateway & Sequestration (`lib/tenant-claude.ts`):** Every Claude call is routed through `callClaudeForTenant()` (direct SDK imports in routes are banned by `canon-check`) with mandatory `organizationId`, `metadata.user_id`, zero cross-tenant prompt caching, prompt-injection framing, per-tenant concurrency/RPM limits, optional AES-256-GCM encrypted BYOK Anthropic keys (`tenants.ai_provider_configs`), and metadata-only audit logging (`tenants.ai_execution_logs`).
- **Per-Tenant File Storage, Google Drive & Cost Attribution (`tenants.files`, `tenants.tenant_storage_usage`):** All documents, packing lists, shipment packets, and bundle photos store under `tenants/{organization_id}/{uuid}` (with optional dedicated enterprise `storage_bucket`), enforce magic-byte MIME detection and `X-Content-Type-Options: nosniff`, support per-tenant Google Drive folder mirroring (`etch-tenants/tenant_{id}_{slug}`), and surface monthly storage/egress/processing cost attribution in the Master Admin Console (`/super-admin`).

---

## Development & Verification

### Required Environment Variables
- `DATABASE_URL`
- `SESSION_SECRET`
- `AI_INTEGRATIONS_ANTHROPIC_API_KEY`, `AI_INTEGRATIONS_ANTHROPIC_BASE_URL`
- `DEFAULT_OBJECT_STORAGE_BUCKET_ID`
- Optional integrations: Google/Microsoft OAuth, Stripe, Square, Gmail/Resend/Postmark

### Common Commands

```bash
# Run API server (port 8080) and web app (port 25843)
pnpm --filter @workspace/api-server run dev
pnpm --filter @workspace/nqt run dev

# Run all 6 validation gates in sequence
pnpm run check

# Individual gates
pnpm run canon-check    # Static canon, secret hygiene, RLS & schema guardrails
pnpm run lint           # ESLint (--max-warnings 0)
pnpm run typecheck      # Full workspace TypeScript check
pnpm run test           # Unit, API contract, and monitor tests (node:test)
pnpm run smoke          # Live API + Web + PostgreSQL SSOT/RLS/TCF invariants
pnpm run build          # Production API bundle + Vite web bundle

# Discord monitor workflows
pnpm run monitors       # Run all seven local monitors
pnpm run logs-monitor   # Run app-log and documentation monitoring only

# Regenerate OpenAPI Zod schemas & React Query hooks after editing openapi.yaml
pnpm --filter @workspace/api-spec run codegen
```

See [Observability and Logging](docs/observability-and-logging.md) for the coverage assessment, privacy boundaries, alert sources, and runbook.

### Production Database Sync
Before publishing changes that add or alter non-`public` schemas (`tenants`, `users`, `tcf`, `reports`, `finance`, `inventory`, etc.), run `db/production-objects.sql` in the Production SQL Console. It is fully idempotent and safe to re-run.

---

## Further Documentation
- [Domain Canon & Engineering Guardrails](docs/domain-canon.md)
- [Testing Canon & Invariant Checklist](docs/testing-canon.md)
