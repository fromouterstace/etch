---
name: One email per organization & mandatory seat
description: Standing product rules enforcing 1 email = 1 org/tenant and requiring every active org member to hold an active system_users seat and join via tenant-admin invitation.
---

1. **1 email = 1 org/tenant:** Each email address may belong to **only one** active organization/tenant. Reject `POST /api/onboarding/organization` and cross-org `POST /api/onboarding/invitations/:token/accept` with HTTP `409` if the user or email already has an active membership in an active organization.
2. **Every associated email must be a visible seat (`system_users`) and invited by a tenant admin:**
   - PostgreSQL enforces `organization_memberships_active_requires_seat` (`NOT is_active OR system_user_id IS NOT NULL`).
   - `tenantMiddleware.ts` (`listUserOrganizations` and `resolveTenantContextForUser`) requires an active `system_users` seat in that org and never synthesizes ghost memberships.
   - `POST /api/onboarding/invitations/:token/accept` enforces an exact case-insensitive match between `invite.email` and the signed-in user's email (HTTP `403` on mismatch).
   - Super Admin (`etch.rocks@gmail.com`) must NEVER be given a ghost membership in another tenant (such as TCF).

**Why:** The user explicitly established these rules so every email associated with a tenant is transparently visible as a seat in Governance -> System users, invited by that tenant's admin, and never leaks across organizations.

**How to apply:** Never insert an active `organization_memberships` row with `system_user_id = null`, never bypass `invite.email` matching on invite acceptance, and keep `etch.rocks@gmail.com` completely unassociated with TCF.
