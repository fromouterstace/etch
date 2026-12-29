import { Router, type IRouter, type Request } from "express";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, paymentProviderConfigsTable } from "@workspace/db";
import { encryptCredentials, maskSecret, type ProviderMode } from "../lib/payment-providers";
import {
  redirectToInternalPath,
  redirectToOAuthProvider,
  resolveTrustedAppOrigin,
} from "../lib/safe-redirect";
import { getOrCreatePaymentProviderConfig } from "./settings";
import { getSquareOAuthConfig, exchangeSquareOAuthCode, fetchPrimarySquareLocationId, SQUARE_OAUTH_SCOPES } from "../lib/squareOAuth";

const router: IRouter = Router();

type SquareOAuthStatePayload = {
  organizationKey: string;
  organizationId: number;
  userId: string;
  returnTo: "/settings" | "/onboarding";
  mode: ProviderMode;
  nonce: string;
  expiresAt: number;
};

export function signSquareOAuthState(
  input: {
    organizationKey: string; organizationId: number; userId: string;
    returnTo: "/settings" | "/onboarding"; mode: ProviderMode; now?: number; nonce?: string;
  },
  secret?: string,
): string {
  const key = secret ?? process.env.SESSION_SECRET;
  if (!key) throw new Error("SESSION_SECRET is required to sign Square OAuth state.");
  const payload: SquareOAuthStatePayload = {
    organizationKey: input.organizationKey,
    organizationId: input.organizationId,
    userId: input.userId,
    returnTo: input.returnTo,
    mode: input.mode,
    nonce: input.nonce ?? randomBytes(12).toString("base64url"),
    expiresAt: (input.now ?? Date.now()) + 15 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", key).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

function isValidSquareOAuthPayload(payload: SquareOAuthStatePayload, now: number): boolean {
  return payload.expiresAt > now
    && Number.isInteger(payload.organizationId)
    && payload.organizationId > 0
    && Boolean(payload.userId)
    && Boolean(payload.organizationKey)
    && ["sandbox", "live"].includes(payload.mode)
    && ["/settings", "/onboarding"].includes(payload.returnTo);
}

export function verifySquareOAuthState(
  state: string,
  now = Date.now(),
  secret?: string,
): SquareOAuthStatePayload | null {
  try {
    const key = secret ?? process.env.SESSION_SECRET;
    if (!key) return null;
    const [encoded, sig, extra] = state.split(".");
    if (!encoded || !sig || extra) return null;
    const expected = createHmac("sha256", key).update(encoded).digest();
    const actual = Buffer.from(sig, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const payload = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as SquareOAuthStatePayload;
    if (!isValidSquareOAuthPayload(payload, now)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function squareBaseUrl(mode: ProviderMode): string {
  return mode === "live"
    ? "https://connect.squareup.com"
    : "https://connect.squareupsandbox.com";
}

export function buildSquareAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  mode: ProviderMode;
  state: string;
}): string {
  const url = new URL(`${squareBaseUrl(input.mode)}/oauth2/authorize`);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("scope", SQUARE_OAUTH_SCOPES.join(" "));
  url.searchParams.set("session", "false");
  url.searchParams.set("state", input.state);
  url.searchParams.set("redirect_uri", input.redirectUri);
  return url.toString();
}

function resolveCallbackUrl(req: Request): string {
  const origin = resolveTrustedAppOrigin({
    forwardedHost: req.headers["x-forwarded-host"],
    forwardedProto: req.headers["x-forwarded-proto"],
    host: req.get("host"),
    protocol: req.protocol,
    secure: req.secure,
  });
  if (!origin) throw new Error("Untrusted application host.");
  return `${origin}/api/oauth/square/callback`;
}

router.get("/oauth/square/status", async (req, res, next) => {
  try {
  const mode: ProviderMode = req.query.mode === "live" ? "live" : "sandbox";
  const config = getSquareOAuthConfig(mode);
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
    callbackUrl: resolveCallbackUrl(req),
    scopes: SQUARE_OAUTH_SCOPES,
    connected: Boolean(provider?.enabled && provider.provider === "square" && provider.accountId && provider.encryptedCredentials),
    displayName: provider?.provider === "square" ? provider.displayName : null,
    connectedMode: provider?.provider === "square" ? provider.mode : null,
  });
  } catch (error) {
    next(error);
  }
});

router.get("/oauth/square/start", (req, res) => {
  if (!["owner", "admin"].includes(req.tenant!.role)) {
    res.status(403).json({ error: "Only organization owners and admins can connect Square." });
    return;
  }
  const mode: ProviderMode = req.query.mode === "live" ? "live" : "sandbox";
  const config = getSquareOAuthConfig(mode);
  if (!config.configured) {
    res.status(503).json({
      error:
        "Square OAuth is not configured yet. Add SQUARE_OAUTH_CLIENT_ID and SQUARE_OAUTH_CLIENT_SECRET in Replit Secrets.",
    });
    return;
  }

  const state = signSquareOAuthState({
    organizationKey: req.tenant!.organizationSlug,
    organizationId: req.tenant!.organizationId,
    userId: req.user!.id,
    returnTo: req.query.returnTo === "onboarding" ? "/onboarding" : "/settings",
    mode,
  });
  res.cookie("etch_square_state", state, {
    httpOnly: true, sameSite: "lax", path: "/api/oauth/square",
    secure: process.env.NODE_ENV === "production" || req.secure || req.headers["x-forwarded-proto"] === "https",
    maxAge: 15 * 60 * 1000,
  });
  const redirectUri = resolveCallbackUrl(req);
  const authorizeUrl = buildSquareAuthorizeUrl({ clientId: config.clientId, redirectUri, mode, state });
  redirectToOAuthProvider(res, authorizeUrl, squareBaseUrl(mode));
});

router.get("/oauth/square/callback", async (req, res) => {
  const stateRaw = typeof req.query.state === "string" ? req.query.state : "";
  const verified = verifySquareOAuthState(stateRaw);
  const cookieState = req.cookies?.etch_square_state;
  res.clearCookie("etch_square_state", { path: "/api/oauth/square" });
  if (!verified) {
    res.redirect(302, "/onboarding?square_oauth=error&reason=invalid_state");
    return;
  }
  const callbackStateMatches = () =>
    typeof cookieState === "string"
    && cookieState === stateRaw
    && verified.userId === req.user!.id
    && verified.organizationId === req.tenant!.organizationId
    && verified.organizationKey === req.tenant!.organizationSlug
    && ["owner", "admin"].includes(req.tenant!.role);
  if (!callbackStateMatches()) {
    res.redirect(302, "/onboarding?square_oauth=error&reason=invalid_state");
    return;
  }
  const destination = verified.returnTo;
  const resultUrl = (result: string) =>
    `${destination}${destination.includes("?") ? "&" : "?"}square_oauth=${result}`;
  const errParam = typeof req.query.error === "string" ? req.query.error : "";
  if (errParam) {
    redirectToInternalPath(res, resultUrl("denied"));
    return;
  }

  const code = typeof req.query.code === "string" ? req.query.code.trim() : "";
  if (!code) {
    redirectToInternalPath(res, resultUrl("error"));
    return;
  }

  const config = getSquareOAuthConfig(verified.mode);
  if (!config.configured) {
    redirectToInternalPath(res, resultUrl("error"));
    return;
  }

  const redirectUri = resolveCallbackUrl(req);

  try {
    const tokens = await exchangeSquareOAuthCode({ config, code, redirectUri });
    const { accessToken } = tokens;
    const { locationId: primaryLocationId, locationName: primaryLocationName } =
      await fetchPrimarySquareLocationId({ apiBaseUrl: config.apiBaseUrl, accessToken });

    await getOrCreatePaymentProviderConfig(verified.organizationKey, verified.organizationId);

    const encryptedCredentials = encryptCredentials({
      accessToken,
      ...(tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
      ...(tokens.expiresAt ? { expiresAt: tokens.expiresAt } : {}),
      ...(tokens.merchantId ? { merchantId: tokens.merchantId } : {}),
      connectedVia: "oauth",
    });

    await db
      .update(paymentProviderConfigsTable)
      .set({
        provider: "square",
        mode: verified.mode,
        displayName: primaryLocationName ? `Square — ${primaryLocationName}` : "Square (OAuth)",
        accountId: primaryLocationId,
        encryptedCredentials,
        credentialHint: maskSecret(accessToken),
        enabled: true,
        updatedBy: "SQUARE_OAUTH",
        updatedAt: new Date(),
      })
      .where(and(
        eq(paymentProviderConfigsTable.organizationKey, verified.organizationKey),
        eq(paymentProviderConfigsTable.organizationId, verified.organizationId),
      ));

    req.log.info({ organizationId: verified.organizationId }, "Square OAuth connection saved");
    redirectToInternalPath(res, resultUrl("connected"));
  } catch {
    req.log.warn({ organizationId: verified.organizationId }, "Square OAuth connection failed");
    redirectToInternalPath(res, resultUrl("error"));
  }
});

router.post("/oauth/square/disconnect", async (req, res, next) => {
  try {
    if (!["owner", "admin"].includes(req.tenant!.role)) {
      res.status(403).json({ error: "Only organization owners and admins can disconnect Square." });
      return;
    }
    const orgSlug = req.tenant!.organizationSlug;
    const orgId = req.tenant!.organizationId;
    await getOrCreatePaymentProviderConfig(orgSlug, orgId);
    await db
      .update(paymentProviderConfigsTable)
      .set({
        provider: "manual_cash",
        displayName: "Cash / Check / Wire",
        accountId: null,
        encryptedCredentials: null,
        credentialHint: null,
        updatedBy: req.tenant!.userCode,
        updatedAt: new Date(),
      })
      .where(and(
        eq(paymentProviderConfigsTable.organizationKey, orgSlug),
        eq(paymentProviderConfigsTable.organizationId, orgId),
      ));

    res.json({ disconnected: true });
  } catch (err) {
    next(err);
  }
});

export default router;
