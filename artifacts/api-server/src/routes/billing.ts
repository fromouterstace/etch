import { Router, type IRouter, type Request } from "express";
import {
  createTenantBillingCheckoutSession,
  createTenantBillingPortalSession,
  ensureOrganizationStripeCustomer,
  getOrganizationStripeSubscription,
  listSyncedBillingPlans,
} from "../lib/stripeBilling";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { getOrganizationUsageSnapshot } from "../lib/usageQuotas";

const router: IRouter = Router();

function getAppOrigin(req: Request): string {
  const proto = req.headers["x-forwarded-proto"] || req.protocol || "https";
  const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost:8080";
  return `${Array.isArray(proto) ? proto[0] : proto}://${Array.isArray(host) ? host[0] : host}`;
}

router.get("/billing/plans", async (_req, res, next) => {
  try {
    const plans = await listSyncedBillingPlans();
    res.json({ plans });
  } catch (err) {
    next(err);
  }
});

router.get("/billing/usage", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const snapshot = await getOrganizationUsageSnapshot(orgId);
    if (!snapshot) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }
    res.json(snapshot);
  } catch (err) {
    next(err);
  }
});

router.get("/billing/subscription", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const data = await getOrganizationStripeSubscription(orgId);
    if (!data) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.post("/billing/checkout", async (req, res, next) => {
  try {
    const tenant = req.tenant!;
    const priceId = typeof req.body?.priceId === "string" ? req.body.priceId.trim() : "";
    if (!priceId) {
      res.status(400).json({ error: "priceId is required." });
      return;
    }

    const customerId = await ensureOrganizationStripeCustomer({
      organizationId: tenant.organizationId,
      organizationSlug: tenant.organizationSlug,
      organizationName: tenant.organizationName,
      email: req.user?.email ?? null,
    });

    const origin = getAppOrigin(req);
    const session = await createTenantBillingCheckoutSession({
      customerId,
      priceId,
      organizationId: tenant.organizationId,
      organizationSlug: tenant.organizationSlug,
      successUrl: `${origin}/settings?billing=success`,
      cancelUrl: `${origin}/settings?billing=cancelled`,
    });

    res.json({ url: session.url, sessionId: session.id });
  } catch (err) {
    next(err);
  }
});

router.post("/billing/portal", async (req, res, next) => {
  try {
    const tenant = req.tenant!;
    const customerId = await ensureOrganizationStripeCustomer({
      organizationId: tenant.organizationId,
      organizationSlug: tenant.organizationSlug,
      organizationName: tenant.organizationName,
      email: req.user?.email ?? null,
    });

    const origin = getAppOrigin(req);
    const session = await createTenantBillingPortalSession(customerId, `${origin}/settings`);
    res.json({ url: session.url });
  } catch (err) {
    next(err);
  }
});

export default router;
