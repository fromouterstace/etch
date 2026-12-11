---
name: Development schema push drift
description: A pre-existing supplier foreign key can block Drizzle schema pushes while changing unrelated organization columns.
---

When `drizzle-kit push` attempts to replace or drop `suppliers_org_code_uq`, PostgreSQL can reject it because `procurement_plans_org_supplier_fk` depends on that index. A normal push may still plan the drop after the unique key is declared by name in Drizzle. Do not use `push-force`.

**Why:** The development schema has a supplier uniqueness constraint that is already referenced by procurement. A broad forced push risks disturbing unrelated schema.

**How to apply:** Inspect the exact failed DDL and dependent FK. Preserve the supplier key and apply only the requested development schema changes through a narrowly scoped database transaction; keep Drizzle as the source of truth and let Publish handle production schema changes.
