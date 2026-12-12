---
name: Paid invoice Den transition
description: Tax and refund-window behavior for sales invoices and their Den lifecycle.
---

The sales tax rate is used by both sales quote and invoice wizard/builders. The refund-window duration is the delay for a `sales_invoice_id` that is fully paid and currently in Den `3.0.0`; when that duration expires, it automatically moves to Den `3.0.1`. If no refund window is offered, the invoice stays in `3.0.0` for a manual move.

Issued invoices snapshot the refund-window setting so changing an organization's later policy does not change terms for an existing invoice. The window begins at full payment (`paid_at`).

**Why:** The user clarified these product rules while refining onboarding settings.

**How to apply:** Keep the configured tax rate in both quote and invoice calculations. Snapshot refund-window hours when the invoice is issued and measure them from full payment. Limit the automatic Den transition to fully paid invoice IDs in `3.0.0` with a configured non-null window. A checked “no refund window” must leave the invoice in `3.0.0` for manual movement.
