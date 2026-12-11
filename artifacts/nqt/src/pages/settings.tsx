import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Save,
  Percent,
  CreditCard,
  Calculator,
  Loader2,
  Plug,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  ExternalLink,
  Copy,
  Check,
  Unplug,
  Building2,
  Globe,
  Image as ImageIcon,
} from "lucide-react";
import { Link } from "wouter";
import { PageHeader, ErrorState, TableSkeleton } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOperator } from "@/lib/operator";
import { useToast } from "@/hooks/use-toast";
import { usd, errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

type AppSettingsPayload = {
  salesTaxRatePercent: number;
  paymentProcessingFeePercent: number;
  updatedBy: string | null;
  updatedAt: string;
};

export default function SettingsPage() {
  const { code } = useOperator();
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data, isLoading, isError, error, refetch } = useQuery<AppSettingsPayload>({
    queryKey: ["app-settings"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/settings"), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load settings (HTTP ${res.status})`);
      return (await res.json()) as AppSettingsPayload;
    },
  });

  const [taxRate, setTaxRate] = useState("8.25");
  const [feeRate, setFeeRate] = useState("3");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) {
      setTaxRate(String(data.salesTaxRatePercent));
      setFeeRate(String(data.paymentProcessingFeePercent));
    }
  }, [data]);

  const parsedTax = Math.max(0, Math.min(100, Number(taxRate) || 0));
  const parsedFee = Math.max(0, Math.min(100, Number(feeRate) || 0));

  const sampleSubtotal = 3000;
  const sampleTax = Math.round(sampleSubtotal * (parsedTax / 100) * 100) / 100;
  const sampleFee = Math.round((sampleSubtotal + sampleTax) * (parsedFee / 100) * 100) / 100;
  const sampleTotal = Math.round((sampleSubtotal + sampleTax + sampleFee) * 100) / 100;

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch(apiUrl("/api/settings"), {
        method: "PATCH",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          salesTaxRatePercent: parsedTax,
          paymentProcessingFeePercent: parsedFee,
          updatedBy: code,
        }),
      });
      const json = (await res.json()) as AppSettingsPayload & { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to save settings (HTTP ${res.status})`);
      qc.setQueryData(["app-settings"], json);
      toast({
        title: "Quote settings saved",
        description: `Sales tax set to ${json.salesTaxRatePercent}% and payment processing fee set to ${json.paymentProcessingFeePercent}%.`,
      });
    } catch (e) {
      toast({ title: "Could not save settings", description: errMsg(e), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader
        kicker="Configuration · Sales Quote Pricing"
        title="Settings"
      />

      {isError ? (
        <ErrorState onRetry={() => refetch()} msg={errMsg(error)} />
      ) : isLoading ? (
        <TableSkeleton rows={3} />
      ) : (
        <>
          <OrganizationBrandingSection />

          <div className="rounded-lg border border-card-border bg-card p-6 space-y-5">
            <div>
              <h2 className="text-base font-semibold">Sales Tax &amp; Payment Processing Fee</h2>
              <p className="text-xs text-muted-foreground mt-1">
                Applied automatically to every finalized Sales Quote in the Sales Quote Builder and itemized on emailed quotes.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="input-sales-tax" className="text-xs font-medium flex items-center gap-1.5">
                  <Percent className="h-3.5 w-3.5 text-muted-foreground" />
                  Sales Tax Rate (%)
                </Label>
                <Input
                  id="input-sales-tax"
                  data-testid="input-sales-tax-rate"
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  value={taxRate}
                  onChange={(e) => setTaxRate(e.target.value)}
                  className="font-mono rounded-sm"
                />
                <p className="text-[11px] text-muted-foreground">
                  Applied to the post-discount taxable subtotal (e.g. 8.25 for Texas).
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="input-processing-fee" className="text-xs font-medium flex items-center gap-1.5">
                  <CreditCard className="h-3.5 w-3.5 text-muted-foreground" />
                  Payment Processing Fee (%)
                </Label>
                <Input
                  id="input-processing-fee"
                  data-testid="input-processing-fee-rate"
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  value={feeRate}
                  onChange={(e) => setFeeRate(e.target.value)}
                  className="font-mono rounded-sm"
                />
                <p className="text-[11px] text-muted-foreground">
                  Applied to subtotal + sales tax (set to 0 to waive).
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-border">
              <div className="text-[11px] text-muted-foreground font-mono">
                {data?.updatedBy ? `Last updated by ${data.updatedBy}` : "Using default rates"}
              </div>
              <Button
                data-testid="button-save-settings"
                disabled={saving}
                onClick={() => void save()}
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                {saving ? "Saving…" : "Save Settings"}
              </Button>
            </div>
          </div>

          <div className="rounded-lg border border-border bg-secondary/30 p-5 space-y-2.5 text-xs">
            <div className="font-semibold flex items-center gap-1.5 text-foreground">
              <Calculator className="h-3.5 w-3.5 text-primary" />
              Example Quote Calculation ($3,000.00 Taxable Subtotal)
            </div>
            <div className="space-y-1 max-w-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Taxable Subtotal</span>
                <span className="font-mono">{usd(sampleSubtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Sales Tax ({parsedTax}%)</span>
                <span className="font-mono">{usd(sampleTax)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Payment Processing Fee ({parsedFee}%)</span>
                <span className="font-mono">{usd(sampleFee)}</span>
              </div>
              <div className="flex justify-between font-semibold text-sm pt-1.5 border-t border-border">
                <span>Example Final Total</span>
                <span className="font-mono">{usd(sampleTotal)}</span>
              </div>
            </div>
          </div>

          <PaymentProviderSection />
        </>
      )}
    </div>
  );
}

type ProviderCatalogItem = {
  id: string;
  name: string;
  tagline: string;
  supportsHostedLinks: boolean;
  credentialFields: Array<{
    key: string;
    label: string;
    placeholder: string;
    secret: boolean;
    required: boolean;
    helpText?: string;
  }>;
};

type PaymentProviderResponse = {
  config: {
    organizationKey: string;
    provider: string;
    mode: "sandbox" | "live";
    displayName: string | null;
    accountId: string | null;
    hasCredentials: boolean;
    credentialHint: string | null;
    enabled: boolean;
    webhookPath: string;
    updatedBy: string | null;
    updatedAt: string;
  };
  catalog: ProviderCatalogItem[];
};

const ACCOUNT_ID_LABELS: Record<string, { label: string; placeholder: string }> = {
  square: { label: "Square Location ID", placeholder: "LXXXXXXXXXXXX" },
  stripe_connect: { label: "Stripe Connected Account ID (optional)", placeholder: "acct_1..." },
  quickbooks: { label: "QuickBooks Realm / Company ID", placeholder: "1234567890" },
  authorize_net: { label: "Authorize.Net API Login ID", placeholder: "API Login ID" },
};

function PaymentProviderSection() {
  const { code } = useOperator();
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data, isLoading, refetch: refetchProvider } = useQuery<PaymentProviderResponse>({
    queryKey: ["payment-provider-settings"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/settings/payment-provider"), { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load payment processor settings");
      return (await res.json()) as PaymentProviderResponse;
    },
  });

  const { data: squareOAuth } = useQuery<{
    configured: boolean;
    callbackUrl: string;
    scopes: string[];
  }>({
    queryKey: ["square-oauth-status"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/oauth/square/status"), { credentials: "include" });
      if (!res.ok) throw new Error("Failed to check Square OAuth status");
      return (await res.json()) as { configured: boolean; callbackUrl: string; scopes: string[] };
    },
  });

  const [provider, setProvider] = useState("manual_cash");
  const [mode, setMode] = useState<"sandbox" | "live">("sandbox");
  const [accountId, setAccountId] = useState("");
  const [creds, setCreds] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    accountLabel?: string;
  } | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const status = params.get("square_oauth");
    if (!status) return;
    if (status === "connected") {
      const loc = params.get("location");
      toast({
        title: "Square account connected",
        description: loc
          ? `Connected to Square location "${loc}". Sales Quotes and Invoices will now include live Square payment links.`
          : "Connected to Square via OAuth.",
      });
      void refetchProvider();
    } else if (status === "denied") {
      toast({
        title: "Square connection cancelled",
        description: "You declined the Square authorization prompt.",
        variant: "destructive",
      });
    } else if (status === "error") {
      toast({
        title: "Square connection failed",
        description: `OAuth error: ${params.get("reason") ?? "unknown"}`,
        variant: "destructive",
      });
    }
    window.history.replaceState({}, "", window.location.pathname);
  }, []);

  const disconnectSquare = async () => {
    setDisconnecting(true);
    try {
      const res = await fetch(apiUrl("/api/oauth/square/disconnect"), {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) throw new Error(`Disconnect failed (HTTP ${res.status})`);
      void refetchProvider();
      toast({ title: "Square disconnected", description: "Reverted to Cash / Check / Wire mode." });
    } catch (e) {
      toast({ title: "Could not disconnect Square", description: errMsg(e), variant: "destructive" });
    } finally {
      setDisconnecting(false);
    }
  };

  useEffect(() => {
    if (data?.config) {
      setProvider(data.config.provider);
      setMode(data.config.mode === "live" ? "live" : "sandbox");
      setAccountId(data.config.accountId ?? "");
      setCreds({});
    }
  }, [data?.config?.provider, data?.config?.mode, data?.config?.accountId]);

  const catalog = data?.catalog ?? [];
  const activeMeta = catalog.find((c) => c.id === provider);
  const accountField = ACCOUNT_ID_LABELS[provider];

  const saveProvider = async () => {
    setSaving(true);
    setTestResult(null);
    try {
      const res = await fetch(apiUrl("/api/settings/payment-provider"), {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          provider,
          mode,
          accountId: accountId.trim() || undefined,
          credentials: creds,
          enabled: true,
          updatedBy: code,
        }),
      });
      const json = (await res.json()) as PaymentProviderResponse & { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to save provider (HTTP ${res.status})`);
      qc.setQueryData(["payment-provider-settings"], json);
      setCreds({});
      toast({
        title: "Payment processor saved",
        description: `${activeMeta?.name ?? provider} (${mode}) is now active for Sales Invoices.`,
      });
    } catch (e) {
      toast({ title: "Could not save payment processor", description: errMsg(e), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const testConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch(apiUrl("/api/settings/payment-provider/test"), {
        method: "POST",
        credentials: "include",
      });
      const json = (await res.json()) as {
        ok: boolean;
        message: string;
        accountLabel?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || `Connection test failed (HTTP ${res.status})`);
      setTestResult(json);
    } catch (e) {
      setTestResult({ ok: false, message: errMsg(e) });
    } finally {
      setTesting(false);
    }
  };

  if (isLoading) return <TableSkeleton rows={3} />;

  return (
    <div className="rounded-lg border border-card-border bg-card p-6 space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Plug className="h-4 w-4 text-primary" />
            Distributor Payment Processor (Bring Your Own Processor)
          </h2>
          <p className="text-xs text-muted-foreground mt-1">
            Plug in your merchant account (Square, Stripe, QuickBooks, or Authorize.Net) to embed hosted online payment links directly into finalized Sales Invoices.
          </p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[10px] font-mono text-emerald-800 shrink-0">
          <ShieldCheck className="h-3 w-3" />
          AES-256 Encrypted
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {catalog.map((item) => {
          const active = provider === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`select-provider-${item.id}`}
              onClick={() => {
                setProvider(item.id);
                setTestResult(null);
              }}
              className={cn(
                "text-left rounded-lg border p-3 transition-all",
                active
                  ? "border-primary bg-primary/[0.06] ring-1 ring-primary"
                  : "border-card-border bg-background hover:border-foreground/40",
              )}
            >
              <div className="font-semibold text-xs">{item.name}</div>
              <div className="text-[11px] text-muted-foreground mt-1 leading-snug">
                {item.tagline}
              </div>
            </button>
          );
        })}
      </div>

      {provider !== "manual_cash" && (
        <div className="rounded-lg border border-border bg-secondary/30 p-4 space-y-4">
          {provider === "square" && (
            <div className="rounded-lg border border-border bg-white p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold flex items-center gap-1.5">
                    1-Click Connect with Square (OAuth)
                    {data?.config.provider === "square" && data.config.hasCredentials && (
                      <span className="rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-mono">
                        Connected
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Sign in to your Square merchant account—no manual token copy-paste. Your primary Location ID is discovered automatically.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {data?.config.provider === "square" && data.config.hasCredentials && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-destructive border-destructive/30 hover:bg-destructive/10"
                      disabled={disconnecting}
                      onClick={() => void disconnectSquare()}
                    >
                      <Unplug className="w-3.5 h-3.5" />
                      Disconnect
                    </Button>
                  )}
                  <Button
                    data-testid="button-connect-square-oauth"
                    size="sm"
                    disabled={!squareOAuth?.configured}
                    onClick={() => {
                      window.location.href = apiUrl(`/api/oauth/square/start?mode=${mode}`);
                    }}
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    {data?.config.provider === "square" && data.config.hasCredentials
                      ? "Reconnect Square"
                      : "Connect with Square"}
                  </Button>
                </div>
              </div>

              {!squareOAuth?.configured && squareOAuth?.callbackUrl && (
                <div className="rounded-md border border-amber-200 bg-amber-50/70 p-2.5 text-[11px] text-amber-950 space-y-1.5">
                  <div className="font-medium">
                    One-time SaaS setup: add <span className="font-mono">SQUARE_OAUTH_CLIENT_ID</span> and{" "}
                    <span className="font-mono">SQUARE_OAUTH_CLIENT_SECRET</span> in Replit Secrets, and paste this Redirect URL into your Square Developer App → OAuth:
                  </div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 truncate rounded bg-white border border-amber-200 px-2 py-1 font-mono text-[10.5px]">
                      {squareOAuth.callbackUrl}
                    </code>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-[11px]"
                      onClick={async () => {
                        await navigator.clipboard.writeText(squareOAuth.callbackUrl);
                        setCopiedCallback(true);
                        setTimeout(() => setCopiedCallback(false), 2000);
                      }}
                    >
                      {copiedCallback ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      {copiedCallback ? "Copied" : "Copy"}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <Label className="text-xs font-medium">Environment</Label>
            <div className="inline-flex rounded border border-border bg-white p-0.5 text-xs font-mono">
              <button
                type="button"
                onClick={() => setMode("sandbox")}
                className={cn(
                  "px-2.5 py-1 rounded-sm",
                  mode === "sandbox" ? "bg-foreground text-background" : "text-muted-foreground",
                )}
              >
                Sandbox
              </button>
              <button
                type="button"
                onClick={() => setMode("live")}
                className={cn(
                  "px-2.5 py-1 rounded-sm",
                  mode === "live" ? "bg-foreground text-background" : "text-muted-foreground",
                )}
              >
                Live
              </button>
            </div>
          </div>

          {accountField && (
            <div className="space-y-1">
              <Label className="text-xs font-medium">{accountField.label}</Label>
              <Input
                data-testid="input-provider-account-id"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                placeholder={accountField.placeholder}
                className="font-mono text-xs bg-white rounded-sm"
              />
            </div>
          )}

          {activeMeta?.credentialFields.map((field) => (
            <div key={field.key} className="space-y-1">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-medium">{field.label}</Label>
                {data?.config.provider === provider && data.config.credentialHint && (
                  <span className="font-mono text-[11px] text-emerald-700">
                    Saved: {data.config.credentialHint}
                  </span>
                )}
              </div>
              <Input
                data-testid={`input-provider-${field.key}`}
                type={field.secret ? "password" : "text"}
                value={creds[field.key] ?? ""}
                onChange={(e) => setCreds((cur) => ({ ...cur, [field.key]: e.target.value }))}
                placeholder={
                  data?.config.provider === provider && data.config.hasCredentials
                    ? "Leave blank to keep saved encrypted credential"
                    : field.placeholder
                }
                className="font-mono text-xs bg-white rounded-sm"
              />
              {field.helpText && (
                <p className="text-[11px] text-muted-foreground">{field.helpText}</p>
              )}
            </div>
          ))}

          {data?.config.webhookPath && (
            <div className="text-[11px] text-muted-foreground font-mono pt-1">
              Webhook endpoint: <span className="text-foreground">{data.config.webhookPath}</span>
            </div>
          )}
        </div>
      )}

      {testResult && (
        <div
          data-testid="payment-provider-test-result"
          className={cn(
            "rounded-lg border p-3 text-xs flex items-start gap-2",
            testResult.ok
              ? "border-emerald-200 bg-emerald-50 text-emerald-950"
              : "border-destructive/30 bg-destructive/10 text-destructive",
          )}
        >
          {testResult.ok ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <div>
            <div className="font-semibold">{testResult.message}</div>
            {testResult.accountLabel && (
              <div className="font-mono text-[11px] opacity-80 mt-0.5">{testResult.accountLabel}</div>
            )}
          </div>
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
        <Button
          data-testid="button-test-provider"
          variant="outline"
          disabled={testing || saving}
          onClick={() => void testConnection()}
        >
          {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plug className="w-4 h-4" />}
          {testing ? "Testing…" : "Test Connection"}
        </Button>
        <Button
          data-testid="button-save-provider"
          disabled={saving}
          onClick={() => void saveProvider()}
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {saving ? "Saving…" : "Save Payment Processor"}
        </Button>
      </div>
    </div>
  );
}

type OrgBrandingPayload = {
  id: number;
  slug: string;
  name: string;
  logoUrl: string | null;
  websiteUrl: string | null;
  updatedAt: string;
};

function OrganizationBrandingSection() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data } = useQuery<OrgBrandingPayload>({
    queryKey: ["org-branding"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/settings/organization"), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load organization profile (HTTP ${res.status})`);
      return (await res.json()) as OrgBrandingPayload;
    },
  });

  const [name, setName] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) {
      setName(data.name ?? "");
      setWebsiteUrl(data.websiteUrl ?? "");
      setLogoUrl(data.logoUrl ?? "");
    }
  }, [data]);

  const saveBranding = async () => {
    setSaving(true);
    try {
      const res = await fetch(apiUrl("/api/settings/organization"), {
        method: "PATCH",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          websiteUrl: websiteUrl.trim() || null,
          logoUrl: logoUrl.trim() || null,
        }),
      });
      const json = (await res.json()) as OrgBrandingPayload & { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to save organization (HTTP ${res.status})`);
      qc.setQueryData(["org-branding"], json);
      await qc.invalidateQueries();
      toast({
        title: "Organization profile saved",
        description: `${json.name} branding updated for sidebar, emails, and public showroom.`,
      });
    } catch (e) {
      toast({ title: "Could not save organization", description: errMsg(e), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const showroomPath = data?.slug ? `/showroom/${data.slug}` : "/showroom/tcf";

  return (
    <div className="rounded-lg border border-card-border bg-card p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Building2 className="h-4 w-4 text-primary" />
            Organization Branding &amp; Public Showroom
          </h2>
          <p className="text-xs text-muted-foreground mt-1">
            Displayed in the workspace sidebar, outbound quote/invoice emails, and your public showroom page.
          </p>
        </div>
        <Link
          href={showroomPath}
          data-testid="link-public-showroom"
          className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-sm border border-border bg-secondary/40 hover:bg-secondary transition-colors"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Open {showroomPath}
        </Link>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="space-y-1.5">
          <Label htmlFor="input-org-name" className="text-xs font-medium flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
            Company Name
          </Label>
          <Input
            id="input-org-name"
            data-testid="input-org-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Texas Counter Fitters"
            className="rounded-sm"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="input-org-website" className="text-xs font-medium flex items-center gap-1.5">
            <Globe className="h-3.5 w-3.5 text-muted-foreground" />
            Website URL
          </Label>
          <Input
            id="input-org-website"
            data-testid="input-org-website"
            value={websiteUrl}
            onChange={(e) => setWebsiteUrl(e.target.value)}
            placeholder="https://yourcompany.com"
            className="rounded-sm font-mono text-xs"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="input-org-logo" className="text-xs font-medium flex items-center gap-1.5">
            <ImageIcon className="h-3.5 w-3.5 text-muted-foreground" />
            Logo URL (optional)
          </Label>
          <Input
            id="input-org-logo"
            data-testid="input-org-logo"
            value={logoUrl}
            onChange={(e) => setLogoUrl(e.target.value)}
            placeholder="https://yourcompany.com/logo.png"
            className="rounded-sm font-mono text-xs"
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 pt-1">
        <div className="text-[11px] text-muted-foreground font-mono">
          {data?.slug ? `Tenant slug: ${data.slug}` : ""}
        </div>
        <Button
          data-testid="button-save-org-branding"
          disabled={saving || !name.trim()}
          onClick={() => void saveBranding()}
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {saving ? "Saving…" : "Save Branding"}
        </Button>
      </div>
    </div>
  );
}
