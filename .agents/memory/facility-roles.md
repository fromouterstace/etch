---
name: Facility Roles (Site 1 vs Site 2)
description: Site 1 (HOU for TCF) is a nonpublic-facing warehouse; Site 2 (TCF for TCF) is a public-facing retail storefront.
---

Site 1 (`wh_id = 1`, e.g. `HOU` for Texas Counter Fitters) is a **nonpublic-facing warehouse** (port/staging/storage). Its inventory must never be exposed on public showroom endpoints.

Site 2 (`wh_id = 2`, e.g. `TCF` for Texas Counter Fitters) is a **public-facing retail storefront** whose available stage-15 slabs power `/showroom/:slug`.

**Why:** The user clarified this distinction explicitly for multi-tenant facility modeling so labels, UI badges, and Claude AI prompts treat Site 1 as a nonpublic warehouse and Site 2 as a public retail storefront dynamically from `organization_facilities`.

**How to apply:** Never hardcode `HOU` or `TCF` in UI labels or AI prompts; read Site 1 (`wh_id = 1`) and Site 2 (`wh_id = 2`) names, codes, and zone counts from `organization_facilities`.

Symmetric Zone 0 pipeline Dens (`X.0.0–X.0.6`) never collide with physical zones `1..N`:
- Site 1: `1.0.3` expands physical bays `1.(1-N).(0-M)`; outbound bundle Dens are `1.0.4.<bundle_id>` (stage 9), `1.0.5.<bundle_id>` (stage 10), `1.0.6.<bundle_id>` (stage 11).
- Site 2: `2.0.3` expands physical bays `2.(1-N).(0-M)`; sales Dens are `2.0.4.<sales_quote_id>` (stage 16), `2.0.5.<sales_invoice_id>` (stage 17), `2.0.6` (stage 18).
