import { Router, type IRouter, type Request } from "express";
import { eq } from "drizzle-orm";
import { db, quickbooksConnectionsTable, withTenantTransaction } from "@workspace/db";
import { encryptCredentials } from "../lib/payment-providers";
import { requireFinanceAccess } from "../lib/finance-rbac";
import {
  buildQuickbooksAuthorizeUrl,
  exchangeQuickbooksAuthCode,
  getQuickbooksOAuthConfig,
  signQuickbooksOAuthState,
  verifyQuickbooksOAuthState,
  type QuickbooksEnvironment,
} from "../lib/quickbooks-oauth";

const router: IRouter = Router();

function resolveQuickbooksCallbackUrl(req: Request): string {
  const proto =
    (req.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0]?.trim() ||
    req.protocol ||
    "https";
  const host =
    (req.headers["x-forwarded-host"] as string | undefined)?.split(",")[0]?.trim() ||
    req.get("host") ||
    "";
  return `${proto}://${host}/api/oauth/quickbooks/callback`;
}

router.get("/oauth/quickbooks/status", requireFinanceAccess, async (req, res, next) => {
  try {
    const orgId = req.tenant!.organizationId;
    const config = getQuickbooksOAuthConfig();
    const [conn] = await db
      .select({
        realmId: quickbooksConnectionsTable.realmId,
        environment: quickbooksConnectionsTable.environment,
        connectedBy: quickbooksConnectionsTable.connectedBy,
        connectedAt: quickbooksConnectionsTable.connectedAt,
        lastSyncAt: quickbooksConnectionsTable.lastSyncAt,
        lastError: quickbooksConnectionsTable.lastError,
        isActive: quickbooksConnectionsTable.isActive,
      })
      .from(quickbooksConnectionsTable)
      .where(eq(quickbooksConnectionsTable.organizationId, orgId))
      .limit(1);

    res.json({
      configured: config.configured,
      connected: Boolean(conn?.isActive && conn.realmId),
      realmId: conn?.isActive ? conn.realmId : null,
      environment: conn?.environment ?? config.environment,
      connectedAt: conn?.isActive ? conn.connectedAt : null,
      lastSyncAt: conn?.lastSyncAt ?? null,
      lastError: conn?.lastError ?? null,
      callbackUrl: resolveQuickbooksCallbackUrl(req),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/oauth/quickbooks/start", requireFinanceAccess, async (req, res, next) => {
  try {
    const envParam: QuickbooksEnvironment =
      req.query.environment === "production" ? "production" : getQuickbooksOAuthConfig().environment;
    const returnTo: "/payments" | "/settings" =
      req.query.returnTo === "/settings" ? "/settings" : "/payments";
    const config = getQuickbooksOAuthConfig(envParam);
    if (!config.configured) {
      res.status(400).json({
        error: "QuickBooks OAuth credentials are not configured on this server.",
      });
      return;
    }

    const state = signQuickbooksOAuthState({
      organizationId: req.tenant!.organizationId,
      userId: req.user?.id ?? req.tenant!.userCode,
      environment: config.environment,
      returnTo,
    });
    const redirectUri = resolveQuickbooksCallbackUrl(req);
    const authorizeUrl = buildQuickbooksAuthorizeUrl({
      clientId: config.clientId,
      redirectUri,
      state,
    });

    if (req.query.format === "json") {
      res.json({ authorizeUrl, callbackUrl: redirectUri, environment: config.environment });
      return;
    }
    res.redirect(authorizeUrl);
  } catch (err) {
    next(err);
  }
});

export const quickbooksOAuthCallbackRouter: IRouter = Router();

quickbooksOAuthCallbackRouter.get("/oauth/quickbooks/callback", async (req, res) => {
  const code = typeof req.query.code === "string" ? req.query.code.trim() : "";
  const realmId = typeof req.query.realmId === "string" ? req.query.realmId.trim() : "";
  const state = typeof req.query.state === "string" ? req.query.state.trim() : "";
  const oauthError = typeof req.query.error === "string" ? req.query.error.trim() : "";

  const payload = state ? verifyQuickbooksOAuthState(state) : null;
  const fallbackRedirect = payload?.returnTo ?? "/payments";

  if (oauthError) {
    res.redirect(`${fallbackRedirect}?tab=books&qb_error=${encodeURIComponent(oauthError)}`);
    return;
  }
  if (!payload || !code || !realmId) {
    res.redirect(`${fallbackRedirect}?tab=books&qb_error=invalid_oauth_state`);
    return;
  }

  try {
    const config = getQuickbooksOAuthConfig(payload.environment);
    if (!config.configured) {
      res.redirect(`${fallbackRedirect}?tab=books&qb_error=not_configured`);
      return;
    }

    const redirectUri = resolveQuickbooksCallbackUrl(req);
    const tokens = await exchangeQuickbooksAuthCode({
      code,
      redirectUri,
      clientId: config.clientId,
      clientSecret: config.clientSecret,
    });

    const encryptedTokens = encryptCredentials({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: String(tokens.expiresAt),
      tokenType: tokens.tokenType,
    });

    await withTenantTransaction(payload.organizationId, async (tx) => {
      await tx
        .insert(quickbooksConnectionsTable)
        .values({
          organizationId: payload.organizationId,
          realmId,
          environment: config.environment,
          encryptedTokens,
          connectedBy: payload.userId,
          connectedAt: new Date(),
          lastError: null,
          isActive: true,
        })
        .onConflictDoUpdate({
          target: quickbooksConnectionsTable.organizationId,
          set: {
            realmId,
            environment: config.environment,
            encryptedTokens,
            connectedBy: payload.userId,
            connectedAt: new Date(),
            lastError: null,
            isActive: true,
          },
        });
    });

    res.redirect(`${payload.returnTo}?tab=books&qb=connected`);
  } catch (err) {
    req.log?.error({ err }, "QuickBooks OAuth callback failed");
    res.redirect(`${fallbackRedirect}?tab=books&qb_error=token_exchange_failed`);
  }
});

router.post("/oauth/quickbooks/disconnect", requireFinanceAccess, async (req, res, next) => {
  try {
    const orgId = req.tenant!.organizationId;
    await db
      .update(quickbooksConnectionsTable)
      .set({ isActive: false })
      .where(eq(quickbooksConnectionsTable.organizationId, orgId));
    res.json({ disconnected: true });
  } catch (err) {
    next(err);
  }
});

export default router;
