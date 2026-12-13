---
name: Publish custom-schema migrations
description: Replit's automatic Publish schema diff only compares the public PostgreSQL schema; custom schemas must be applied via db/production-objects.sql.
---

Replit's automatic database schema comparison during Publish only diffs the `public` PostgreSQL schema. New custom schemas (such as `tcf`) and new tables or columns inside non-public schemas (`procurement`, `inventory`, `sales`, `warehouse`, etc.) are not detected by Publish (`explainSchemaDiff` reports `hasDiff: false`).

**Why:** Adding `tcf.*` tables and normalized `procurement.physical_containers` / `procurement.material_orders` tables caused production promote to crash-loop on startup when `ensureTenantRlsPolicies()` ran `ALTER TABLE "tcf"."stone_suppliers" ENABLE ROW LEVEL SECURITY` against a production DB missing the `tcf` schema.

**How to apply:** Whenever you add or alter tables/columns in any non-public PostgreSQL schema, keep `db/production-objects.sql` updated with idempotent DDL (no `ALTER ... OWNER TO` statements so `neondb_owner` stays owner) and have the user run it in the Production Database SQL console (with Enable Editing on) before publishing.
