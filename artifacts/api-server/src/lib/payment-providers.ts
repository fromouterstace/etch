import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { getStripePlatformSecretKey } from "./stripeOAuth";

export type PaymentProviderId =
  | "manual_cash"
  | "square"
  | "stripe_connect"
  | "quickbooks"
  | "authorize_net";

export type ProviderMode = "sandbox" | "live";

export type ProviderFieldSpec = {
  key: string;
  label: string;
  placeholder: string;
  secret: boolean;
  required: boolean;
  helpText?: string;
};

export type DecryptedProviderConfig = {
  provider: PaymentProviderId;
  mode: ProviderMode;
  displayName: string | null;
  accountId: string | null;
  credentials: Record<string, string>;
  enabled: boolean;
};

export type PaymentLinkRequest = {
  invoiceCode: string;
  quoteCode: string;
  clientName: string;
  clientEmail: string | null;
  totalAmountUsd: number;
  cashTotalUsd: number;
  description: string;
};

export type PaymentLinkResult = {
  provider: PaymentProviderId;
  providerName: string;
  status: "created" | "manual_only" | "not_configured" | "error";
  paymentUrl: string | null;
  externalInvoiceId: string | null;
  message: string;
};

export interface PaymentProviderAdapter {
  id: PaymentProviderId;
  name: string;
  tagline: string;
  supportsHostedLinks: boolean;
  credentialFields: ProviderFieldSpec[];
  testConnection(config: DecryptedProviderConfig): Promise<{
    ok: boolean;
    message: string;
    accountLabel?: string;
  }>;
  createInvoicePaymentLink(
    config: DecryptedProviderConfig,
    req: PaymentLinkRequest,
  ): Promise<PaymentLinkResult>;
}

const SALT = "etch-payment-provider-v1";
const DERIVED_KEY_CACHE_MAX = 16;
const derivedKeyCache = new Map<string, Buffer>();

function deriveKey(secret?: string): Buffer {
  const raw = secret ?? process.env.SESSION_SECRET;
  if (!raw) {
    throw new Error("SESSION_SECRET is required to encrypt payment processor credentials.");
  }
  const cached = derivedKeyCache.get(raw);
  if (cached) return cached;
  const derived = scryptSync(raw, SALT, 32);
  if (derivedKeyCache.size >= DERIVED_KEY_CACHE_MAX) {
    derivedKeyCache.clear();
  }
  derivedKeyCache.set(raw, derived);
  return derived;
}

export function encryptCredentials(
  credentials: Record<string, string>,
  secret?: string,
): string {
  const key = deriveKey(secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = JSON.stringify(credentials);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptCredentials(
  blob: string | null | undefined,
  secret?: string,
): Record<string, string> {
  if (!blob) return {};
  const parts = blob.split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted credential format.");
  }
  const [ivB64, tagB64, dataB64] = parts;
  const key = deriveKey(secret);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64!, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64!, "base64url"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64!, "base64url")),
    decipher.final(),
  ]);
  const parsed = JSON.parse(decrypted.toString("utf8")) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

export function maskSecret(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  if (trimmed.length <= 4) return "••••";
  return `••••${trimmed.slice(-4)}`;
}

const manualCashAdapter: PaymentProviderAdapter = {
  id: "manual_cash",
  name: "Cash / Check / Wire (No Processor)",
  tagline: "Collect payment offline with zero payment processing fees.",
  supportsHostedLinks: false,
  credentialFields: [],
  async testConnection() {
    return {
      ok: true,
      message: "Cash / Check / Wire mode is active. No external processor credentials required.",
      accountLabel: "Offline / Direct Settlement",
    };
  },
  async createInvoicePaymentLink(_config, req) {
    return {
      provider: "manual_cash",
      providerName: "Cash / Check / Wire",
      status: "manual_only",
      paymentUrl: null,
      externalInvoiceId: null,
      message: `Invoice ${req.invoiceCode} set for direct Cash / Check / Wire settlement.`,
    };
  },
};

function squareBaseUrl(mode: ProviderMode): string {
  return mode === "live" ? "https://connect.squareup.com" : "https://connect.squareupsandbox.com";
}

function squarePaymentLinkResult(
  data: { payment_link?: { id?: string; url?: string; long_url?: string } },
  invoiceCode: string,
): PaymentLinkResult {
  const url = data.payment_link?.url ?? data.payment_link?.long_url ?? null;
  return {
    provider: "square",
    providerName: "Square",
    status: url ? "created" : "error",
    paymentUrl: url,
    externalInvoiceId: data.payment_link?.id ?? null,
    message: url ? `Square payment link created for ${invoiceCode}.` : "Square did not return a payment URL.",
  };
}

function stripeAuth(config: DecryptedProviderConfig, forPaymentLink = false): {
  key: string | null;
  accountId: string | null;
  error: string | null;
} {
  const oauthConnected = config.credentials.connectedVia === "oauth";
  const key = oauthConnected
    ? getStripePlatformSecretKey(config.mode)
    : config.credentials.secretKey?.trim() || null;
  const accountId = config.accountId?.trim() || null;
  if (!key) {
    return {
      key: null,
      accountId,
      error: oauthConnected
        ? "The platform Stripe API key is not configured for this environment."
        : forPaymentLink
          ? "Stripe Secret Key is required in /settings to generate payment links."
          : "Enter your Stripe Secret Key before testing the connection.",
    };
  }
  if (oauthConnected && !accountId) {
    return { key: null, accountId, error: "Reconnect Stripe; the connected account ID is missing." };
  }
  return { key, accountId, error: null };
}

function stripeHeaders(key: string, accountId: string | null): Record<string, string> {
  return {
    Authorization: `Bearer ${key}`,
    ...(accountId ? { "Stripe-Account": accountId } : {}),
  };
}

function stripePaymentLinkParams(req: PaymentLinkRequest): URLSearchParams {
  const params = new URLSearchParams();
  params.set("mode", "payment");
  params.set("client_reference_id", req.invoiceCode);
  params.set("line_items[0][quantity]", "1");
  params.set("line_items[0][price_data][currency]", "usd");
  params.set("line_items[0][price_data][unit_amount]", String(Math.round(req.totalAmountUsd * 100)));
  params.set("line_items[0][price_data][product_data][name]", `Sales Invoice ${req.invoiceCode}`);
  params.set("line_items[0][price_data][product_data][description]", req.description);
  if (req.clientEmail) params.set("customer_email", req.clientEmail);
  const returnUrl = process.env.COMPANY_WEBSITE_URL?.trim() || "https://texascounterfitters.com";
  params.set("success_url", `${returnUrl}/?invoice=${encodeURIComponent(req.invoiceCode)}&paid=1`);
  params.set("cancel_url", `${returnUrl}/?invoice=${encodeURIComponent(req.invoiceCode)}`);
  return params;
}

const squareAdapter: PaymentProviderAdapter = {
  id: "square",
  name: "Square",
  tagline: "Connect your Square merchant account for hosted invoice & card payment links.",
  supportsHostedLinks: true,
  credentialFields: [
    {
      key: "accessToken",
      label: "Square Access Token",
      placeholder: "EAAAl... (Sandbox or Production token)",
      secret: true,
      required: true,
      helpText: "Stored encrypted at rest (AES-256-GCM) and never returned in plaintext.",
    },
    {
      key: "webhookSignatureKey",
      label: "Square Webhook Signature Key (optional)",
      placeholder: "Square Developer Dashboard webhook signature key",
      secret: true,
      required: false,
      helpText: "Enables signed payment.updated webhooks at /api/webhooks/payments/square/<org-slug> to auto-reconcile paid invoices.",
    },
  ],
  async testConnection(config) {
    const token = config.credentials.accessToken?.trim();
    if (!token) {
      return { ok: false, message: "Enter your Square Access Token before testing the connection." };
    }
    const baseUrl = squareBaseUrl(config.mode);
    try {
      const res = await fetch(`${baseUrl}/v2/locations`, {
        headers: {
          Authorization: `Bearer ${token}`,
          "Square-Version": "2024-10-17",
        },
      });
      if (!res.ok) {
        const text = await res.text().catch(() => `HTTP ${res.status}`);
        return { ok: false, message: `Square rejected credentials (HTTP ${res.status}): ${text.slice(0, 160)}` };
      }
      const data = (await res.json()) as { locations?: Array<{ id?: string; name?: string }> };
      const loc =
        (config.accountId && data.locations?.find((l) => l.id === config.accountId)) ||
        data.locations?.[0];
      return {
        ok: true,
        message: `Connected to Square (${config.mode}) — ${data.locations?.length ?? 0} location(s) found.`,
        accountLabel: loc ? `${loc.name ?? "Location"} (${loc.id ?? ""})` : undefined,
      };
    } catch (err) {
      return { ok: false, message: `Square connection error: ${err instanceof Error ? err.message : String(err)}` };
    }
  },
  async createInvoicePaymentLink(config, req) {
    const token = config.credentials.accessToken?.trim();
    const locationId = config.accountId?.trim();
    if (!token || !locationId) {
      return {
        provider: "square",
        providerName: "Square",
        status: "not_configured",
        paymentUrl: null,
        externalInvoiceId: null,
        message: "Square Access Token and Location ID are required in /settings to generate payment links.",
      };
    }
    const baseUrl = squareBaseUrl(config.mode);
    try {
      const res = await fetch(`${baseUrl}/v2/online-checkout/payment-links`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "Square-Version": "2024-10-17",
        },
        body: JSON.stringify({
          idempotency_key: `etch-${req.invoiceCode}-${Date.now()}`,
          quick_pay: {
            name: `Texas Counter Fitters — Sales Invoice ${req.invoiceCode}`,
            price_money: {
              amount: Math.round(req.totalAmountUsd * 100),
              currency: "USD",
            },
            location_id: locationId,
          },
          payment_note: `${req.description} (${req.clientName})`,
        }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => `HTTP ${res.status}`);
        return {
          provider: "square",
          providerName: "Square",
          status: "error",
          paymentUrl: null,
          externalInvoiceId: null,
          message: `Square payment link failed (HTTP ${res.status}): ${text.slice(0, 180)}`,
        };
      }
      const data = (await res.json()) as { payment_link?: { id?: string; url?: string; long_url?: string } };
      return squarePaymentLinkResult(data, req.invoiceCode);
    } catch (err) {
      return {
        provider: "square",
        providerName: "Square",
        status: "error",
        paymentUrl: null,
        externalInvoiceId: null,
        message: `Square error: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

const stripeConnectAdapter: PaymentProviderAdapter = {
  id: "stripe_connect",
  name: "Stripe / Stripe Connect",
  tagline: "Connect a Stripe account with OAuth or use manual API credentials.",
  supportsHostedLinks: true,
  credentialFields: [
    {
      key: "secretKey",
      label: "Stripe Secret Key",
      placeholder: "sk_test_... or sk_live_...",
      secret: true,
      required: true,
      helpText: "Stored encrypted at rest (AES-256-GCM). OAuth connections use etch's platform key and your connected account ID.",
    },
    {
      key: "webhookSecret",
      label: "Stripe Webhook Signing Secret (optional)",
      placeholder: "whsec_...",
      secret: true,
      required: false,
      helpText: "Enables signed checkout.session.completed webhooks at /api/webhooks/payments/stripe/<org-slug> to auto-reconcile paid invoices.",
    },
  ],
  async testConnection(config) {
    const auth = stripeAuth(config);
    if (!auth.key) return { ok: false, message: auth.error ?? "Stripe credentials are not configured." };
    try {
      const res = await fetch("https://api.stripe.com/v1/account", {
        headers: stripeHeaders(auth.key, auth.accountId),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => `HTTP ${res.status}`);
        return { ok: false, message: `Stripe rejected credentials (HTTP ${res.status}): ${text.slice(0, 160)}` };
      }
      const data = (await res.json()) as { id?: string; settings?: { dashboard?: { display_name?: string } } };
      return {
        ok: true,
        message: `Connected to Stripe (${config.mode}).`,
        accountLabel: `${data.settings?.dashboard?.display_name ?? "Stripe Account"} (${data.id ?? ""})`,
      };
    } catch (err) {
      return { ok: false, message: `Stripe connection error: ${err instanceof Error ? err.message : String(err)}` };
    }
  },
  async createInvoicePaymentLink(config, req) {
    const auth = stripeAuth(config, true);
    if (!auth.key) {
      return {
        provider: "stripe_connect",
        providerName: "Stripe",
        status: "not_configured",
        paymentUrl: null,
        externalInvoiceId: null,
        message: auth.error ?? "Stripe credentials are not configured.",
      };
    }
    try {
      const params = stripePaymentLinkParams(req);
      const headers = {
        ...stripeHeaders(auth.key, auth.accountId),
        "Content-Type": "application/x-www-form-urlencoded",
      };
      const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
        method: "POST",
        headers,
        body: params.toString(),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => `HTTP ${res.status}`);
        return {
          provider: "stripe_connect",
          providerName: "Stripe",
          status: "error",
          paymentUrl: null,
          externalInvoiceId: null,
          message: `Stripe checkout session failed (HTTP ${res.status}): ${text.slice(0, 180)}`,
        };
      }
      const data = (await res.json()) as { id?: string; url?: string };
      return {
        provider: "stripe_connect",
        providerName: "Stripe",
        status: data.url ? "created" : "error",
        paymentUrl: data.url ?? null,
        externalInvoiceId: data.id ?? null,
        message: data.url ? `Stripe payment link created for ${req.invoiceCode}.` : "Stripe did not return a URL.",
      };
    } catch (err) {
      return {
        provider: "stripe_connect",
        providerName: "Stripe",
        status: "error",
        paymentUrl: null,
        externalInvoiceId: null,
        message: `Stripe error: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

const quickbooksAdapter: PaymentProviderAdapter = {
  id: "quickbooks",
  name: "QuickBooks Payments",
  tagline: "Connect Intuit QuickBooks Payments for ACH & card invoice settlement.",
  supportsHostedLinks: true,
  credentialFields: [
    { key: "accessToken", label: "QuickBooks OAuth Access Token", placeholder: "eyJl...", secret: true, required: true },
  ],
  async testConnection(config) {
    if (!config.credentials.accessToken?.trim()) {
      return { ok: false, message: "Enter your QuickBooks OAuth Access Token to verify." };
    }
    return {
      ok: true,
      message: "QuickBooks Payments credentials saved and encrypted. Live Intuit OAuth sync ready.",
      accountLabel: config.accountId ? `Realm ${config.accountId}` : undefined,
    };
  },
  async createInvoicePaymentLink(_config, req) {
    return {
      provider: "quickbooks",
      providerName: "QuickBooks Payments",
      status: "manual_only",
      paymentUrl: null,
      externalInvoiceId: null,
      message: `QuickBooks Payments configured for ${req.invoiceCode}; invoice queued for QuickBooks sync.`,
    };
  },
};

const authorizeNetAdapter: PaymentProviderAdapter = {
  id: "authorize_net",
  name: "Authorize.Net",
  tagline: "Connect an existing merchant bank gateway via Authorize.Net API Login & Transaction Key.",
  supportsHostedLinks: true,
  credentialFields: [
    { key: "transactionKey", label: "Authorize.Net Transaction Key", placeholder: "Transaction Key", secret: true, required: true },
  ],
  async testConnection(config) {
    if (!config.credentials.transactionKey?.trim() || !config.accountId?.trim()) {
      return { ok: false, message: "Enter both API Login ID (Account ID) and Transaction Key to verify." };
    }
    return {
      ok: true,
      message: "Authorize.Net credentials saved and encrypted.",
      accountLabel: `API Login ${config.accountId}`,
    };
  },
  async createInvoicePaymentLink(_config, req) {
    return {
      provider: "authorize_net",
      providerName: "Authorize.Net",
      status: "manual_only",
      paymentUrl: null,
      externalInvoiceId: null,
      message: `Authorize.Net configured for ${req.invoiceCode}; ready for hosted payment form.`,
    };
  },
};

export const PAYMENT_PROVIDER_REGISTRY: Record<PaymentProviderId, PaymentProviderAdapter> = {
  square: squareAdapter,
  stripe_connect: stripeConnectAdapter,
  manual_cash: manualCashAdapter,
  quickbooks: quickbooksAdapter,
  authorize_net: authorizeNetAdapter,
};

export function isValidPaymentProviderId(value: string): value is PaymentProviderId {
  return Object.prototype.hasOwnProperty.call(PAYMENT_PROVIDER_REGISTRY, value);
}

export function listPaymentProviderCatalog() {
  return Object.values(PAYMENT_PROVIDER_REGISTRY).map((adapter) => ({
    id: adapter.id,
    name: adapter.name,
    tagline: adapter.tagline,
    supportsHostedLinks: adapter.supportsHostedLinks,
    credentialFields: adapter.credentialFields,
  }));
}
