---
name: CSP framing policy
description: Production framing boundary for public showrooms and authenticated app pages.
---

Production uses `frame-ancestors 'self'`. Public showroom pages remain reachable by direct URL, but customer-owned sites cannot embed them in iframes. Development CSP may additionally allow Replit preview origins so the workspace preview continues to load.

**Why:** The user chose self-origin-only framing to reduce clickjacking exposure on authenticated pages, accepting that external showroom embeds stop working.

**How to apply:** Keep public pages shareable as links, do not emit iframe snippets or promise customer-site embedding, and keep production `frame-ancestors` self-only. If embeds are reconsidered, do not restore a wildcard HTTPS ancestor; first build validated per-tenant origins and per-response framing.
