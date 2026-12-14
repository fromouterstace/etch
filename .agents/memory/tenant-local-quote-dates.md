---
name: Tenant-local quote dates
description: Date rules for tenant-owned sales quote identifiers.
---

Sales quote ID calendar dates must use the tenant's configured IANA timezone, not the API server's or a user's browser timezone.

**Why:** The user asked for quote IDs to follow the tenant's timezone after an ID was generated one calendar day ahead of the tenant's local date.

**How to apply:** When generating or sequencing date-based sales quote IDs, read the selected tenant's timezone and use it consistently for the date prefix and daily sequence.
