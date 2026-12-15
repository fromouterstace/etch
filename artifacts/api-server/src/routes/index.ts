import { Router, type IRouter } from "express";
import healthRouter from "./health";
import dashboardRouter from "./dashboard";
import salesDashboardRouter from "./sales-dashboard";
import birthstonesRouter from "./birthstones";
import inventoryRouter from "./inventory";
import quotesRouter from "./quotes";
import salesQuoteBuilderRouter from "./sales-quote-builder";
import salesInvoicingRouter from "./sales-invoicing";
import governanceRouter from "./governance";
import invoiceIngestRouter from "./invoice-ingest";
import packingListIngestRouter from "./packing-list-ingest";
import bundleConfirmRouter from "./bundle-confirm";
import publicInventoryRouter from "./public-inventory";
import settingsRouter from "./settings";
import billingRouter from "./billing";
import onboardingRouter from "./onboarding";
import onboardingAssistantRouter from "./onboarding-assistant";
import invitationsRouter from "./invitations";
import superAdminRouter from "./super-admin";
import superAdminSupportRouter from "./super-admin-support";
import superAdminOperationsRouter from "./super-admin-operations";
import squareOAuthRouter from "./square-oauth";
import stripeOAuthRouter from "./stripe-oauth";
import quickbooksOAuthRouter, { quickbooksOAuthCallbackRouter } from "./quickbooks-oauth";
import authRouter from "./auth";
import storageRouter from "./storage";
import tenantFilesRouter from "./tenant-files";
import clientsRouter from "./clients";
import procurementRouter from "./procurement";
import shipmentDocumentsRouter from "./shipment-documents";
import bundlePhotosRouter from "./bundle-photos";
import reportingRouter from "./reporting";
import financeRouter from "./finance";
import financeCostingRouter from "./finance-costing";
import paymentsFinanceRouter from "./payments-finance";
import { requireAuth, requireTenant } from "../middlewares/tenantMiddleware";
import { requireActiveTrialForWrites } from "../middlewares/trialEnforcementMiddleware";
import { organizationRateLimitMiddleware } from "../middlewares/rateLimitMiddleware";
import { tenantRlsContextMiddleware, trustedRlsContextMiddleware } from "../middlewares/rlsContextMiddleware";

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
