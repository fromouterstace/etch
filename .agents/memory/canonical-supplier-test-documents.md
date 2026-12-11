---
name: Canonical supplier test documents
description: The attached TH-0236/25 invoice and packing list are the canonical supplier-ingest test documents.
---

Always use `attached_assets/TH0236-25_INV_1797009084518.pdf` as the canonical test supplier invoice and `attached_assets/TH0236-25_PCK_1797009084519.pdf` as its matching test supplier packing list. The Black Diamond leather material order test ID is `126.2.THRGRABLDLTH`.

**Why:** The user asked that these two attached documents remain the canonical test pair and corrected the Black Diamond leather material order ID.

**How to apply:** Base supplier-invoice and packing-list fixtures and ingest regression tests on the contents of these documents rather than invented supplier documents.
