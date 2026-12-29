---
name: Database roles can bypass RLS
description: Development and production audit database roles may bypass RLS, so policy metadata alone does not prove runtime isolation.
---

Never infer production RLS enforcement from passing local queries or policy metadata alone.

**Why:** The development PostgreSQL role has superuser/BYPASSRLS privileges. A production read-only database inspection on 2026-12-29 reported `neondb_owner` with `BYPASSRLS=true` and `rolsuper=false`; that query role does not by itself prove which role the published app uses. A role with `BYPASSRLS` skips policies even when tables use `FORCE ROW LEVEL SECURITY`.

**How to apply:** Verify the published app's actual database role is not superuser or `BYPASSRLS`, then check `relrowsecurity`, `relforcerowsecurity`, policy expressions, request-scoped GUC isolation (`app.current_organization_id` and `app.tenant_rls_bypass`), and explicit tenant filters.
