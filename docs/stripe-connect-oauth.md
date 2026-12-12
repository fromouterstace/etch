# Stripe Connect OAuth for organization payments

An organization owner or admin can link a Stripe Standard account in onboarding
Step 3 or Settings → Payments. Each connection stores that organization's Stripe
`acct_...` identifier and OAuth metadata in its existing encrypted payment
configuration. etch does not store Stripe OAuth access or refresh tokens. For
payment API calls, etch uses its platform API key for the selected test/live
environment with Stripe's `Stripe-Account` header, as Stripe recommends.

## Platform setup

This OAuth flow is for **Stripe Connect Standard accounts**. It is separate from
Replit's Stripe connector and from each seller's own API secret key.

Add these Replit Secrets for the platform Stripe account:

- `STRIPE_CONNECT_LIVE_CLIENT_ID`: the platform's live Connect client ID.
- `STRIPE_PLATFORM_LIVE_SECRET_KEY`: the platform's live secret API key.
- `STRIPE_CONNECT_TEST_CLIENT_ID`: the platform's test/development Connect client ID.
- `STRIPE_PLATFORM_TEST_SECRET_KEY`: the platform's test secret API key.

Live and test values must come from the matching Stripe mode. The seller's API
keys are not needed for OAuth. Use the live pair for real seller accounts and
the test pair for test accounts.

In the Stripe Dashboard, configure Connect OAuth for the platform and register
the exact HTTPS callback displayed in Settings → Payments:

`https://<published-app-domain>/api/oauth/stripe/callback`

The published URL is required for live authorization. Development and published
hosts are different; register the published HTTPS callback for production.

## Tenant authorization

The Connect button requests Stripe's `read_write` scope. Signed, expiring state
binds the callback to the initiating user, organization ID and slug, mode, and
allowlisted return path. An HttpOnly same-site cookie must match that state.
Callbacks require the same current authenticated owner/admin and tenant.
Authorization results must contain an `acct_...` account ID and match the
requested test/live mode before the payment configuration changes.

Disconnect attempts Stripe's OAuth deauthorization endpoint and clears only the
current organization's local payment config. Its response distinguishes whether
Stripe confirmed revocation.

## Payments and webhooks

New OAuth-linked hosted checkout sessions use the platform key and the saved
connected account ID. Existing manually configured Stripe secret keys and
account IDs continue to work as a fallback. Payment reconciliation still uses
the existing per-organization webhook endpoint and its webhook signing secret;
OAuth does not create or register that webhook automatically.

Automated tests cover authorization URL construction, state validation, mode
matching, tenant binding, saved account IDs, Stripe account headers, revocation,
and failure paths. They do not authorize a real Stripe account or make a real
charge.
