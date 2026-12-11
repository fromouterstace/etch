# etch / NQT Domain Canon & Engineering Guardrails

Authoritative engineering reference translating the **NQT Foundational Standards** (`attached_assets/etch_Foundational_Standards_1796954323805.pdf`) and operational invariants into concrete API, database, and UI rules.

---

## 1. Canonical Identifier Standards

| Entity | Format | Example | Source of Truth |
| --- | --- | --- | --- |
| Birthstone Code | `<SUP><CLASS><SPECIES><FINISH>` (12 uppercase chars) | `THRQTETAJPOL` | `buildBirthstoneCode` in `nqt-standards.ts` |
| Physical Container | Normalized alphanumeric (no spaces/hyphens) | `FCIU6384095` | Normalized from `container_number` |
| Supplier Order Code | `<orderOrdinal>.<totalCrates>.<SUP>` | `126.7.THR` | `invoice-ingest.ts` |
| Supplier Invoice ID (`supplierInvoiceRef`) | `<CONTAINER>_<orderCode>` | `FCIU6384095_126.7.THR` | `birthstones.ts` |
| Supplier Packing List ID (`supplierPackingListRef`) | `<CONTAINER>_<orderOrdinal>.<totalCrates+1>.<SUP>` | `FCIU6384095_126.8.THR` | `birthstones.ts` |
| Material Order (`qbrContainerId`) | `<orderOrdinal>.<materialCrates>.<BIRTHSTONE>` | `126.3.THRQTETAJPOL` | `invoice-ingest.ts` |
| Bundle ID (`qbrBundleId`) | `<materialOrderCode>.<bundleSeq>` | `126.3.THRQTETAJPOL.2` | `invoice-ingest.ts` / `buildBundleQbr` |
| Slab ID (`qbrSlabId`) | `<qbrBundleId>.<slabSeq>` | `126.3.THRQTETAJPOL.2.1` | `invoice-ingest.ts` / `buildSlabQbr` |
| Sales Quote ID | `<INITIALS>_MMDDYY_<dailySeq>` | `SB_040126_1` | `buildQuoteCode` |
| Sales Invoice ID | `<dailySeq>_MMDDYY_<INITIALS>` | `1_040126_SB` | `buildInvoiceCode` |
| Transaction ID | `<Sales_Invoice_ID>_MMDDYY_HHMMSS` | `1_040126_SB_040126_153045` | `buildTransactionId` |

---

## 2. Den Taxonomy & 23-Stage Lifecycle (`-2..20`)

Every active slab and bundle must obey **Warehouse/Den Parity**: `whId === Number(denCode.split(".")[0])`.

| Facility (`whId`) | Physical Dens | Virtual / Dynamic Dens | Stages |
| --- | --- | --- | --- |
| **OTW (`0`)** | — | `0.0.0` – `0.0.6` (Procurement and transit milestones) | `-2` – `4` |
| **HOU (`1`)** | `1.0.0` (HOU-IN), `1.0.1` (HOU-DELTA), `1.0.2` (HOU-HOLD-IN), `1.(1-10).(0-9)` (Zones 1–10) | `1.11.<bundle_id>` (HOU-HOLD-OUT), `1.12.<bundle_id>` (HOU-OUT), `1.13.<bundle_id>` (En Route to TCF) | `5` – `11` |
| **TCF (`2`)** | `2.0.0` (TCF-IN), `2.0.1` (TCF-DELTA), `2.0.2` (TCF-HOLD-IN), `2.(1-10).(0-9)` (Showroom Zones 1–10) | `2.11.<sales_quote_id>`, `2.12.<sales_invoice_id>`, `2.13` (In Payment) | `12` – `18` |
| **SOLD (`3`)** | — | `3.0.0` (Sold), `3.0.1` (Closed / Final) | `19` – `20` |

### Mandatory Grid & Site Reporting Rules
- **All 10 physical zones** (`1.1.0–1.10.9` and `2.1.0–2.10.9`) must always render in the Interactive Warehouse Grid, along with dedicated Virtual Bundle Dens (`1.11 · 1.12 · 1.13`) under HOU and Virtual Quote / Invoice Dens (`2.11 · 2.12 · 2.13`) under TCF.
- **Site totals must sum to Total Slabs:** `Site OTW (whId=0) + Site HOU (whId=1) + Site TCF (whId=2) + Sold (whId=3) === Total Slabs`. Never omit TCF intake/hold stages (`12`, `13`, `14`) from Site TCF.

---

### Procurement Den Milestones
- **Den `0.0.0`, stage `-2` — “Open; Ordered”:** This is the first supplier-order lifecycle milestone. A plan saved from the Procurement page is an internal planning record only; saving it does not send an order or create inventory.
- **Den `0.0.1`, stage `-1` — “Approved Material Orders; Awaiting Export”:** This is the next supplier-order milestone. Approving a saved plan is an internal action only; it does not contact the supplier or create inventory. In the Procurement flow, the verified supplier invoice workflow remains the point where operational records for the shipment are created.
- **Dens `0.0.2`–`0.0.6`, stages `0`–`4`:** Track actual shipment progress from en route to the port of unloading through en route to Houston.
- Keep `0.0.0` and `0.0.1` distinct from physical warehouse locations. They are virtual supplier-order milestones under facility `0` (OTW).

---

## 3. Warehouse Den Drawer Guardrails

- **Procurement page:** Show plans at `0.0.0` and `0.0.1` separately from inventory-backed supplier orders. Plan save/approval must not create active containers, bundles, or slabs; the Den map continues to report operational inventory-backed orders.
- **Operational supplier orders at `0.0.1`–`0.0.6`, `1.0.0`, and `1.0.1`:** Render parent Supplier Order cards with nested Material Orders and stage-advance / Claude packing-list ingest actions.
- **Den `1.0.2` (HOU-HOLD-IN):** Render **only** the bundles currently in `1.0.2` with their crate/block codes, nested packing-list slabs, and destination move controls. Never wrap Den `1.0.2` bundles inside parent order or material order cards. Display the badge count in `bundles`, not `orders`.
- **Dens `1.(1-10).(0-9)`, `1.11`–`1.13`:** Group slabs by `bundleId` into bundle cards with nested clickable slabs sorted strictly by `slabSeq` ascending. Include the destination selector and **Move bundle** button (`1.0.2`, `1.(1-10).(0-9)`, `1.11.<bundle_id>`, `1.12.<bundle_id>`, `1.13.<bundle_id>`, `2.0.0`) on every bundle card in stages `7..11`.
- **Den `2.0.0` (TCF-IN):** Render each bundle card with its nested slabs and an **Accept bundle & move to 2.0.1** button that advances the bundle and its nested slabs to stage `13` (`2.0.1` TCF-DELTA).
- **Den `2.0.1` (TCF-DELTA):** Render a **Confirm bundle details with Claude** button that verifies the bundle and every nested slab against the linked supplier packing list and supplier invoice, displays per-slab and total cost (`$/ft²` and `$`) alongside editable `sales_quote_price`, and once verified unpacks the slabs into Den `2.0.2` (stage `14`, TCF-HOLD-IN).
- **Dens `2.0.2` & `2.(1-10).(0-9)` (TCF-HOLD-IN & TCF-LOCATION):** Render **individual unpacked slab cards** (not grouped by bundle) with quote price, sq ft, stage, and a per-slab destination selector + **Move slab** button supporting `2.0.2` and all `2.1.0`–`2.10.9` TCF Showroom Dens (disabled/hidden when locked by an active Sales Quote).
- **Sales Quote ID (`sales_quote_id`):** `ABCMMDDYYYYN` — 3-letter sales rep initials on the left + 8-digit date (`MMDDYYYY`) + daily quote number `N` on the right (e.g. `SBR121020261`).
- **Sales Invoice ID (`sales_invoice_id`):** `NMMDDYYYYABC` — daily sequence `N` + 8-digit date (`MMDDYYYY`) + 3-letter sales rep initials on the right (e.g. `112102026SBR`).
- **Sales Quote Builder (`/sales-quote-builder`):** Opening the builder automatically starts an Open Sales Draft (`stage = -1`). Attaching any showroom slab from `2.(1-10).(0-9)` immediately locks `activeQuoteId`, saves `originalDenCode`, and moves the slab to temporary hold Den `2.0.2` (removing it from other reps and public `/onsite-inventory`). Removing a slab or cancelling an unfinalized draft restores each slab to its saved `originalDenCode`. Finalizing applies any discount, bundles all attached slabs into `2.11.<sales_quote_id>` (`stage = 16`), emails the quote via Replit's built-in Gmail integration, and stores the quote in the sales rep's Personal Dashboard.
- **Sales Invoicing (`/sales-invoicing`):** Clicking **Create a Sales Invoice** lets the rep search/create and select a client, choose an open Sales Quote (`stage = 1`) for that client, optionally add available showroom slabs from `2.(1-10).(0-9)`, and finalize — assigning `sales_invoice_id = NMMDDYYYYABC` (daily sequence `N` per rep + `MMDDYYYY` + 3-letter rep initials `ABC`), moving every attached slab into **`2.12.<sales_invoice_id>`** (`stage = 17`), and emailing the itemized final invoice (including Sales Tax, Payment Processing Fee, and Cash Price) via Replit's built-in Gmail integration.
- **Public Showroom Page (`/onsite-inventory` & `GET /api/public/onsite-inventory`):** Public, unauthenticated showroom catalog displaying **only** active, unheld stage-15 slabs in Dens `2.(1-10).(0-9)` (never intake `2.0.x`, quoted `2.11–2.13`, HOU `1.x.x`, OTW `0.x.x`, or sold `3.x.x`, and never exposing internal supplier cost or quote PII). Connects directly to the company website (`COMPANY_WEBSITE_URL`, defaulting to `https://texascounterfitters.com`) and supports `?embed=1` for iframe embedding on the company website.

---

## 4. Hierarchy, SSOT & Soft-Delete Guardrails

1. **1 Physical Container -> N Material Orders -> M Bundles -> K Slabs:**
   - The `containers` table holds one row per Birthstone material line (using `-1..-N` suffixes on `container_number` for DB uniqueness).
   - UI views (`/inventory`, `/suppliers/:supplierName`) must group by normalized physical container (`FCIU6384095`) for the **Containers** tab and KPI counts, and display the individual Birthstone lines under **Material Orders**.
2. **Soft-Delete Only (`status = -1`):**
   - Never hard-delete inventory rows.
   - Never leave an active (`status = 1`) bundle with `0` active slabs or an active container with `0` active bundles/slabs.
3. **Supplier Page Document Parity:**
   - Both **Invoices** and **Packing Lists** must have dedicated tabs and KPI counts on `/suppliers/:supplierName`, each linking to its stored PDF via its canonical ID (`supplierInvoiceRef` / `supplierPackingListRef`).

---

## 5. Claude Ingestion & Commit Guardrails

- **Stage 6 -> Stage 7 Gate:** Advancing an order from `1.0.1` to `1.0.2` requires a committed packing list whose `supplier_packing_list_items` map 100% of the order's active slabs.
- **Deterministic Commit Revalidation:** `POST /api/suppliers/commit-packing-list` verifies an HMAC-signed analysis token and re-runs `comparePackingList`. It must preserve each row's original `rowNumber` and sort `slabItems` back by `rowNumber` ascending before revalidating so the assignment hash matches the initial ingest.

---

## 6. Auth & Preview Guardrails

- Keep `cors({ credentials: true, origin: true })` in `artifacts/api-server/src/app.ts`.
- Keep `/`, `/login`, and `/login?mode=trial` aligned to the `etch` landing/login design with top-right "Log In" and "Start your Organization's Freeish Trial" buttons.
- Never display internal authentication provider names in user-facing UI text.
