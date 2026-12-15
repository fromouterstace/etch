import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const QUICKBOOKS_OAUTH_SCOPE = "com.intuit.quickbooks.accounting";
const INTUIT_AUTHORIZE_URL = "https://appcenter.intuit.com/connect/oauth2";
const INTUIT_TOKEN_URL = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";

export type QuickbooksEnvironment = "sandbox" | "production";

export interface QuickbooksOAuthConfig {
  clientId: string;
  clientSecret: string;
  environment: QuickbooksEnvironment;
  configured: boolean;
}

export function getQuickbooksOAuthConfig(envOverride?: QuickbooksEnvironment): QuickbooksOAuthConfig {
  const clientId = (process.env.QUICKBOOKS_OAUTH_CLIENT_ID ?? "").trim();
  const clientSecret = (process.env.QUICKBOOKS_OAUTH_CLIENT_SECRET ?? "").trim();
  const envDefault: QuickbooksEnvironment =
    process.env.QUICKBOOKS_ENVIRONMENT === "production" ? "production" : "sandbox";
  return {
    clientId,
    clientSecret,
    environment: envOverride ?? envDefault,
    configured: Boolean(clientId && clientSecret),
  };
}

export function quickbooksApiBaseUrl(environment: QuickbooksEnvironment): string {
  return environment === "production"
    ? "https://quickbooks.api.intuit.com"
    : "https://sandbox-quickbooks.api.intuit.com";
}

export interface QuickbooksOAuthStatePayload {
  organizationId: number;
  userId: string;
  environment: QuickbooksEnvironment;
  returnTo: "/payments" | "/settings";
  nonce: string;
  expiresAt: number;
}

export function signQuickbooksOAuthState(
  input: {
    organizationId: number;
    userId: string;
    environment: QuickbooksEnvironment;
    returnTo: "/payments" | "/settings";
    now?: number;
    nonce?: string;
  },
  secret?: string,
): string {
  const key = secret ?? process.env.SESSION_SECRET;
  if (!key) throw new Error("SESSION_SECRET is required to sign QuickBooks OAuth state.");
  const payload: QuickbooksOAuthStatePayload = {
    organizationId: input.organizationId,
    userId: input.userId,
    environment: input.environment,
    returnTo: input.returnTo,
    nonce: input.nonce ?? randomBytes(12).toString("base64url"),
    expiresAt: (input.now ?? Date.now()) + 15 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", key).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

function isValidQuickbooksStatePayload(
  payload: QuickbooksOAuthStatePayload,
  now: number,
): boolean {
  if (payload.expiresAt <= now) return false;
  if (!Number.isInteger(payload.organizationId) || payload.organizationId <= 0) return false;
  if (!payload.userId) return false;
  if (!["sandbox", "production"].includes(payload.environment)) return false;
  return ["/payments", "/settings"].includes(payload.returnTo);
}

export function verifyQuickbooksOAuthState(
  state: string,
  now = Date.now(),
  secret?: string,
): QuickbooksOAuthStatePayload | null {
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
    ) as QuickbooksOAuthStatePayload;
    return isValidQuickbooksStatePayload(payload, now) ? payload : null;
  } catch {
    return null;
  }
}

export function buildQuickbooksAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(INTUIT_AUTHORIZE_URL);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", QUICKBOOKS_OAUTH_SCOPE);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("state", input.state);
  return url.toString();
}

export interface QuickbooksTokenBundle {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  tokenType: string;
}

export async function exchangeQuickbooksAuthCode(input: {
  code: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
}): Promise<QuickbooksTokenBundle> {
  const authHeader = Buffer.from(`${input.clientId}:${input.clientSecret}`).toString("base64");
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
  });
  const response = await fetch(INTUIT_TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${authHeader}`,
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`QuickBooks token exchange failed (${response.status}): ${text.slice(0, 200)}`);
  }
  const data = (await response.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in?: number;
    token_type?: string;
  };
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    tokenType: data.token_type ?? "bearer",
  };
}

export async function refreshQuickbooksAccessToken(input: {
  refreshToken: string;
  clientId: string;
  clientSecret: string;
}): Promise<QuickbooksTokenBundle> {
  const authHeader = Buffer.from(`${input.clientId}:${input.clientSecret}`).toString("base64");
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: input.refreshToken,
  });
  const response = await fetch(INTUIT_TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${authHeader}`,
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`QuickBooks token refresh failed (${response.status}): ${text.slice(0, 200)}`);
  }
  const data = (await response.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    token_type?: string;
  };
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? input.refreshToken,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    tokenType: data.token_type ?? "bearer",
  };
}

export async function fetchQuickbooksCompanyInfo(input: {
  accessToken: string;
  realmId: string;
  environment: QuickbooksEnvironment;
}): Promise<{ companyName: string | null }> {
  const url = `${quickbooksApiBaseUrl(input.environment)}/v3/company/${encodeURIComponent(input.realmId)}/companyinfo/${encodeURIComponent(input.realmId)}?minorversion=73`;
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      Accept: "application/json",
    },
  });
  if (!response.ok) return { companyName: null };
  const data = (await response.json()) as { CompanyInfo?: { CompanyName?: string } };
  return { companyName: data.CompanyInfo?.CompanyName ?? null };
}
