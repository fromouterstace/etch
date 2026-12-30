# CodeQL alert triage

This record covers the 25 high-severity CodeQL alerts pasted on December 30, 2026. Confirmed issues were fixed in code; false positives are documented with the relevant control. No blanket scanner suppressions were added.

## Confirmed fixes

| Alert | Disposition |
| --- | --- |
| #89, #88 | Added bounded per-process limits to public authentication entry points: 60 requests per minute per key, with `429`, `Retry-After`, and rate-limit headers. |
| #60, #59 | Added a separate 300-per-minute per-key limiter before both platform-admin routers and their authorization middleware. |
| #87 | Replaced trailing-slash regex normalization with a character check and bounded loop. |
| #86 | Replaced the admin email regex with bounded, explicit address validation. |
| #85 | Replaced the invitation email regex with the same validator. |
| #84 | Replaced supplier slug regex processing with a character scan and reject supplier route values over 256 characters before lookup. |
| #83, #82, #81, #68 | Replaced HTML extraction and empty-shell regexes with linear scanning and string checks that skip executable/raw-text blocks and emit normalized text. |
| #80 | Replaced invitation slug regex processing with a character scan and a 40-character output bound. |
| #79 | Stage resolver lookup now requires an own-property key whose value is a function before calling it. |
| #76 | Invoice commit now caps lines, bundles, and slabs in the OpenAPI/Zod contract and rechecks aggregate totals before any database write. |
| #69 | SEO HTML text extraction now uses the same scanner instead of tag-removal regexes. |
| #67 | Google Drive query construction escapes backslashes, apostrophes, and control characters in both folder names and parent IDs. |
| #66 | HTML entities are decoded at most once while scanning, so already-decoded text is not fed through a second unescape pass. |

The HTML scanner is linear in input size, limits JSON-LD capture to 20 blocks of at most 200,000 characters each, and retains the canonical TH-0236/25 supplier text. Existing public-fetch and request-size limits still apply.

## Verified false positives

| Alert | Evidence and rationale |
| --- | --- |
| #77 | The app mounts CSRF middleware after authentication and before `/api` routes. Unsafe session-cookie requests require the matching `X-CSRF-Token` and use timing-safe comparison; safe methods and bearer-token requests are intentionally exempt. Unit tests cover rejection, acceptance, and safe reads. |
| #71, #70 | The flagged Stripe and Square cookies hold short-lived, HMAC-authenticated OAuth `state`, not provider access or refresh credentials. They are host-only, `HttpOnly`, `SameSite=Lax`, and `Secure` in production, expire after 15 minutes, and callbacks require exact cookie/state equality plus the current user, organization, and role. The state payload is base64-readable and contains identifiers, but it does not contain provider credentials. Persisted Square and QuickBooks access/refresh tokens use AES-256-GCM; Stripe OAuth stores account metadata and relies on secret-managed platform credentials. |
| #64, #63, #62, #61 | These findings point to HMAC-SHA-256 used to sign and verify Stripe, Square, and QuickBooks OAuth state. The code compares signatures in constant time and enforces state expiry and context checks. HMAC is a message-authentication code here, not a password hash; no password-hashing algorithm is involved. |

## Scope and operational note

The rate limiters keep bounded in-memory buckets and do not write to PostgreSQL. Their keys use Express's current `req.ip`/socket address and the platform-admin user ID when available. The app does not manually trust `X-Forwarded-For`; verify that the deployed proxy chain makes `req.ip` represent the original client before treating these as per-client limits. Buckets are also process-local, not shared across server replicas. A shared edge or distributed limiter is needed for a global per-client ceiling across replicas.

No tenant data, provider, Drive, or production operations were performed. GitHub alert statuses were not changed; the documented false positives can be dismissed there with these rationales after the code changes are published and rescanned.
