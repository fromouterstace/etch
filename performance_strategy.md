# Performance Strategy

## Hot paths
- **Global middleware chain** (`authMiddleware` → `requireTenant` → `tenantRlsContextMiddleware` → `requireActiveTrialForWrites` → `organizationRateLimitMiddleware`) — runs on every authenticated tenant API request; sensitive to remote PostgreSQL RTT (~55–70ms/round-trip in deployment).
- **Session bootstrap**: `GET /api/auth/user`, `GET /api/auth/providers`.
- **Page-load burst endpoints**: `GET /api/slabs`, `GET /api/bundles`, `GET /api/containers`, `GET /api/physical-containers`, `GET /api/inventory/rollups`, `GET /api/quotes`, `GET /api/clients`, `GET /api/ship-to-contacts`, `GET /api/settings`, `GET /api/settings/facilities`, `GET /api/governance/users`, `GET /api/onboarding/status`.
- **Sales quote & invoice lifecycle**: `POST /api/quotes/draft`, `PATCH /api/quotes/:id/contact`, `PATCH /api/quotes/:id/ship-to`, `POST /api/quotes/:id/attach-slab`, `POST /api/quotes/:id/finalize`, `POST /api/invoices/:quoteId/finalize`, `POST /api/invoices/:invoiceId/payments`.
- **Warehouse & reporting**: `GET /api/dens/map`, `GET /api/dashboard/summary`, `GET /api/sales/:username/dashboard`, `GET /api/reporting/*`, `GET /api/public/showroom/:slug`.

## Large / growing tables
- `inventory.slabs` (up to 25,000+ active rows per Pro tenant; unlimited on Enterprise)
- `operations.movement_memos` (append-only audit log written on every container, bundle, and slab transition)
- `inventory.bundles` and `procurement.supplier_packing_list_items`
- `sales.sales_quotes`, `sales.quote_line_items`, `sales.sales_invoices`, `sales.sales_invoice_items`
- `payments.payment_transactions`
- `tenants.organization_memberships` (queried on every authenticated request)

## Dismissed categories
- (None yet)
