# Square onboarding connection

The organization's owner or admin connects Square in onboarding Step 3.
They authorize etch on Square and return to `/onboarding?step=3` with a
connection result. Authorization cancellation or failure leaves the existing
payment configuration unchanged. In an embedded preview, Square opens in a new
tab; the callback resumes the wizard in that tab.

## One-time platform setup

Create an **etch application** in the Square Developer Console. This is separate
from connecting an individual seller through a workspace connector.

- Add `SQUARE_OAUTH_CLIENT_ID` (Square Application ID) and
  `SQUARE_OAUTH_CLIENT_SECRET` (Square Application Secret) using workspace Secrets
  for live connections.
- For sandbox testing, separately add `SQUARE_OAUTH_SANDBOX_CLIENT_ID` and
  `SQUARE_OAUTH_SANDBOX_CLIENT_SECRET`. Live credentials are not reused on the
  sandbox host. A legacy sandbox-prefixed default ID is accepted only in sandbox.
- Register the exact HTTPS callback URL shown under Settings → Payments:
  `/api/oauth/square/callback` on the relevant app host. Development and published
  hosts differ; configure the published callback before enabling live onboarding.
- Select **Live account** for real sellers and **Sandbox test** for test sellers.
  The button stays disabled until that environment has both application values.

Tenant admins never enter or share the etch application's secret. Each seller's
OAuth access token, refresh token, merchant ID, and expiry are encrypted in that
tenant's existing payment configuration. The first active Square location is
selected automatically; Settings allows adjusting the Location ID for businesses
with multiple locations.

## Security and lifecycle

Start, callback, status, and disconnect use the authenticated tenant gate.
Connection changes require owner/admin privileges. Signed 15-minute state includes
the initiating user, organization ID, slug, environment, and allowlisted return
path, and must match an HttpOnly browser cookie. The callback rechecks current
membership and active seat. It never uses a trusted cross-tenant bypass.

Tokens are exchanged server-side with timeouts. A missing active location fails
the connection rather than marking an unusable account connected. Updates include
the organization ID predicate and run in its RLS transaction. Logs contain only
the connection outcome and organization ID, never authorization codes or tokens.

OAuth credentials refresh on payment-provider load within five minutes of expiry.
Revoked or missing refresh authorization fails explicitly and requires reconnecting.
Disconnect clears the local credentials; it does not revoke etch in the seller's
Square dashboard.

## Verification

`square-oauth.test.ts` exercises signed state boundaries, role and session
requirements, browser and tenant binding, cancellation, encrypted tenant-scoped
storage, exchange failure, and refresh with mocked Square responses.
`payment-providers.test.ts` retains authorization URL contracts.
Smoke checks require unauthenticated Square endpoints to reject access.

Live seller consent and real charges are not exercised by automated tests.
