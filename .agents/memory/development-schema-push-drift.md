---
name: Development schema push drift
description: A pre-existing supplier foreign key can block Drizzle schema pushes while changing unrelated organization columns.
---

When `drizzle-kit push` attempts to drop `suppliers_org_code_uq`, PostgreSQL can reject it because `procurement_plans_org_supplier_fk` depends on that index. Do not use `push-force` for an unrelated additive change.

**Why:** The development schema has a supplier uniqueness constraint that is already referenced by procurement. A broad forced push risks disturbing unrelated schema.

**How to apply:** Confirm the failed diff is unrelated to the requested change. Apply only the additive development DDL through the documented dev-side database path; keep the Drizzle schema as source of truth and let Publish handle production schema changes.
