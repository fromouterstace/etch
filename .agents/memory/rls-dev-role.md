---
name: Dev Postgres role bypasses RLS
description: The development database role has BYPASSRLS/superuser privileges, affecting how RLS enforcement must be verified locally.
---

Never treat a passing local query as proof that PostgreSQL RLS policies block cross-tenant reads in production.

**Why:** The development PostgreSQL role has superuser/BYPASSRLS privileges, which bypasses `ENABLE` and `FORCE ROW LEVEL SECURITY` at query time.

**How to apply:** When testing or auditing tenant RLS locally, verify catalog flags (`relrowsecurity`, `relforcerowsecurity`), policy expressions in `pg_policy`, and request-scoped GUC isolation (`app.current_organization_id` and `app.tenant_rls_bypass`), in addition to explicit tenant `WHERE` filters.
