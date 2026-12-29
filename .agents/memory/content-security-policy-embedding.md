---
name: CSP for customer embeds
description: Current CSP framing tradeoff for tenant public showroom and onsite-inventory iframe embeds.
---

The deployment CSP permits HTTPS sites to frame the app because onboarding generates iframe snippets for tenant showroom and onsite-inventory pages, while customer-owned website origins are not currently allowlisted in organization settings.

**Why:** The app is a static deployment and needs to embed on customer-owned sites with unknown origins. A self-only `frame-ancestors` policy would break that product flow; deployment header rules cannot safely express a tenant-specific parent origin here.

**How to apply:** Keep the HTTPS ancestor allowance until validated tenant embed origins can be persisted and served per public embed response. Then narrow framing to that tenant's origin and keep authenticated app routes self-only.
