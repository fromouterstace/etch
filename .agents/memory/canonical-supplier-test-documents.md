---
name: Canonical supplier test documents
description: The attached TH-0236/25 invoice and packing list are the canonical supplier-ingest test documents.
---

Always use `attached_assets/TH0236-25_INV_1797009084518.pdf` as the canonical test supplier invoice and `attached_assets/TH0236-25_PCK_1797009084519.pdf` as its matching test supplier packing list. The Black Diamond leather material order test ID is `126.2.THRGRABLDLTH`.

Supplier packing lists are always read from the last page up (bottom-to-top printed row order) when mapping rows to sequential bundle and slab IDs, and every mapped slab must store the exact packing-list line-item fields (`slab_no`, `slab_width`, `slab_height`, `slab_cm`, `slab_sqft`, `slab_sqm`, `slab_quantity`, `bundle_code`, `slab_net_kg`, `slab_gross_kg`, `block_code`, `slab_cost_basis`, `slab_set_retail_price`).

**Why:** The user asked that these two attached documents remain the canonical test pair, corrected the Black Diamond leather material order ID, and confirmed that packing lists are always read from the last page up (for example, `126.1.THRQTEBELPOL.1.2` maps to `slab_no 09` in `169460TH`).

**How to apply:** Base supplier-invoice and packing-list fixtures and ingest regression tests on the contents of these documents rather than invented supplier documents.
