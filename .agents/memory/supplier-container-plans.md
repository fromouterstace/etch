---
name: Supplier container plan boundary
description: The operational boundary between planned supplier loads and received inventory.
---

Supplier container plans are estimate-only drafts. They must not create active containers, bundles, slabs, warehouse counts, purchase orders, or supplier messages. Material estimates use the supplier's current Birthstone catalog rate when a plan is saved. Verified supplier invoice ingestion remains the only path from a planned shipment to operational receiving records.

**Why:** The user asked staff to plan multi-material loads before an invoice arrives while keeping the existing invoice review and receiving workflow authoritative.

**How to apply:** Keep draft storage/API separate from inventory entities. Do not promote a draft automatically; if a future workflow links a plan to a shipment, require the existing verified invoice flow to create operational records.
