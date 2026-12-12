export type SquareOAuthMode = "sandbox" | "live";

export interface SquareOAuthConfig {
  configured: boolean;
  mode: SquareOAuthMode;
  clientId: string;
  clientSecret: string;
  authorizeBaseUrl: string;
  apiBaseUrl: string;
}

export const SQUARE_OAUTH_SCOPES = [
  "MERCHANT_PROFILE_READ",
  "PAYMENTS_WRITE",
  "PAYMENTS_READ",
  "ORDERS_WRITE",
  "ORDERS_READ",
  "INVOICES_WRITE",
  "INVOICES_READ",
  "CUSTOMERS_READ",
  "CUSTOMERS_WRITE",
] as const;

function resolveSquareCredentials(mode: SquareOAuthMode): Pick<SquareOAuthConfig, "clientId" | "clientSecret"> {
  const sandboxId = process.env.SQUARE_OAUTH_SANDBOX_CLIENT_ID?.trim() || "";
  const sandboxSecret = process.env.SQUARE_OAUTH_SANDBOX_CLIENT_SECRET?.trim() || "";
  const defaultId = process.env.SQUARE_OAUTH_CLIENT_ID?.trim() || "";
  const defaultSecret = process.env.SQUARE_OAUTH_CLIENT_SECRET?.trim() || "";
  const defaultIsSandbox = defaultId.startsWith("sandbox-");

  if (mode === "sandbox") {
    if (sandboxId) return { clientId: sandboxId, clientSecret: sandboxSecret };
    if (defaultIsSandbox) return { clientId: defaultId, clientSecret: defaultSecret };
    return { clientId: "", clientSecret: "" };
  }
  return {
    clientId: defaultIsSandbox ? "" : defaultId,
    clientSecret: defaultSecret,
  };
}

export function getSquareOAuthConfig(mode: SquareOAuthMode): SquareOAuthConfig {
  const { clientId, clientSecret } = resolveSquareCredentials(mode);
  const effectiveSandbox = mode === "sandbox" || clientId.startsWith("sandbox-");
  return {
    configured: Boolean(clientId && clientSecret),
    mode: effectiveSandbox ? "sandbox" : "live",
    clientId,
    clientSecret,
    authorizeBaseUrl: effectiveSandbox
      ? "https://connect.squareupsandbox.com"
      : "https://connect.squareup.com",
    apiBaseUrl: effectiveSandbox
      ? "https://connect.squareupsandbox.com"
      : "https://connect.squareup.com",
  };
}

export async function exchangeSquareOAuthCode(params: {
  config: SquareOAuthConfig;
  code: string;
  redirectUri: string;
}): Promise<{
  accessToken: string;
  refreshToken: string | null;
  merchantId: string | null;
  expiresAt: string | null;
}> {
  const res = await fetch(`${params.config.apiBaseUrl}/oauth2/token`, {
    signal: AbortSignal.timeout(15_000),
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Square-Version": "2025-01-23",
    },
    body: JSON.stringify({
      client_id: params.config.clientId,
      client_secret: params.config.clientSecret,
      code: params.code,
      grant_type: "authorization_code",
      redirect_uri: params.redirectUri,
    }),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    merchant_id?: string;
    expires_at?: string;
    message?: string;
    errors?: Array<{ detail?: string }>;
  };

  if (!res.ok || !payload.access_token || !payload.refresh_token || !payload.expires_at || !payload.merchant_id) {
    const detail = payload.errors?.[0]?.detail || payload.message || `HTTP ${res.status}`;
    throw new Error(`Square token exchange failed: ${detail}`);
  }

  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token ?? null,
    merchantId: payload.merchant_id ?? null,
    expiresAt: payload.expires_at ?? null,
  };
}

export async function fetchPrimarySquareLocationId(params: {
  apiBaseUrl: string;
  accessToken: string;
}): Promise<{ locationId: string | null; locationName: string | null }> {
  const res = await fetch(`${params.apiBaseUrl}/v2/locations`, {
    signal: AbortSignal.timeout(15_000),
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      "Square-Version": "2025-01-23",
    },
  });
  if (!res.ok) throw new Error("Square location discovery failed.");
  const payload = (await res.json().catch(() => ({}))) as {
    locations?: Array<{ id?: string; name?: string; status?: string }>;
  };
  const locations = payload.locations ?? [];
  const primary = locations.find((l) => l.status === "ACTIVE");
  if (!primary?.id) throw new Error("No active Square location is available.");
  return {
    locationId: primary?.id ?? null,
    locationName: primary?.name ?? null,
  };
}

/** Refresh just before use, rather than allowing an OAuth connection to expire after 30 days. */
export async function refreshSquareCredentials(
  mode: SquareOAuthMode,
  credentials: Record<string, string>,
  now = Date.now(),
): Promise<Record<string, string>> {
  if (credentials.connectedVia !== "oauth") return credentials;
  const expiry = Date.parse(credentials.expiresAt ?? "");
  if (Number.isFinite(expiry) && expiry > now + 5 * 60_000) return credentials;
  const config = getSquareOAuthConfig(mode);
  if (!config.configured || !credentials.refreshToken) {
    throw new Error("Square requires reconnection by an organization admin.");
  }
  const res = await fetch(`${config.apiBaseUrl}/oauth2/token`, {
    method: "POST",
    signal: AbortSignal.timeout(15_000),
    headers: { "Content-Type": "application/json", "Square-Version": "2025-01-23" },
    body: JSON.stringify({
      client_id: config.clientId, client_secret: config.clientSecret,
      grant_type: "refresh_token", refresh_token: credentials.refreshToken,
    }),
  });
  if (!res.ok) throw new Error("Square authorization expired or was revoked. Reconnect Square.");
  const token = await res.json() as { access_token?: string; refresh_token?: string; expires_at?: string };
  if (!token.access_token || !token.expires_at) throw new Error("Square returned an invalid token refresh.");
  return {
    ...credentials, accessToken: token.access_token,
    refreshToken: token.refresh_token || credentials.refreshToken, expiresAt: token.expires_at,
  };
}
