---
name: One email per organization
description: Standing product rule enforcing a 1:1 mapping between an email address and an organization/tenant.
---

Each email address may belong to **only one** active organization/tenant (`1 email = 1 org/tenant`).

**Why:** The user explicitly established this product rule so an email never mixes two tenants' workspaces, cookies, or data.

**How to apply:** Reject `POST /api/onboarding/organization` and cross-org `POST /api/onboarding/invitations/:token/accept` with HTTP `409` when the user ID or email already has an active membership in an active organization, and block creating a second org on `/onboarding` unless the user signs out and authenticates with a different email.
