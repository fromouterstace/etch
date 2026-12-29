# etch Domain Canon & Engineering Guardrails

Authoritative engineering reference translating the **etch Foundational Standards** (`attached_assets/etch_Foundational_Standards_1796954323805.pdf`) and operational invariants into concrete API, database, and UI rules.

## Product Name Guardrail

- Use **etch** as the product name in app copy, API summaries, project documentation, and examples.
- Keep existing package names, paths, filenames, database identifiers, and storage keys stable during a branding update; migrate those separately if needed.

---

## 1. Canonical Identifier Standards

| Entity | Format | Example | Source of Truth |
| --- | --- | --- | --- |
| Supplier ID (`stone_supplier_id`) | 3 uppercase alphanumeric characters | `THR` | `tcf.stone_suppliers` |
| Stone Class ID (`stone_class_id`) | 3 uppercase alphanumeric characters | `QTE` | `tcf.stone_classes` |
| Stone Species ID (`stone_species_id`) | 3 uppercase alphanumeric characters; each species is tied to its scientific class | `TAJ` | `tcf.stone_species` |
| Stone Finish ID (`stone_finish_id`) | 3 uppercase alphanumeric characters | `POL` | `tcf.stone_finishes` |
| Natural Stone ID (`stone_id`) | `<CLS><SPE>` (6 characters) | `QTETAJ` | `tcf.stones` (Class + species) |
| Material Code (`material_code`) | `<CLS><SPE><FIN>` (9 characters); the table stores its name and description | `QTETAJPOL` | `tcf.material_codes` |
| Material Order Code (`material_order_code`) | `<SUP><material_code>` (12 characters) | `THRQTETAJPOL` | `tcf.material_order_codes` |
| Physical Container ID (`container_id`) | Supplier-assigned identifier (4 letters + 7 digits) | `FCIU6384095` | `procurement.physical_containers` |
| Order ID (`order_id`) | `<N-one>.<N-two>.<SUP>`; `N-two` is total bundles/crates across the order | `126.7.THR` | `nextOrderOrdinalForYear` in `procurement.ts` / `invoice-ingest.ts` |
| Supplier Invoice ID (`supplier_invoice_id`) | `<container_id>_<N-one>.<N-two>.<SUP>` | `FCIU6384095_126.7.THR` | Supplier invoice identity |
| Supplier Packing List ID (`supplier_packing_list_id`) | `<container_id>_<N-one>.<N-two+1>.<SUP>` | `FCIU6384095_126.8.THR` | Supplier packing-list identity |
| Material Order ID (`material_order_id`) | `<N-one>.<N-two>.<material_order_code>`; here `N-two` is bundles of that material | `126.1.THRQTETAJPOL` | `buildMaterialOrderId` |
| Bundle ID (`bundle_id`) | `<material_order_id>.<N-three>` (`N-three` = bundle number) | `126.1.THRQTETAJPOL.1` | `material_order_id` + bundle sequence |
| Slab ID (`slab_id`) | `<bundle_id>.<N-four>` (`N-four` = slab number within bundle) | `126.1.THRQTETAJPOL.1.1` | `bundle_id` + slab sequence |
| Den ID (`den_id`) | `<N-site>.<N-bay>.<N-slot>`; current location, not part of immutable QBR identity | `1.2.5` | Movement Memo / inventory location |

The immutable QBR identity is `<container_id>_<material_order_id>.<N-three>.<N-four>`. The current Den is stored separately and may change as inventory moves.
| Sales Quote ID (`sales_quote_id`) | `<ABC><MMDDYYYY><N>` (3-letter rep initials + tenant-local calendar date + daily seq) | `SBR040120261` | `buildQuoteCode` in `nqt-standards.ts` |
| Sales Invoice ID (`sales_invoice_id`) | `<N><MMDDYYYY><ABC>` (daily seq + 8-digit date + 3-letter rep initials) | `104012026SBR` | `buildInvoiceCode` in `nqt-standards.ts` |
| Transaction ID | `<sales_invoice_id>_<MMDDYY>_<HHMMSS>` | `104012026SBR_040126_153045` | `buildTransactionId` in `nqt-standards.ts` |

- **Database vs. API/UI Naming Symmetry:** PostgreSQL columns use `snake_case` (`order_ordinal`, `den_code`, `organization_id`); OpenAPI/JSON payloads and React state use `camelCase` (`orderOrdinal`, `denCode`, `organizationId`).
- **Domain PostgreSQL Schemas (SSOT Layout):** Tables are organized into 12 dedicated domain schemas plus `public`:
  - `tenants`: `organizations`, `organization_memberships`, `organization_invitations`, `organization_usage_events`, `app_settings`, `email_provider_configs`, `deletion_requests`, `tenant_feature_flag_overrides`, `tenant_seo_audits`
  - `users`: `users`, `system_users`, `user_activity_events`, `platform_admin_roles`, `platform_admin_audit_events`, `platform_admin_impersonation_sessions`, `platform_admin_user_merges`, `platform_admin_deletion_holds`
  - `tcf`: Global, zero-duplicate canonical reference tables (`stone_classes`, `stone_species`, `stones`, `stone_finishes`, `material_codes`, `user_roles`, `conversion_factors`, `qbr_birthstone_tokens`, `qbr_birthstone_compositions`, `qbr_segments`, `qbr_identifiers`, `product_journey`) plus tenant-scoped supplier/order tables (`stone_suppliers`, `material_order_codes`)
  - `community`: `clients`, `ship_to_contacts`
  - `procurement`: `orders`, `supplier_invoices`, `supplier_invoice_items`, `physical_containers`, `material_orders`, `containers` (legacy compat), `supplier_packing_lists`, `supplier_packing_list_items`, `procurement_plans`, `procurement_plan_lines`, `shipment_documents`
  - `inventory`: `bundles`, `slabs`, `bundle_photos`, `remnants`
  - `sales`: `sales_quotes`, `quote_line_items`, `quote_edit_events`, `sales_invoices`, `sales_invoice_items`, `sales_goals`
  - `operations`: `movement_memos`
  - `payments`: `payment_provider_configs`, `payment_transactions`
  - `finance`: `slab_cost_ledger`, `landed_cost_allocations`, `cost_layers`, `cogs_entries`, `pricing_variances`
  - `warehouse`: `organization_facilities`, `dens`
  - `reports`: `saved_reports` + five `WITH (security_invoker = true)` views (`inventory_summary_v`, `sales_pipeline_v`, `finalized_sales_v`, `supplier_performance_v`, `movement_audit_v`)
  - `public`: `sessions`, `suppliers`, `birthstones`, `supplier_contacts`, platform operations tables (`platform_feature_flags`, `platform_quota_overrides`, `platform_rate_limit_windows`, `platform_announcements`, `platform_job_runs`, `super_admin_seo_audits`, `pricing_overrides`)

---

## 2. Den Taxonomy & 23-Stage Lifecycle (`-2..20`)

Every active slab and bundle must obey **Warehouse/Den Parity**: `whId === Number(denCode.split(".")[0])`.

| Facility (`whId`) | Role & Visibility | Physical Dens | Virtual / Dynamic Dens | Stages |
| --- | --- | --- | --- | --- |
| **OTW (`0`)** | In-Transit / Procurement (virtual) | — | `0.0.0` – `0.0.6` (Procurement and transit milestones) | `-2` – `4` |
| **Site 1 (`1`, e.g. `HOU`)** | **Nonpublic-facing warehouse** (never exposed on public showroom) | `1.0.0` (IN), `1.0.1` (DELTA), `1.0.2` (HOLD-IN), `1.0.3` (expands `1.(1-zoneCount).(0-baysPerZone-1)`) | `1.0.4.<bundle_id>` (HOLD-OUT), `1.0.5.<bundle_id>` (OUT), `1.0.6.<bundle_id>` (En Route to Site 2) | `5` – `11` |
| **Site 2 (`2`, e.g. `TCF`)** | **Public-facing retail storefront** (powers `/showroom/:slug`) | `2.0.0` (IN), `2.0.1` (DELTA), `2.0.2` (HOLD-IN), `2.0.3` (expands `2.(1-zoneCount).(0-baysPerZone-1)`) | `2.0.4.<sales_quote_id>` (HOLD-OUT), `2.0.5.<sales_invoice_id>` (OUT), `2.0.6` (In Payment) | `12` – `18` |
| **SOLD (`3`)** | Sold / Closed (virtual) | — | `3.0.0` (Sold), `3.0.1` (Closed / Final) | `19` – `20` |

### Mandatory Grid & Site Reporting Rules
- **Dynamic & Multi-Site Facilities (`organization_facilities`):** Warehouse Grid (`warehouse.tsx`), `/api/dens/map`, and all Claude AI ingestion/audit prompts (`invoice-ingest.ts`, `packing-list-ingest.ts`, `bundle-confirm.ts`) must read Site 1 (nonpublic warehouse, bundles with nested slabs) and Site 2 (public retail storefront, individual slabs) names, codes, and zone/bay counts dynamically from `organization_facilities` and active organization branding. Never hardcode `HOU`, `TCF`, or `Texas Counter Fitters`. Tenants with a single warehouse/storefront use `1` and `2`; tenants with multiple locations automatically index warehouses as `1A, 1B, 1C…` (HOU bundle behavior) and retail storefronts as `2A, 2B, 2C…` (TCF slab behavior).
- **Symmetric 7-Step Zone 0 Pipeline (`X.0.0–X.0.6`):** Every operational phase renders a 7-step Zone 0 strip (`0.0.0–0.0.6`, `1.0.0–1.0.6`, `2.0.0–2.0.6`, plus `3.0.0–3.0.1`). `1.0.3` and `2.0.3` expand their facility's configured physical zones (`1.1.0–1.<zoneCount>.<baysPerZone-1>` and `2.1.0–2.<zoneCount>.<baysPerZone-1>`) inline. Outbound and sales virtual Dens live in Zone 0 (`1.0.4.<bundle_id>`, `1.0.5.<bundle_id>`, `1.0.6.<bundle_id>`, `2.0.4.<sales_quote_id>`, `2.0.5.<sales_invoice_id>`, `2.0.6`), permanently preventing collisions with any custom `zoneCount`.
- **Site totals must sum to Total Slabs:** `Site OTW (whId=0) + Site 1 Warehouse (whId=1) + Site 2 Storefront (whId=2) + Sold (whId=3) === Total Slabs`. Never omit Site 2 intake/hold stages (`12`, `13`, `14`) from Site 2.

---

### Procurement Den Milestones
- **Den `0.0.0`, stage `-2` — “Open; Ordered”:** This is the first supplier-order lifecycle milestone. A plan saved from the Procurement page is an internal planning record only; saving it does not send an order or create inventory.
- **Den `0.0.1`, stage `-1` — “Approved Material Orders; Awaiting Export”:** This is the next supplier-order milestone. Approving a saved plan is an internal action only; it does not contact the supplier or create inventory. In the Procurement flow, the verified supplier invoice workflow remains the point where operational records for the shipment are created.
- **Dens `0.0.2`–`0.0.6`, stages `0`–`4`:** Track actual shipment progress from en route to the port of unloading through en route to Site 1.
- Keep `0.0.0` and `0.0.1` distinct from physical warehouse locations. They are virtual supplier-order milestones under facility `0` (OTW).

---

## 3. Warehouse Den Drawer Guardrails

- **Procurement page & Den Map `0.0.0`/`0.0.1`:** Show plans at `0.0.0` (draft) and `0.0.1` (approved) separately from inventory-backed supplier orders. Plan save/approval must not create active containers, bundles, or slabs, while `/api/dens/map` surfaces tenant `procurement_plans` in `0.0.0`/`0.0.1` for pipeline visibility without creating received slab records.
- **Operational supplier orders at `0.0.1`–`0.0.6`, `1.0.0`, and `1.0.1`:** Render parent Supplier Order cards with nested Material Orders and stage-advance / Claude packing-list ingest actions.
- **Den `1.0.2` (HOU-HOLD-IN):** Render **only** the bundles currently in `1.0.2` with their crate/block codes, nested packing-list slabs, and destination move controls. Never wrap Den `1.0.2` bundles inside parent order or material order cards. Display the badge count in `bundles`, not `orders`.
- **Dens `1.(1-N).(0-M)` (under `1.0.3`), `1.0.4`–`1.0.6`:** Group slabs by `bundleId` into bundle cards with nested clickable slabs sorted strictly by `slabSeq` ascending. Include the destination selector and **Move bundle** button (`1.0.2`, `1.(1-N).(0-M)`, `1.0.4.<bundle_id>`, `1.0.5.<bundle_id>`, `1.0.6.<bundle_id>`, `2.0.0`) on every bundle card in stages `7..11`.
- **Den `2.0.0` (TCF-IN):** Render each bundle card with its nested slabs and an **Accept bundle & move to 2.0.1** button that advances the bundle and its nested slabs to stage `13` (`2.0.1` TCF-DELTA).
- **Den `2.0.1` (TCF-DELTA):** Render a **Confirm bundle details with Claude** button that verifies the bundle and every nested slab against the linked supplier packing list and supplier invoice, displays per-slab and total cost (`$/ft²` and `$`) alongside editable `sales_quote_price`, and once verified unpacks the slabs into Den `2.0.2` (stage `14`, TCF-HOLD-IN).
- **Dens `2.0.2` & `2.(1-N).(0-M)` (TCF-HOLD-IN & `2.0.3` TCF-LOCATION):** Render **individual unpacked slab cards** (not grouped by bundle) with quote price, sq ft, stage, and a per-slab destination selector + **Move slab** button supporting `2.0.2` and all configured Site 2 Showroom Dens (in `2.0.2`, separate slabs awaiting a bay from slabs locked in an Open Sales Draft).
- **Sales Quote ID (`sales_quote_id`):** `ABCMMDDYYYYN` — 3-letter sales rep initials on the left + tenant-local calendar date (`MMDDYYYY`, from the organization's IANA timezone) + daily quote number `N` on the right (e.g. `SBR121020261`). Never derive the date from server or browser timezone.
- **Sales Invoice ID (`sales_invoice_id`):** `NMMDDYYYYABC` — daily sequence `N` + 8-digit date (`MMDDYYYY`) + 3-letter sales rep initials on the right (e.g. `112102026SBR`).
- **Sales Quote Builder (`/sales-quote-builder`):** Opening the builder automatically starts an Open Sales Draft (`stage = -1`). Leaving the builder cancels the unfinalized draft; page exit sends the same cancellation request as a best-effort `pagehide` cleanup. Cancellation marks the draft inactive (`status = -1`), releases every held slab to its saved `originalDenCode`, and records Movement Memos. Attaching any showroom slab from `2.(1-N).(0-M)` immediately locks `activeQuoteId`, saves `originalDenCode`, and moves the slab to temporary hold Den `2.0.2` (removing it from other reps and public `/onsite-inventory`). Removing a slab or cancelling an unfinalized draft restores each slab to its saved `originalDenCode`. Finalizing applies any discount, bundles all attached slabs into `2.0.4.<sales_quote_id>` (`stage = 16`), emails the quote via the tenant's email provider, and stores the quote in the sales rep's Personal Dashboard.
- **Sales Invoicing (`/sales-invoicing`):** The required sequence is **Client → Quote → Confirm Ship To → Slabs → Finalize**. The selected quote must belong to the selected client and have a complete Ship To contact before the rep can add slabs or finalize. `community.ship_to_contacts` requires name, company, email, and phone; address is optional. The rep may optionally add available showroom slabs from `2.(1-N).(0-M)`, then finalizes — assigning `sales_invoice_id = NMMDDYYYYABC` (daily sequence `N` per rep + `MMDDYYYY` + 3-letter rep initials `ABC`), moving every attached slab into **`2.0.5.<sales_invoice_id>`** (`stage = 17`), and emailing the itemized final invoice (including Sales Tax, Payment Processing Fee, and Cash Price).
- **Quote and Invoice Actions:** Quote/invoice detail pages expose only **Close/Lost Invoice**, **Payments**, and **Edit** as primary actions. Edit supports quote and unpaid issued-invoice amount/slab changes only, requires a reason, and writes an immutable `sales.quote_edit_events` audit snapshot; edits are blocked after any payment. Payments supports cash records and hosted processor checkout, blocks cash while a hosted checkout is pending, and rejects overpayment. Refunds are performed in the processor and then recorded with a reference, capped at the paid balance. Disputes open the processor dashboard; the app does not represent that it adjudicates disputes.
- **Sales Tax & Refund-Window Finalization:** The organization sales-tax rate feeds both sales quote and invoice builders; issued invoices keep their pricing snapshots. Each invoice also snapshots the configured refund window. After full payment, linked inventory slabs move to Sold Den `3.0.0`; when the invoice's non-null refund-window hours have elapsed from `paid_at`, the worker moves the slabs to Final Den `3.0.1`, records Movement Memos, and closes the invoice and quote. A no-refund or unconfigured window leaves the paid invoice in `3.0.0` for manual movement.
- **Public Showroom Page (`/showroom/:slug` & `GET /api/public/showroom/:slug`, with `/onsite-inventory` fallback):** Public, unauthenticated tenant-scoped showroom catalog displaying **only** active, unheld stage-15 slabs in Site 2 Dens `2.(1-zoneCount).(0-baysPerZone-1)` (never Site 2 Zone 0 `2.0.x`, Site 1 nonpublic warehouse `1.x.x`, OTW `0.x.x`, or sold `3.x.x`, and never exposing internal supplier cost or quote PII). Uses the organization's `logoUrl` and `websiteUrl` from `organizations` and is shared as a direct link (external iframe embedding is blocked).
- **Per-Tenant Outbound Email & Signed Payment Webhooks:** Quote and invoice emails route through the active tenant's configured provider (`email_provider_configs`: Resend, Postmark, or Workspace Gmail). Signed Square and Stripe payment webhooks (`/api/webhooks/payments/:provider/:organizationKey`) auto-reconcile paid sales invoices to Den `3.0.0` (`stage = 19`).

---

## 4. Hierarchy, SSOT & Soft-Delete Guardrails

1. **1 Physical Container -> N Material Orders -> M Bundles -> K Slabs:**
   - `procurement.physical_containers` stores one row per supplier-assigned `container_id`; `procurement.material_orders` stores one row per material order and references the physical container by `physical_container_row_id`.
   - `procurement.material_orders.material_order_code` references `tcf.material_order_codes`; `material_order_id` is the N1.N2.material_order_code business identifier.
   - Every material order links to its parent `procurement.orders` row through `order_row_id`; manual creation reuses the tenant's parent order when present or creates one before its first material line.
   - The legacy `procurement.containers` table remains a temporary material-order compatibility map. Do not remove it until all readers and writers use the normalized tables and the backfill is verified.
   - The shared backend rollup service groups material orders by canonical `order_id`; UI views consume the server's `physicalOrderKey` and never reimplement container normalization.
   - UI views (`/inventory`, `/suppliers/:supplierName`) display individual material orders under physical-container cards and count each physical container once.

**Cutover status:** The development database now has normalized `procurement.physical_containers` and `procurement.material_orders` tables, with verified backfill of existing procurement lines and child links. Manual material-order creation and supplier-invoice ingestion dual-write to the normalized model; inventory rollups, quote/invoice material lookups, shipment-cost invoice-item links, physical-container stage advancement (`POST /api/physical-containers/:id/advance`), the Natural Stone Inventory Material Orders and Physical Containers tabs, and Warehouse Den drawer order advancement use normalized records. Bundle/supplier/reporting/admin legacy readers and onboarding imports still need migration. Keep compatibility tables and columns until these paths are migrated and verified; no production schema changes are made directly.
2. **Unified Inventory Rollups:**
   - `/inventory`, `/warehouse`, `/suppliers/:supplierName`, and `/reporting` use the shared tenant-scoped rollup rules for physical orders, material orders, bundles, active slabs, and slab square footage.
   - Slab area comes from the canonical `slab_sqft` field; warehouse-level counts include Site 2 intake stages and keep sold slabs in Site 3.
3. **Soft-Delete Only (`status = -1`):**
   - Never hard-delete inventory rows. Current exceptions, both enforced by `canon-check`: permanent tenant deletion (`super-admin.ts`), and supplier deletion purging already-inactive rows for a supplier with no invoices or orders (`birthstones.ts`; pending an owner decision).
   - Never leave an active (`status = 1`) bundle with `0` active slabs or an active container with `0` active bundles/slabs.
4. **Supplier Page Document Parity:**
   - Both **Invoices** and **Packing Lists** must have dedicated tabs and KPI counts on `/suppliers/:supplierName`, each linking to its stored PDF via its canonical ID (`supplierInvoiceRef` / `supplierPackingListRef`).

---

## 5. Claude Ingestion & Commit Guardrails

- **Stage 6 -> Stage 7 Gate:** Advancing an order from `1.0.1` to `1.0.2` requires a committed packing list whose `supplier_packing_list_items` map 100% of the order's active slabs.
- **Last-Page-Up Packing-List Ordering:** Supplier packing lists are always read from the last page up (descending printed `rowNumber`: `b.rowNumber - a.rowNumber`) for both bundle discovery and within-bundle slab assignment. When a material has multiple crates with different slab counts (for example Black Diamond's 5-slab and 6-slab crates), unassigned invoice bundles are matched by equal slab count first. Canonical anchor: `126.1.THRQTEBELPOL.1.2` maps to `slab_no 09` in `169460TH`.
- **Canonical Slab Measurements & Price:** `slab_width`, `slab_height`, `slab_sqft`, and `slab_set_retail_price` are the writable source-of-truth fields. `length_in`, `width_in`, `sq_ft`, and `sales_quote_price` remain read-compatible PostgreSQL generated aliases; application writes must not target aliases. `supplier_bundle_code` and `supplier_block_code` are owned by `inventory.bundles`; slab APIs join them from the parent bundle.
- **Exact Per-Slab Packing-List Fields (13 fields):** Committing a packing list persists exact per-slab measurements, weights, supplier identifiers, and cost basis onto `supplier_packing_list_items` and `slabs`. Every slab exposes `slab_no`, `slab_width`, `slab_height`, `slab_cm`, `slab_sqft`, `slab_sqm`, `slab_quantity`, `bundle_code`, `slab_net_kg`, `slab_gross_kg`, `block_code`, `slab_cost_basis`, and `slab_set_retail_price` (returned in `camelCase` by slab APIs; `slab_cost_basis` is internal and never exposed on public showroom endpoints).
- **Database-Level Inventory Guardrails:** `inventory.bundles` and `inventory.slabs` enforce `wh_id = leading Den segment` and `status IN (-1, 1)` as PostgreSQL CHECK constraints. Supplier invoices reference suppliers in the same organization, and an active slab quote must reference a quote in the same organization.
- **Client, Ship To, Quote, Invoice & Payment SSOT:** `community.clients` owns current tenant client details; `community.ship_to_contacts` owns tenant-scoped delivery contacts linked to clients. Client Ship To contacts require name, company, email, and phone; address may be null. Quotes link to `client_id` and a confirmed Ship To contact and drive active pipeline; changing a client updates open quote snapshots, while issued invoices keep frozen client, Ship To, line-item, tax, fee, cash, and card totals in `sales.sales_invoices` and `sales.sales_invoice_items`. Quote and unpaid-invoice edits require a reason and append immutable `sales.quote_edit_events` history. New payment transactions link to `sales_invoice_id`; quote links remain only for legacy/pre-invoice payments. Business reporting uses invoice snapshots for finalized-sale totals and only paid payment-ledger entries for collected revenue; mutable quote totals never determine realized revenue.
- **Deterministic Commit Revalidation:** `POST /api/suppliers/commit-packing-list` verifies an HMAC-signed analysis token and re-runs `comparePackingList`. It must preserve each row's original `rowNumber` and sort `slabItems` back by `rowNumber` ascending before revalidating so the assignment hash matches the initial ingest.
- **Tenant-Scoped Bundle Photos:** Supplier bundle photos live in `bundle_photos` (covered by `TENANT_RLS_TABLES`) with tenant-prefixed App Storage object paths and authenticated serving via `/api/storage/bundle-photos/:id`.
- **Tenant-Scoped Claude Gateway & Sequestration (`lib/tenant-claude.ts`):** Routes must never import the global Anthropic SDK client directly (`canon-check` enforced). Every tenant AI call goes through `callClaudeForTenant()`, which requires an explicit `organizationId`, forbids `cache_control` cross-tenant prompt caching, injects system-level prompt-injection quarantine (`UNTRUSTED_DATA_SYSTEM_GUARDRAIL`) and `<untrusted_document>` delimiters, enforces per-tenant concurrency & RPM limits, attaches `metadata.user_id = "org:<id>"`, supports AES-256-GCM encrypted per-tenant BYOK keys in `tenants.ai_provider_configs` (instantiated ephemerally per request), and records metadata-only audit entries (tokens, latency, model, SHA-256 digest — never raw PDFs/PII) in `tenants.ai_execution_logs`. Packing-list HMAC `analysisToken` binds `organizationId` alongside `supplierInvoiceId` and `resultSha256`.

---

## 6. Auth & Preview Guardrails

- **Same-origin browser boundary:** Cross-origin requests are rejected unless the origin is listed exactly in `CORS_ALLOWED_ORIGINS` (`browser-origin-policy.ts`). Never use `origin: true` or a wildcard with credentials. Outbound calls and public-URL fetches follow `docs/network-boundaries.md`.
- **Sessions:** Session cookies are `httpOnly`, `Secure`, and `SameSite=Lax`. Sessions expire after 7 days, can be revoked server-side, and a browser login replaces the previous session. Cookie-authenticated writes require the `X-CSRF-Token` header.
- **Response headers:** Production CSP is declared in `.replit` with `frame-ancestors 'self'`; never restore a wildcard or `https:` ancestor, and do not offer customer-site iframe snippets. HSTS is currently supplied by the hosting platform, not application code.
- **Not implemented:** MFA. Do not claim it in product or security copy.
- Keep `/`, `/login`, and `/login?mode=trial` aligned to the `etch` landing/login design with top-right "Log In" and "Start your Organization's Freeish Trial" buttons.
- Never display internal authentication provider names in user-facing UI text.
- **Direct OAuth Login:** `GET /api/auth/providers` returns only boolean capability flags (`{ google, microsoft }`) and never exposes client secrets; OAuth callbacks validate PKCE/state cookies and issue standard `httpOnly` session cookies.

---

## 7. Multi-Tenant Isolation, RLS & Multi-Org Guardrails

1. **Authenticated Tenant Middleware Gate:** All operational `/api/*` routes must pass through `requireAuth, requireTenant, requireActiveTrialForWrites` in `artifacts/api-server/src/routes/index.ts`.
2. **PostgreSQL Row-Level Security (RLS):** `ensureTenantRlsPolicies()` (`lib/db/src/rls.ts`) enables and forces `ROW LEVEL SECURITY` across every table in `TENANT_RLS_TABLES`. Protected requests run in a request-local transaction that sets `app.current_organization_id`; policies deny access when no tenant context exists. Only audited token/state-validated pre-tenant routes and the super-admin router may use the explicit trusted-context bypass. Payment webhooks resolve the tenant through the non-tenant organization directory, then verify the signature and process records inside that tenant's RLS transaction. Every operational route must also apply explicit tenant filters and set `organizationId` on inserts.
3. **Composite Per-Tenant Uniques:** Unique business identifiers (`stone_supplier_id`, `material_order_code`, `container_id`, `material_order_id`, `bundle_id`, `slab_id`, `sales_quote_id`, and client identity) must use composite `(organization_id, ...)` unique indexes so tenants remain isolated.
4. **Multi-Org Switching (`POST /api/auth/switch-organization`):** Active organization selection is stored in the `httpOnly` `etch_active_org` cookie and validated against active `organization_memberships` on every request. Non-member requests return HTTP `403`, and suspended organizations (`status = 'suspended'`) are blocked from operational access.
5. **Tenant-Prefixed Object Storage & `tenants.files`:** Default layout uses one bucket with a folder per tenant (`tenants/{organization_id}/{uuid}`), with optional per-tenant enterprise `tenants.organizations.storage_bucket`. File metadata lives in `tenants.files` (UUID PK, magic-byte MIME detection, SHA-256 checksum, `pending|scanned|ready|deleted` lifecycle, optional Google Drive mirror IDs, forced RLS) and downloads enforce `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff` (never displaying uploaded HTML/SVG inline). Monthly storage/egress/request/processing usage is tracked in `tenants.tenant_storage_usage` and surfaced with cost attribution in the Master Admin Console (`/api/super-admin/operations/storage-costs`).
6. **Tenant-Owned Supplier Contacts:** `public.supplier_contacts.organization_id` is strictly `NOT NULL` and enforced by a composite foreign key `(organization_id, supplier_id)` to `public.suppliers (organization_id, id)`.
7. **Dedicated `tenants` & `users` Schemas, Non-Null Tenant Columns & Composite Foreign Keys:** Tenant identity tables (`organizations`, `organization_memberships`, `organization_invitations`, `organization_usage_events`, `app_settings`, `email_provider_configs`, `deletion_requests`, `tenant_feature_flag_overrides`, `tenant_seo_audits`) live in the `tenants` schema; user & platform-admin tables (`users`, `system_users`, `user_activity_events`, `platform_admin_*`) live in the `users` schema (`public.sessions` stays in `public`). Every `organization_id` column across the entire database is strictly `NOT NULL` (global platform flags and platform SEO audits live in separate tables without `organization_id`). Core parent-child domain boundaries enforce composite `(organization_id, <fk>)` foreign keys and leading `(organization_id, ...)` lookup indexes so Postgres blocks cross-tenant references even below RLS.

---

## 8. Usage Metering, Plan Quotas & Trial Expiration

- **Plan Tiers (`organizations.plan_tier`):** `trial` (14-day Freeish Trial: 5 seats, 250 slabs, 20 monthly AI ingests), `starter` (15 seats, 2,500 slabs, 150 monthly AI ingests), `pro` (100 seats, 25,000 slabs, 1,000 monthly AI ingests), and `enterprise` (unlimited).
- **Quota Enforcement:** Seat creation (`POST /api/governance/users`, `POST /api/invitations`), slab creation (`POST /api/suppliers/commit-invoice`), and Claude AI operations (`POST /api/suppliers/ingest-invoice`, `POST /api/suppliers/ingest-packing-list`, `POST /api/bundles/:id/confirm-intake`) check `usageQuotas.ts`, record monthly AI units in `organization_usage_events`, and return HTTP `402` with structured codes (`SEAT_LIMIT_REACHED`, `SLAB_LIMIT_REACHED`, `AI_INGEST_LIMIT_REACHED`).
- **Trial Expiration:** When `trial_ends_at` passes without an active Stripe subscription, `requireActiveTrialForWrites` puts the workspace into read-only mode (HTTP `402 TRIAL_EXPIRED` on mutating operational routes) while keeping `GET` reads, `/api/billing/*`, and `/api/settings/*` accessible so the tenant can upgrade via Stripe Checkout.

---

## 9. Super-Admin Console & SEO / AEO / GEO Monitoring

- **Master-Admin Access:** `etch.rocks.admin@gmail.com` is the root `master_admin`; platform access is granted by the platform-admin role table, never by the legacy `users.is_super_admin` flag. Support and read-only roles have narrower server-enforced permissions.
- **Account Support Guardrails:** Read-only impersonation keeps the admin identity in the session, sets the target only on the request, displays a persistent banner, blocks writes server-side, and audits start/end. Every support action requires a reason. Support can suspend/unlock, revoke sessions, and set an app-only email-verification override; master admins can ban, merge, soft-delete, restore, and purge after a 30-day recovery window. Merge previews reject shared-organization conflicts and retain a membership snapshot for safe recovery.
- **Product Controls, Pricing & Operations (`/api/super-admin/operations/*`):** Master admins manage global/org/user feature flags (gradual rollouts and kill switches), per-organization quota and per-minute HTTP 429 rate-limit overrides, maintenance announcement banners (surfaced via `/api/announcements/active`), live Stripe plan pricing (creating a new active Stripe Price, setting product `default_price`, and archiving replaced prices for that interval), operational metrics (7d/30d/90d signups, active users, Stripe revenue/churn, and 5xx errors), durable background job runs with safe-retry enforcement for idempotent jobs only, and system health (reporting `Unknown` rather than guessing when deploy or migration timestamps are unavailable). Every mutation requires `master_admin` and an audited reason.
- **Engagement, Real Operational Data & Incomplete Signups:** `user_activity_events` records daily distinct user activity per organization to compute overall and per-tenant **DAU / WAU / MAU**. DAU/WAU/MAU, signups, audit logs, and operational metrics must **never** include synthetic or leaked automated-test records. Incomplete signups include the linked founder's name and email from `organization_memberships` and `users`. Active unpaid, uncancelled `sales_quotes` (`stage < 4`) older than 24 hours are reported as **Abandoned Carts** (count and USD value).
- **Tenant Lifecycle Support:** Super-admins can suspend/reactivate delinquent organizations, export full tenant JSON compliance archives, and permanently delete non-anchor organizations with typed-slug confirmation (`tcf` anchor deletion is blocked).
- **SEO & AEO / GEO Monitoring:** `seoAeoGeoAudit.ts` runs deterministic HTML/metadata/structured-data/`robots.txt`/`sitemap.xml`/`llms.txt` checks plus Claude (`claude-sonnet-5-5`) citation-readiness analysis, persisting scorecards in `super_admin_seo_audits`.

---

## 10. Business Reporting Suite (`/reporting`)

- **Strict Tenant Scoping:** `GET /api/reporting/overview` and `GET /api/reporting/export` (CSV) filter every query (`slabs`, `bundles`, `sales_quotes`, `clients`, `stone_suppliers`, `supplier_invoices`, `movement_memos`, `material_order_codes`) by `getTenantOrgId(req)` and read Site 1 / Site 2 labels dynamically from `organization_facilities`.
- **Operational Accuracy:** Inventory valuation, pipeline/revenue totals, supplier lead times, and sales rep performance are derived strictly from active (`status = 1`) tenant records — never mocked or cross-tenant aggregated.
- **Dedicated `reports` Schema & `security_invoker = true` Views:** Read-only reporting views (`reports.inventory_summary_v`, `reports.sales_pipeline_v`, `reports.finalized_sales_v`, `reports.supplier_performance_v`, `reports.movement_audit_v`) live in the `reports` schema and MUST set `WITH (security_invoker = true)` so PostgreSQL enforces caller RLS rather than view-owner privileges. Tenant-saved report definitions live in `reports.saved_reports` (`organization_id NOT NULL`, forced RLS) and are served via `/api/reporting/saved` and `/api/reporting/views/:viewName`.
- **Finance COGS, Landed Cost, Variance & Area-Proportional Remnants:** `finance.landed_cost_allocations`, `finance.cost_layers`, `finance.cogs_entries`, `finance.pricing_variances`, and `inventory.remnants` store exact integer-cent money amounts (`bigint`) plus `currency` (default `USD`), enforce `organization_id NOT NULL`, composite tenant FKs, and forced RLS, and follow append-only snapshot semantics (never mutating historical cost layers or COGS entries). Landed costs spread across bundle slabs proportionally by square footage with exact cent conservation (largest-remainder rounding), and stone remnants split slab cost basis proportionally by area (`consumed_sqft / original_slab_sqft`).
- **Unit Conversion Hard Rule (4 Significant Digits):** `tcf.conversion_factors` stores canonical conversion factors sourced from the 1959 International Yard and Pound Agreement (`LB_TO_KG` = `0.4536` / exact `0.45359237`, `KG_TO_LB` = `2.2046` / exact `2.20462262`, `FT_TO_M` = `0.3048` / exact `0.30480000`, `M_TO_FT` = `3.2808` / exact `3.28083990`). Converted measurement outputs across the app must use 4 significant digits (`roundToSignificantDigits(value, 4)`).

---

## 11. Brand Guardrails

- The wordmark is `etch.` with the stylized `e` from `components/etch-wordmark.tsx`; reuse that component rather than retyping the letter. In the dark header and footer, `tch.` is white.
- The tagline is exactly **Your business, unsiloed.**

---

## 12. Build & Startup Guardrails

- **All API routes load before the server listens.** Route modules may be split into chunks, but must be imported at startup, never on first request: deferred loading hides routes from the sign-in coverage test.
- A package marked `external` in `artifacts/api-server/build.mjs` and used by the server must be a direct dependency of `@workspace/api-server`.
- Public web builds ship no source maps. Signed-in workspace routes, analytics, and error-reporting SDKs load separately from the public entry.
- Fix bundle-size warnings by splitting or trimming code, not by raising or hiding the threshold.

---

## 13. Dependency Guardrails

- Every import is a declared dependency. Before removing one, confirm no source, config, or CSS file references it.
- Install only from the package registry (no Git or direct-download sources). Keep `minimumReleaseAge` at one day or more; do not add exclusions beyond the existing platform packages without review.

---

## 14. Monitoring Guardrails

- Every monitor console entry names each event and what initiated it, using `logSentEvents` (`scripts/src/monitor-event-log.ts`). When the initiator cannot be known, say so; never guess.
- Console entries mask emails and remove credentials.

