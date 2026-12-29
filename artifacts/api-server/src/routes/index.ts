import { Router, type IRouter } from "express";
import healthRouter from "./health";
import { requireAuth, requireTenant } from "../middlewares/tenantMiddleware";
import { requireActiveTrialForWrites } from "../middlewares/trialEnforcementMiddleware";
import { organizationRateLimitMiddleware } from "../middlewares/rateLimitMiddleware";
import { tenantRlsContextMiddleware, trustedRlsContextMiddleware } from "../middlewares/rlsContextMiddleware";

// Routes load as separate chunks, but all of them before the server starts, so a
// broken route fails at boot and every route is visible to the auth coverage tests.
const [
  { default: dashboardRouter },
  { default: salesDashboardRouter },
  { default: birthstonesRouter },
  { default: inventoryRouter },
  { default: quotesRouter },
  { default: salesQuoteBuilderRouter },
  { default: salesInvoicingRouter },
  { default: governanceRouter },
  { default: invoiceIngestRouter },
  { default: packingListIngestRouter },
  { default: bundleConfirmRouter },
  { default: publicInventoryRouter },
  { default: settingsRouter },
  { default: billingRouter },
  { default: onboardingRouter },
  { default: onboardingAssistantRouter },
  { default: invitationsRouter },
  { default: superAdminRouter },
  { default: superAdminSupportRouter },
  { default: superAdminOperationsRouter },
  { default: squareOAuthRouter },
  { default: stripeOAuthRouter },
  { default: quickbooksOAuthRouter, quickbooksOAuthCallbackRouter },
  { default: authRouter },
  { default: storageRouter },
  { default: tenantFilesRouter },
  { default: clientsRouter },
  { default: procurementRouter },
  { default: shipmentDocumentsRouter },
  { default: bundlePhotosRouter },
  { default: reportingRouter },
  { default: financeRouter },
  { default: financeCostingRouter },
  { default: paymentsFinanceRouter },
] = await Promise.all([
  import("./dashboard"),
  import("./sales-dashboard"),
  import("./birthstones"),
  import("./inventory"),
  import("./quotes"),
  import("./sales-quote-builder"),
  import("./sales-invoicing"),
  import("./governance"),
  import("./invoice-ingest"),
  import("./packing-list-ingest"),
  import("./bundle-confirm"),
  import("./public-inventory"),
  import("./settings"),
  import("./billing"),
  import("./onboarding"),
  import("./onboarding-assistant"),
  import("./invitations"),
  import("./super-admin"),
  import("./super-admin-support"),
  import("./super-admin-operations"),
  import("./square-oauth"),
  import("./stripe-oauth"),
  import("./quickbooks-oauth"),
  import("./auth"),
  import("./storage"),
  import("./tenant-files"),
  import("./clients"),
  import("./procurement"),
  import("./shipment-documents"),
  import("./bundle-photos"),
  import("./reporting"),
  import("./finance"),
  import("./finance-costing"),
  import("./payments-finance"),
]);

const router: IRouter = Router();

// Prevent browser/proxy 304 ETag caching across organization switches on auth & tenant APIs
router.use((req, res, next) => {
  if (!req.path.startsWith("/public/") && req.path !== "/healthz") {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Vary", "Cookie");
  }
  next();
});

// Pre-tenant onboarding routes that validate their own public token/state use a trusted RLS transaction.
// Auth routes manage their own narrow RLS transactions only when authenticated and touching RLS-protected tables.
router.use((req, res, next) => {
  const authenticatedOnboardingRoute =
    req.path === "/onboarding/audit-public-inventory" ||
    req.path === "/onboarding/seed-inventory" ||
    req.path === "/onboarding/status" ||
    req.path === "/onboarding/assistant/auto-distribute";
  if (req.path.startsWith("/onboarding") && !authenticatedOnboardingRoute) {
    trustedRlsContextMiddleware(req, res, next);
    return;
  }
  next();
});

// Public & pre-tenant routes (health, public showroom, OIDC auth handshake, onboarding/invites, OAuth callbacks)
router.use(healthRouter);
router.use(publicInventoryRouter);
router.use(authRouter);
router.use(quickbooksOAuthCallbackRouter);
router.use(onboardingRouter);
router.use(onboardingAssistantRouter);

// Super-admin support console requires authenticated super-admin user (independent of tenant suspension)
router.use(superAdminSupportRouter);
router.use(superAdminOperationsRouter);
router.use(superAdminRouter);

// All operational API routes require an authenticated session, active tenant membership,
// and an active (non-expired) trial or paid subscription for mutating writes.
router.use(requireAuth, requireTenant, tenantRlsContextMiddleware, requireActiveTrialForWrites);
router.use(organizationRateLimitMiddleware);

router.use(storageRouter);
router.use(tenantFilesRouter);
router.use(bundlePhotosRouter);
router.use(clientsRouter);
router.use(procurementRouter);
router.use(shipmentDocumentsRouter);
router.use(dashboardRouter);
router.use(birthstonesRouter);
router.use(invoiceIngestRouter);
router.use(packingListIngestRouter);
router.use(bundleConfirmRouter);
router.use(inventoryRouter);
router.use(salesQuoteBuilderRouter);
router.use(salesInvoicingRouter);
router.use(quotesRouter);
router.use(settingsRouter);
router.use(billingRouter);
router.use(invitationsRouter);
router.use(squareOAuthRouter);
router.use(stripeOAuthRouter);
router.use(quickbooksOAuthRouter);
router.use(governanceRouter);
router.use(salesDashboardRouter);
router.use(reportingRouter);
router.use(financeRouter);
router.use(financeCostingRouter);
router.use(paymentsFinanceRouter);

export default router;
