import { Router, type IRouter, type Request } from "express";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, paymentProviderConfigsTable } from "@workspace/db";
import { encryptCredentials, maskSecret, type ProviderMode } from "../lib/payment-providers";
import {
  buildStripeAuthorizeUrl,
  deauthorizeStripeAccount,
  exchangeStripeOAuthCode,
  getStripeOAuthConfig,
} from "../lib/stripeOAuth";
import {
  redirectToInternalPath,
  redirectToOAuthProvider,
  resolveTrustedAppOrigin,
} from "../lib/safe-redirect";
import { getOrCreatePaymentProviderConfig } from "./settings";

const router: IRouter = Router();

type StripeOAuthState = {
  organizationKey: string;
  organizationId: number;
  userId: string;
  returnTo: "/settings" | "/onboarding";
  mode: ProviderMode;
  nonce: string;
  expiresAt: number;
};

export function signStripeOAuthState(
  input: {
    organizationKey: string;
    organizationId: number;
    userId: string;
    returnTo: StripeOAuthState["returnTo"];
    mode: ProviderMode;
    now?: number;
    nonce?: string;
  },
  secret?: string,
): string {
  const key = secret ?? process.env.SESSION_SECRET;
  if (!key) throw new Error("SESSION_SECRET is required to sign Stripe OAuth state.");
  const payload: StripeOAuthState = {
    organizationKey: input.organizationKey,
    organizationId: input.organizationId,
    userId: input.userId,
    returnTo: input.returnTo,
    mode: input.mode,
    nonce: input.nonce ?? randomBytes(12).toString("base64url"),
    expiresAt: (input.now ?? Date.now()) + 15 * 60_000,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", key).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

function isValidStripeOAuthPayload(payload: StripeOAuthState, now: number): boolean {
  return payload.expiresAt > now
    && Number.isInteger(payload.organizationId)
    && payload.organizationId > 0
    && Boolean(payload.userId)
    && Boolean(payload.organizationKey)
    && Boolean(payload.nonce)
    && ["sandbox", "live"].includes(payload.mode)
    && ["/settings", "/onboarding"].includes(payload.returnTo);
}

export function verifyStripeOAuthState(
  state: string,
  now = Date.now(),
  secret?: string,
): StripeOAuthState | null {
  try {
    const key = secret ?? process.env.SESSION_SECRET;
    if (!key) return null;
    const [encoded, signature, extra] = state.split(".");
    if (!encoded || !signature || extra) return null;
    const expected = createHmac("sha256", key).update(encoded).digest();
    const actual = Buffer.from(signature, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as StripeOAuthState;
    if (!isValidStripeOAuthPayload(payload, now)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function resolveStripeCallbackUrl(req: Request): string {
  const origin = resolveTrustedAppOrigin({
    forwardedHost: req.headers["x-forwarded-host"],
    forwardedProto: req.headers["x-forwarded-proto"],
    host: req.get("host"),
    protocol: req.protocol,
    secure: req.secure,
  });
  if (!origin) throw new Error("Untrusted application host.");
  return `${origin}/api/oauth/stripe/callback`;
}

router.get("/oauth/stripe/status", async (req, res, next) => {
  try {
  const mode: ProviderMode = req.query.mode === "live" ? "live" : "sandbox";
  const config = getStripeOAuthConfig(mode);
  const [provider] = await db
    .select({
      provider: paymentProviderConfigsTable.provider,
      enabled: paymentProviderConfigsTable.enabled,
      accountId: paymentProviderConfigsTable.accountId,
      encryptedCredentials: paymentProviderConfigsTable.encryptedCredentials,
      displayName: paymentProviderConfigsTable.displayName,
      mode: paymentProviderConfigsTable.mode,
    })
    .from(paymentProviderConfigsTable)
    .where(
      and(
        eq(paymentProviderConfigsTable.organizationId, req.tenant!.organizationId),
        eq(paymentProviderConfigsTable.organizationKey, req.tenant!.organizationSlug),
      ),
    )
    .limit(1);
  res.json({
    configured: config.configured,
    canManage: ["owner", "admin"].includes(req.tenant!.role),
    callbackUrl: resolveStripeCallbackUrl(req),
    mode,
    connected: Boolean(provider?.enabled && provider.provider === "stripe" && provider.accountId && provider.encryptedCredentials),
    displayName: provider?.provider === "stripe" ? provider.displayName : null,
    connectedMode: provider?.provider === "stripe" ? provider.mode : null,
  });
  } catch (error) {
    next(error);
  }
});

router.get("/oauth/stripe/start", (req, res) => {
  if (!["owner", "admin"].includes(req.tenant!.role)) {
    res.status(403).json({ error: "Only organization owners and admins can connect Stripe." });
    return;
  }
  if (req.query.mode !== "live" && req.query.mode !== "sandbox") {
    res.status(400).json({ error: "Choose live or sandbox mode." });
    return;
  }
  const mode: ProviderMode = req.query.mode;
  const config = getStripeOAuthConfig(mode);
  if (!config.configured) {
    res.status(503).json({ error: `Stripe ${mode} Connect is not configured.` });
    return;
  }
  const state = signStripeOAuthState({
    organizationKey: req.tenant!.organizationSlug,
    organizationId: req.tenant!.organizationId,
    userId: req.user!.id,
    returnTo: req.query.returnTo === "onboarding" ? "/onboarding" : "/settings",
    mode,
  });
  // nosemgrep: javascript.express.session-fixation.session-fixation -- state is server-generated and HMAC-signed; this host-only cookie is HttpOnly, SameSite=Lax, and Secure in production.
  res.cookie("etch_stripe_state", state, {
    httpOnly: true,
    sameSite: "lax",
    path: "/api/oauth/stripe",
    secure: process.env.NODE_ENV === "production" || req.secure || req.headers["x-forwarded-proto"] === "https",
    maxAge: 15 * 60_000,
  });
  redirectToOAuthProvider(res, buildStripeAuthorizeUrl({
    clientId: config.clientId,
    redirectUri: resolveStripeCallbackUrl(req),
    state,
  }), "https://connect.stripe.com");
});

router.get("/oauth/stripe/callback", async (req, res): Promise<void> => {
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const verified = verifyStripeOAuthState(state);
  const cookieState = req.cookies?.etch_stripe_state;
  res.clearCookie("etch_stripe_state", { path: "/api/oauth/stripe" });
  const resultUrl = (result: string) => {
    const returnTo = verified?.returnTo ?? "/onboarding";
    return `${returnTo}${returnTo.includes("?") ? "&" : "?"}stripe_oauth=${result}&stripe_mode=${verified?.mode ?? "live"}`;
  };
  if (!verified) {
    redirectToInternalPath(res, "/onboarding?stripe_oauth=error");
    return;
  }
  const callbackStateMatches = () =>
    cookieState === state
    && verified.userId === req.user!.id
    && verified.organizationId === req.tenant!.organizationId
    && verified.organizationKey === req.tenant!.organizationSlug
    && ["owner", "admin"].includes(req.tenant!.role);
  if (!callbackStateMatches()) {
    redirectToInternalPath(res, "/onboarding?stripe_oauth=error");
    return;
  }
  if (typeof req.query.error === "string") {
    redirectToInternalPath(res, resultUrl("denied"));
    return;
  }
  const code = typeof req.query.code === "string" ? req.query.code.trim() : "";
  if (!code) {
    redirectToInternalPath(res, resultUrl("error"));
    return;
  }
  const config = getStripeOAuthConfig(verified.mode);
  if (!config.configured) {
    redirectToInternalPath(res, resultUrl("error"));
    return;
  }
  try {
    const account = await exchangeStripeOAuthCode({ config, code });
    if (!/^acct_[A-Za-z0-9]+$/.test(account.stripeAccountId) || account.livemode !== (verified.mode === "live")) {
      throw new Error(`Stripe account mode did not match the OAuth request (reported live=${account.livemode}; requested=${verified.mode}).`);
    }
    await getOrCreatePaymentProviderConfig(verified.organizationKey, verified.organizationId);
    await db.update(paymentProviderConfigsTable).set({
      provider: "stripe_connect",
      mode: verified.mode,
      displayName: "Stripe (Connected account)",
      accountId: account.stripeAccountId,
      encryptedCredentials: encryptCredentials({
        connectedVia: "oauth",
        stripeScope: account.scope,
        livemode: String(account.livemode),
        connectedAt: new Date().toISOString(),
      }),
      credentialHint: maskSecret(account.stripeAccountId),
      enabled: true,
      updatedBy: "STRIPE_OAUTH",
      updatedAt: new Date(),
    }).where(and(
      eq(paymentProviderConfigsTable.organizationKey, verified.organizationKey),
      eq(paymentProviderConfigsTable.organizationId, verified.organizationId),
    ));
    req.log.info({ organizationId: verified.organizationId }, "Stripe OAuth connection saved");
    redirectToInternalPath(res, resultUrl("connected"));
  } catch (error) {
    req.log.warn({
      organizationId: verified.organizationId,
      error: error instanceof Error ? error.message : "Unknown Stripe OAuth error",
    }, "Stripe OAuth connection failed");
    redirectToInternalPath(res, resultUrl("error"));
  }
});

router.post("/oauth/stripe/disconnect", async (req, res, next) => {
  try {
    if (!["owner", "admin"].includes(req.tenant!.role)) {
      res.status(403).json({ error: "Only organization owners and admins can disconnect Stripe." });
      return;
    }
    const organizationKey = req.tenant!.organizationSlug;
    const organizationId = req.tenant!.organizationId;
    await getOrCreatePaymentProviderConfig(organizationKey, organizationId);
    const [row] = await db.select().from(paymentProviderConfigsTable).where(and(
      eq(paymentProviderConfigsTable.organizationKey, organizationKey),
      eq(paymentProviderConfigsTable.organizationId, organizationId),
    )).limit(1);
    let deauthorized = false;
    if (row?.provider === "stripe_connect" && row.mode) {
      const mode: ProviderMode = row.mode === "live" ? "live" : "sandbox";
      const config = getStripeOAuthConfig(mode);
      if (config.configured && row.accountId) {
        try {
          deauthorized = await deauthorizeStripeAccount({ config, stripeAccountId: row.accountId });
        } catch {
          req.log.warn({ organizationId }, "Stripe OAuth revocation could not be confirmed");
        }
      }
    }
    await db.update(paymentProviderConfigsTable).set({
      provider: "manual_cash",
      mode: "sandbox",
      displayName: "Cash / Check / Wire",
      accountId: null,
      encryptedCredentials: null,
      credentialHint: null,
      enabled: true,
      updatedBy: req.tenant!.userCode,
      updatedAt: new Date(),
    }).where(and(
      eq(paymentProviderConfigsTable.organizationKey, organizationKey),
      eq(paymentProviderConfigsTable.organizationId, organizationId),
    ));
    res.json({ disconnected: true, deauthorized });
  } catch (error) {
    next(error);
  }
});

export default router;
