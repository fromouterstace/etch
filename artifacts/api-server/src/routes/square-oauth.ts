import { Router, type IRouter, type Request } from "express";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, paymentProviderConfigsTable } from "@workspace/db";
import { encryptCredentials, maskSecret, type ProviderMode } from "../lib/payment-providers";
import { getOrCreatePaymentProviderConfig } from "./settings";

const router: IRouter = Router();

const SQUARE_OAUTH_SCOPES = [
  "MERCHANT_PROFILE_READ",
  "PAYMENTS_WRITE",
  "PAYMENTS_READ",
  "ORDERS_WRITE",
  "ORDERS_READ",
  "INVOICES_WRITE",
  "INVOICES_READ",
];

type SquareOAuthStatePayload = {
  organizationKey: string;
  mode: ProviderMode;
  nonce: string;
  expiresAt: number;
};

export function signSquareOAuthState(
  input: { organizationKey: string; mode: ProviderMode; now?: number },
  secret?: string,
): string {
  const key = secret ?? process.env.SESSION_SECRET;
  if (!key) throw new Error("SESSION_SECRET is required to sign Square OAuth state.");
  const payload: SquareOAuthStatePayload = {
    organizationKey: input.organizationKey,
    mode: input.mode,
    nonce: randomBytes(12).toString("base64url"),
    expiresAt: (input.now ?? Date.now()) + 15 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", key).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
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
    if (payload.expiresAt < now) return null;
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
  const proto = (req.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0]?.trim() || req.protocol || "https";
  const host = (req.headers["x-forwarded-host"] as string | undefined)?.split(",")[0]?.trim() || req.get("host") || "";
  return `${proto}://${host}/api/oauth/square/callback`;
}

router.get("/oauth/square/status", (req, res) => {
  const clientId = process.env.SQUARE_OAUTH_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.SQUARE_OAUTH_CLIENT_SECRET?.trim() || "";
  res.json({
    configured: Boolean(clientId && clientSecret),
    callbackUrl: resolveCallbackUrl(req),
    scopes: SQUARE_OAUTH_SCOPES,
  });
});

router.get("/oauth/square/start", (req, res) => {
  const clientId = process.env.SQUARE_OAUTH_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.SQUARE_OAUTH_CLIENT_SECRET?.trim() || "";
  if (!clientId || !clientSecret) {
    res.status(503).json({
      error:
        "Square OAuth is not configured yet. Add SQUARE_OAUTH_CLIENT_ID and SQUARE_OAUTH_CLIENT_SECRET in Replit Secrets.",
    });
    return;
  }

  const mode: ProviderMode = req.query.mode === "live" ? "live" : "sandbox";
  const state = signSquareOAuthState({
    organizationKey: req.tenant!.organizationSlug,
    mode,
  });
  const redirectUri = resolveCallbackUrl(req);
  const authorizeUrl = buildSquareAuthorizeUrl({ clientId, redirectUri, mode, state });
  res.redirect(302, authorizeUrl);
});

router.get("/oauth/square/callback", async (req, res) => {
  const errParam = typeof req.query.error === "string" ? req.query.error : "";
  if (errParam) {
    res.redirect(302, `/settings?square_oauth=denied&reason=${encodeURIComponent(errParam)}`);
    return;
  }

  const code = typeof req.query.code === "string" ? req.query.code.trim() : "";
  const stateRaw = typeof req.query.state === "string" ? req.query.state.trim() : "";
  const verified = verifySquareOAuthState(stateRaw);
  if (!code || !verified) {
    res.redirect(302, "/settings?square_oauth=error&reason=invalid_state");
    return;
  }

  const clientId = process.env.SQUARE_OAUTH_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.SQUARE_OAUTH_CLIENT_SECRET?.trim() || "";
  if (!clientId || !clientSecret) {
    res.redirect(302, "/settings?square_oauth=error&reason=oauth_not_configured");
    return;
  }

  const baseUrl = squareBaseUrl(verified.mode);
  const redirectUri = resolveCallbackUrl(req);

  try {
    const tokenRes = await fetch(`${baseUrl}/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Square-Version": "2024-10-17",
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
      }),
    });

    if (!tokenRes.ok) {
      res.redirect(302, `/settings?square_oauth=error&reason=token_exchange_${tokenRes.status}`);
      return;
    }

    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_at?: string;
      merchant_id?: string;
    };

    const accessToken = tokenJson.access_token?.trim();
    if (!accessToken) {
      res.redirect(302, "/settings?square_oauth=error&reason=missing_access_token");
      return;
    }

    // Automatically discover the merchant's primary active Square Location
    let primaryLocationId: string | null = null;
    let primaryLocationName: string | null = null;
    try {
      const locRes = await fetch(`${baseUrl}/v2/locations`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Square-Version": "2024-10-17",
        },
      });
      if (locRes.ok) {
        const locJson = (await locRes.json()) as {
          locations?: Array<{ id?: string; name?: string; status?: string }>;
        };
        const activeLoc =
          locJson.locations?.find((l) => l.status === "ACTIVE") ?? locJson.locations?.[0];
        primaryLocationId = activeLoc?.id ?? null;
        primaryLocationName = activeLoc?.name ?? null;
      }
    } catch {
      // Location discovery is best-effort; user can still set Location ID in /settings if needed
    }

    await getOrCreatePaymentProviderConfig(verified.organizationKey);

    const encryptedCredentials = encryptCredentials({
      accessToken,
      ...(tokenJson.refresh_token ? { refreshToken: tokenJson.refresh_token } : {}),
      ...(tokenJson.expires_at ? { expiresAt: tokenJson.expires_at } : {}),
      ...(tokenJson.merchant_id ? { merchantId: tokenJson.merchant_id } : {}),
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
      .where(eq(paymentProviderConfigsTable.organizationKey, verified.organizationKey));

    const locParam = primaryLocationName
      ? `&location=${encodeURIComponent(primaryLocationName)}`
      : "";
    res.redirect(302, `/settings?square_oauth=connected${locParam}`);
  } catch {
    res.redirect(302, "/settings?square_oauth=error&reason=network_error");
  }
});

router.post("/oauth/square/disconnect", async (req, res, next) => {
  try {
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
      .where(eq(paymentProviderConfigsTable.organizationKey, orgSlug));

    res.json({ disconnected: true });
  } catch (err) {
    next(err);
  }
});

export default router;
