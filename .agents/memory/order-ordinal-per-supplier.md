---
name: Order ordinal (N-one) is per-supplier
description: N-one (<ordinal><YY>) order numbering is scoped per (organization_id, supplier_code, calendar year), not organization-wide.
---

The `N-one` prefix (`126`, `226`, `326`, ...) on `order_id` (`<N-one>.<crates>.<supplier_code>`) and `material_order_id` is **supplier-specific per tenant per calendar year**.

**Why:** The user explicitly confirmed that a tenant's first 2026 order from a supplier (e.g. Bramagran `BRG`) must be `126.6.BRG` even if the tenant already has `126.7.THR` from another supplier (`THR`).

**How to apply:** Whenever computing `nextOrderOrdinalForYear(...)` in invoice ingestion, manual container/order creation, procurement planning, or onboarding, filter existing orders, supplier invoices, and procurement plans by both `organization_id` and `supplier_code`.
