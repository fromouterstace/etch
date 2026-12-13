---
name: Canonical etch IDs for file & folder organization
description: Standing rule to always use canonical order_id, supplier_invoice_id, and supplier_packing_list_id instead of vendor invoice numbers.
---

Always use canonical etch identifiers (`order_id`, `supplier_invoice_id`, `supplier_packing_list_id`) — never vendor document numbers like `TH-0236-25` — when naming folders, Google Drive paths, file prefixes, or document references.

**Why:** The user explicitly corrected using `TH-0236-25` in Google Drive paths; vendor reference numbers are secondary metadata while canonical etch IDs (`126.7.THR`, `FCIU6384095_126.7.THR`, `FCIU6384095_126.8.THR`) are the SSOT keys across inventory, finance, and storage.

**How to apply:** Organize tenant Google Drive folders under `etch-tenants/tenant_{org_id}_{slug}/orders/{order_id}/` and anchor invoice/packing-list documents with their canonical `supplier_invoice_id` and `supplier_packing_list_id`.
