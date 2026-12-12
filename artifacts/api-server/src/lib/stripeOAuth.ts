export type StripeOAuthMode = "sandbox" | "live";

export interface StripeOAuthConfig {
  mode: StripeOAuthMode;
  clientId: string;
  platformSecretKey: string;
  configured: boolean;
}

export function getStripeOAuthConfig(mode: StripeOAuthMode): StripeOAuthConfig {
  const isLive = mode === "live";
  const clientId = (
    isLive
      ? process.env.STRIPE_CONNECT_LIVE_CLIENT_ID
      : process.env.STRIPE_CONNECT_TEST_CLIENT_ID
  )?.trim() || "";
  const platformSecretKey = (
    isLive
      ? process.env.STRIPE_PLATFORM_LIVE_SECRET_KEY
      : process.env.STRIPE_PLATFORM_TEST_SECRET_KEY
  )?.trim() || "";
  return { mode, clientId, platformSecretKey, configured: Boolean(clientId && platformSecretKey) };
}

export function buildStripeAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL("https://connect.stripe.com/oauth/authorize");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("scope", "read_write");
  url.searchParams.set("state", input.state);
  url.searchParams.set("redirect_uri", input.redirectUri);
  return url.toString();
}

function stripeBasicAuth(secretKey: string): string {
  return `Basic ${Buffer.from(`${secretKey}:`).toString("base64")}`;
}

export async function exchangeStripeOAuthCode(input: {
  config: StripeOAuthConfig;
  code: string;
}): Promise<{ stripeAccountId: string; livemode: boolean; scope: string }> {
  const response = await fetch("https://connect.stripe.com/oauth/token", {
    method: "POST",
    signal: AbortSignal.timeout(15_000),
    headers: {
      Authorization: stripeBasicAuth(input.config.platformSecretKey),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ grant_type: "authorization_code", code: input.code }).toString(),
  });
  const payload = await response.json().catch(() => ({})) as {
    stripe_user_id?: string;
    livemode?: boolean;
    scope?: string;
  };
  if (!response.ok || !payload.stripe_user_id || typeof payload.livemode !== "boolean") {
    throw new Error("Stripe authorization could not be verified.");
  }
  return {
    stripeAccountId: payload.stripe_user_id,
    livemode: payload.livemode,
    scope: payload.scope ?? "read_write",
  };
}

export async function deauthorizeStripeAccount(input: {
  config: StripeOAuthConfig;
  stripeAccountId: string;
}): Promise<boolean> {
  const response = await fetch("https://connect.stripe.com/oauth/deauthorize", {
    method: "POST",
    signal: AbortSignal.timeout(15_000),
    headers: {
      Authorization: stripeBasicAuth(input.config.platformSecretKey),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      client_id: input.config.clientId,
      stripe_user_id: input.stripeAccountId,
    }).toString(),
  });
  return response.ok;
}

export function getStripePlatformSecretKey(mode: StripeOAuthMode): string | null {
  const key = mode === "live"
    ? process.env.STRIPE_PLATFORM_LIVE_SECRET_KEY
    : process.env.STRIPE_PLATFORM_TEST_SECRET_KEY;
  return key?.trim() || null;
}
