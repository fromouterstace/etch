---
name: Paid invoice Den transition
description: Tax and refund-window behavior for sales invoices and their Den lifecycle.
---

The sales tax rate is used by both sales quote and invoice wizard/builders. The refund-window duration is the delay for a `sales_invoice_id` that is fully paid and currently in Den `3.0.0`; when that duration expires, it automatically moves to Den `3.0.1`.

**Why:** The user clarified these product rules while refining onboarding settings.

**How to apply:** Keep the configured tax rate in both quote and invoice calculations. Limit the automatic Den transition to fully paid invoice IDs in `3.0.0`. Confirm what a checked “no refund window” means before implementing its scheduling behavior.
