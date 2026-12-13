---
name: Real operational metrics only
description: DAU/WAU/MAU, signups, audit logs, and operational metrics must never contain synthetic or leaked test data.
---

DAU/WAU/MAU, organization counts, incomplete signups, and operational metrics must only report real user and business data — never synthetic or leaked automated-test records.

**Why:** Automated tests run against the development database; leftover `test-*` activity events, `@example.test` audit rows, or `test-org-*` records inflate DAU/WAU/MAU and pollute the Master Admin Console. The user explicitly stated: "DAU/WAU/MAU MUST NEVER REPORT INCORRECT DATA/SYNTHETIC DATA. Operational data MUST REPORT REAL DATA."

**How to apply:** Always clean up `user_activity_events`, `platform_admin_audit_events`, and test organizations in test helpers (`createTestSession().cleanup()` and `createTestOrganization().cleanup()`), and verify after running tests that zero `test-*` rows remain in dev tables.
