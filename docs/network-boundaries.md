# Network Boundaries

## Inbound access

- The public landing page, public showrooms, and verified webhook endpoints remain reachable.
- Browser API requests are same-origin by default. Additional browser origins must be listed as exact HTTPS origins in `CORS_ALLOWED_ORIGINS`.
- Cross-site browser requests with an unapproved `Origin` are rejected before route handling. Protected API routes still require their existing authentication and tenant checks.
- OAuth callback URLs use only hosts listed in `REPLIT_DOMAINS` or `REPLIT_DEV_DOMAIN`; unrecognized `Host` and forwarded-host values are rejected. Return paths are restricted to same-origin paths, and provider redirects must match the provider's exact HTTPS origin.

## Server outbound access

The API entry point installs a host allowlist for global `fetch`. The allowlist includes only the app's current integration endpoints:

- Replit identity and configured Replit connector host.
- Google and Microsoft identity endpoints.
- Stripe and Square.
- QuickBooks / Intuit.
- Resend and Postmark.
- OpenStreetMap Nominatim.
- Google Cloud Storage.
- Anthropic's configured Replit integration host.
- Sentry's configured DSN host.
- The local Replit object-storage sidecar at `127.0.0.1:1106`.

Redirects from ordinary server `fetch` calls are blocked. New integrations must add their exact host and a focused test; do not add wildcard hosts or user-controlled hosts.

## User-supplied website URLs

Inventory onboarding and SEO audits use a separate public-website fetcher. It rejects credentials, local/private/reserved addresses, nonstandard ports, DNS answers that include private addresses, unsafe redirects, HTTPS-to-HTTP redirects, oversized responses, and excessive redirects. It pins each resolved public address for the request and sends no cookies or authorization headers.

SlabWare inventory reads are limited to HTTPS subdomains of `slabware.com`, reject redirects, and disable ambient proxy settings.
The host allowlist only admits the three method/path pairs used by the importer: `GET /FullInventory.aspx`, `POST /FullInventory.aspx/ObterListaBundles`, and `POST /FullInventory.aspx/DetalheBundleNovo`. Other methods, query strings, redirects, and paths are blocked. Photo URLs are emitted as references; the importer does not download those images.

## Browser outbound access

The web app emits a `connect-src` policy for same-origin API traffic and the configured storage, identity telemetry, error telemetry, and Google tag endpoints. It includes the configured PostHog and Sentry origins when present. Remote images remain available because supplier and slab photos may be hosted on customer-controlled public websites; `connect-src` does not govern image loads.

## Limits

These controls govern browser `connect-src`, application `fetch`, and the explicit public-URL fetch paths. They are not an operating-system egress firewall: native socket clients and third-party SDKs that do not use global `fetch` can make their own connections. The published deployment still needs a platform-level egress policy to guarantee that no unlisted network connection can leave the process. Keep public-page access enabled unless deployment visibility is intentionally changed.
