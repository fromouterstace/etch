import { useEffect, useRef, useState } from "react";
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
  Mail,
  Sparkles,
  Warehouse,
  UserPlus,
  Trash2,
  Plus,
  Play,
  Volume2,
  VolumeX,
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
import { DEFAULT_VANESSA_VOICE, savedSoundEnabled, savedVoiceId, saveSoundEnabled, saveVoiceId, VANESSA_VOICES, type VanessaVoiceId } from "@/lib/vanessa-voice";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

type AppSettingsPayload = {
  salesTaxRatePercent: number;
  paymentProcessingFeePercent: number;
  refundWindowHours: number | null;
  refundWindowConfigured: boolean;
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
  const [refundHours, setRefundHours] = useState("");
  const [noRefundWindow, setNoRefundWindow] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) {
      setTaxRate(String(data.salesTaxRatePercent));
      setFeeRate(String(data.paymentProcessingFeePercent));
      setRefundHours(data.refundWindowHours == null ? "" : String(data.refundWindowHours));
      setNoRefundWindow(data.refundWindowConfigured && data.refundWindowHours == null);
    }
  }, [data]);

  const parsedTax = Math.max(0, Math.min(100, Number(taxRate) || 0));
  const parsedFee = Math.max(0, Math.min(100, Number(feeRate) || 0));
  const parsedRefundHours = refundHours.trim() === "" ? NaN : Number(refundHours);
  const refundPolicySelected = noRefundWindow || refundHours.trim() !== "";
  const refundPolicyValid = !refundPolicySelected ||
    (Number.isInteger(parsedRefundHours) && parsedRefundHours >= 0 && parsedRefundHours <= 8760);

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
          ...(refundPolicySelected
            ? { refundWindowHours: noRefundWindow ? null : parsedRefundHours }
            : {}),
          updatedBy: code,
        }),
      });
      const json = (await res.json()) as AppSettingsPayload & { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to save settings (HTTP ${res.status})`);
      qc.setQueryData(["app-settings"], json);
      toast({
        title: "Quote settings saved",
        description: `Sales tax: ${json.salesTaxRatePercent}%; processing fee: ${json.paymentProcessingFeePercent}%; refund window: ${json.refundWindowConfigured ? json.refundWindowHours == null ? "none" : `${json.refundWindowHours} hours` : "not set"}.`,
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
          <OperatingOverheadRatesSection />
          <FacilitiesSection />
          <TeamInvitationsSection />
          <TenantBillingSection />
          <EmailProviderSection />
          <VanessaVoiceControls />

          <div className="rounded-lg border border-card-border bg-card p-6 space-y-5">
            <div>
              <h2 className="text-base font-semibold">Sales Tax, Processing Fee &amp; Refund Policy</h2>
              <p className="text-xs text-muted-foreground mt-1">
                Tax and processing fee apply to quotes. The refund window records your policy for purchases.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="input-sales-tax" className="text-xs font-medium flex items-center gap-1.5">
                  <Percent className="h-3.5 w-3.5 text-muted-foreground" />
                  Local Sales Tax Rate (%)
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

              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="input-refund-window" className="text-xs font-medium">
                  Refund window closes (hours after full payment)
                </Label>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <Input
                    id="input-refund-window"
                    data-testid="input-refund-window-hours"
                    type="number"
                    min={0}
                    max={8760}
                    step={1}
                    value={refundHours}
                    disabled={noRefundWindow}
                    onChange={(e) => setRefundHours(e.target.value)}
                    placeholder="For example, 72"
                    className="max-w-48 font-mono rounded-sm"
                  />
                  <label htmlFor="input-no-refund-window" className="flex items-center gap-2 text-xs">
                    <input
                      id="input-no-refund-window"
                      data-testid="checkbox-no-refund-window"
                      type="checkbox"
                      checked={noRefundWindow}
                      onChange={(e) => setNoRefundWindow(e.target.checked)}
                      className="h-4 w-4 accent-primary"
                    />
                    No refunds; keep in Sold for manual move
                  </label>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  After full payment, eligible invoice slabs move automatically from Sold Den 3.0.0 to Final Den 3.0.1.
                  Choose a whole number from 0 to 8,760 hours, or keep invoices in Sold for manual movement.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-border">
              <div className="text-[11px] text-muted-foreground font-mono">
                {data?.updatedBy ? `Last updated by ${data.updatedBy}` : "Using default rates"}
              </div>
              <Button
                data-testid="button-save-settings"
                disabled={saving || !refundPolicyValid}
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

function VanessaVoiceControls() {
  const [voiceId, setVoiceId] = useState<VanessaVoiceId>(DEFAULT_VANESSA_VOICE);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [playingId, setPlayingId] = useState<VanessaVoiceId | null>(null);
  const [voiceError, setVoiceError] = useState("");
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    setVoiceId(savedVoiceId());
    setSoundEnabled(savedSoundEnabled());
  }, []);

  useEffect(() => () => {
    audioRef.current?.pause();
  }, []);

  const chooseVoice = (id: VanessaVoiceId) => {
    setVoiceId(id);
    saveVoiceId(id);
  };
  const setSound = (enabled: boolean) => {
    setSoundEnabled(enabled);
    saveSoundEnabled(enabled);
    if (!enabled) {
      audioRef.current?.pause();
      setPlayingId(null);
    }
  };
  const preview = async (id: VanessaVoiceId, previewUrl: string) => {
    setVoiceError("");
    if (playingId === id && audioRef.current) {
      audioRef.current.pause();
      setPlayingId(null);
      return;
    }
    audioRef.current?.pause();
    const audio = new Audio(previewUrl);
    audioRef.current = audio;
    audio.onended = () => setPlayingId(null);
    audio.onerror = () => {
      setPlayingId(null);
      setVoiceError("Voice preview is unavailable right now. Your captions remain available.");
    };
    try {
      await audio.play();
      setPlayingId(id);
    } catch {
      setPlayingId(null);
      setVoiceError("Voice preview is unavailable right now. Your captions remain available.");
    }
  };

  return (
    <section className="rounded-lg border border-card-border bg-card p-6 space-y-5" aria-labelledby="vanessa-voice-heading">
      <div>
        <p className="text-[10px] font-mono uppercase tracking-[.16em] text-muted-foreground">Vanessa</p>
        <h2 id="vanessa-voice-heading" className="mt-1 text-base font-semibold">Voice controls</h2>
        <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">Choose a guide voice and preview it before using audio in onboarding. Captions stay visible whether sound is on or off.</p>
      </div>
      <div className="flex flex-col gap-3 rounded-md border border-border bg-secondary/30 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          {soundEnabled ? <Volume2 className="mt-0.5 h-4 w-4 text-primary" /> : <VolumeX className="mt-0.5 h-4 w-4 text-muted-foreground" />}
          <div><p className="text-sm font-medium">Onboarding audio</p><p className="mt-0.5 text-xs text-muted-foreground">Off by default. This preference is stored on this device.</p></div>
        </div>
        <button type="button" role="switch" aria-checked={soundEnabled} onClick={() => setSound(!soundEnabled)} className={cn("relative h-7 w-12 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2", soundEnabled ? "bg-primary" : "bg-muted-foreground/35")} data-testid="switch-vanessa-sound">
          <span className={cn("absolute top-1 h-5 w-5 rounded-full bg-background shadow-sm transition-transform", soundEnabled ? "translate-x-6" : "translate-x-1")} />
          <span className="sr-only">{soundEnabled ? "Turn onboarding audio off" : "Turn onboarding audio on"}</span>
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {VANESSA_VOICES.map((voice) => {
          const selected = voiceId === voice.id;
          return <article key={voice.id} className={cn("rounded-md border p-4", selected ? "border-primary/50 bg-primary/5" : "border-border bg-background")}>
            <div className="flex items-start justify-between gap-3">
              <div><h3 className="text-sm font-semibold">{voice.name}</h3><p className="mt-1 break-all font-mono text-[10px] leading-4 text-muted-foreground">{voice.id}</p></div>
              {selected && <span className="rounded-full bg-primary/10 px-2 py-1 text-[10px] font-medium text-primary">Selected</span>}
            </div>
            <div className="mt-4 flex items-center gap-2">
              <Button variant={selected ? "default" : "outline"} size="sm" onClick={() => chooseVoice(voice.id)} aria-pressed={selected} data-testid={`button-select-vanessa-voice-${voice.name.toLowerCase()}`}>{selected ? "Selected voice" : "Choose voice"}</Button>
              <Button variant="ghost" size="sm" onClick={() => void preview(voice.id, voice.previewUrl)} aria-label={`${playingId === voice.id ? "Stop" : "Preview"} ${voice.name}'s voice`} data-testid={`button-preview-vanessa-voice-${voice.name.toLowerCase()}`}>
                {playingId === voice.id ? <VolumeX className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                {playingId === voice.id ? "Stop" : "Preview"}
              </Button>
            </div>
          </article>;
        })}
      </div>
      <div className="rounded-md bg-secondary/40 px-4 py-3">
        <p className="text-xs text-muted-foreground">Selected voice ID</p>
        <code className="mt-1 block break-all font-mono text-xs text-foreground" data-testid="text-selected-vanessa-voice-id">{voiceId}</code>
      </div>
      {voiceError && <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">{voiceError}</p>}
    </section>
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

function handlePaymentOAuthCallbackParams(
  toast: ReturnType<typeof useToast>["toast"],
  refetchProvider: () => unknown,
) {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  const status = params.get("square_oauth");
  const stripeStatus = params.get("stripe_oauth");
  if (!status && !stripeStatus) return;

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
    toast({ title: "Square connection cancelled", description: "You declined the Square authorization prompt.", variant: "destructive" });
  } else if (status === "error") {
    toast({ title: "Square connection failed", description: `OAuth error: ${params.get("reason") ?? "unknown"}`, variant: "destructive" });
  }

  if (stripeStatus === "connected") {
    toast({ title: "Stripe account connected", description: "The connected Stripe account is linked to this organization." });
    void refetchProvider();
  } else if (stripeStatus === "denied") {
    toast({ title: "Stripe connection cancelled", description: "You declined the Stripe authorization prompt.", variant: "destructive" });
  } else if (stripeStatus === "error") {
    toast({ title: "Stripe connection failed", description: "Stripe could not authorize this organization. You can try again.", variant: "destructive" });
  }

  window.history.replaceState({}, "", window.location.pathname);
}

function SquareOAuthPanel({
  connected,
  disconnecting,
  squareOAuth,
  mode,
  copiedCallback,
  onDisconnect,
  onCopyCallback,
}: {
  connected: boolean;
  disconnecting: boolean;
  squareOAuth: { configured: boolean; canManage: boolean; callbackUrl: string } | undefined;
  mode: "sandbox" | "live";
  copiedCallback: boolean;
  onDisconnect: () => void;
  onCopyCallback: (url: string) => void;
}) {
  return (
    <div className="rounded-lg border border-border bg-white p-4 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="text-xs font-semibold flex items-center gap-1.5">
            1-Click Connect with Square (OAuth)
            {connected && (
              <span className="rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-mono">Connected</span>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Sign in to your Square merchant account—no manual token copy-paste. Your primary Location ID is discovered automatically.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {connected && (
            <Button size="sm" variant="outline" className="text-destructive border-destructive/30 hover:bg-destructive/10" disabled={disconnecting} onClick={onDisconnect}>
              <Unplug className="w-3.5 h-3.5" />
              Disconnect
            </Button>
          )}
          <Button
            data-testid="button-connect-square-oauth"
            size="sm"
            disabled={!squareOAuth?.configured || !squareOAuth.canManage}
            onClick={() => { window.location.href = apiUrl(`/api/oauth/square/start?mode=${mode}`); }}
          >
            <ExternalLink className="w-3.5 h-3.5" />
            {connected ? "Reconnect Square" : "Connect with Square"}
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
            <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => onCopyCallback(squareOAuth.callbackUrl)}>
              {copiedCallback ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
              {copiedCallback ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function StripeOAuthPanel({
  connected,
  disconnecting,
  stripeOAuth,
  mode,
  copiedCallback,
  onDisconnect,
  onCopyCallback,
}: {
  connected: boolean;
  disconnecting: boolean;
  stripeOAuth: { configured: boolean; canManage: boolean; callbackUrl: string } | undefined;
  mode: "sandbox" | "live";
  copiedCallback: boolean;
  onDisconnect: () => void;
  onCopyCallback: (url: string) => void;
}) {
  return (
    <div className="rounded-lg border border-border bg-white p-4 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="text-xs font-semibold flex items-center gap-1.5">
            Connect with Stripe
            {connected && (
              <span className="rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-mono">Connected</span>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Authorize your Stripe account without sharing API keys. The connection is limited to this organization.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {connected && (
            <Button size="sm" variant="outline" className="text-destructive border-destructive/30 hover:bg-destructive/10" disabled={disconnecting} onClick={onDisconnect}>
              <Unplug className="w-3.5 h-3.5" />
              Disconnect
            </Button>
          )}
          <Button
            data-testid="button-connect-stripe-oauth"
            size="sm"
            disabled={!stripeOAuth?.configured || !stripeOAuth.canManage}
            onClick={() => { window.location.href = apiUrl(`/api/oauth/stripe/start?mode=${mode}`); }}
          >
            <ExternalLink className="w-3.5 h-3.5" />
            {connected ? "Reconnect Stripe" : "Connect with Stripe"}
          </Button>
        </div>
      </div>
      <div className="rounded-md border border-amber-200 bg-amber-50/70 p-2.5 text-[11px] text-amber-950 space-y-1.5">
        <div className="font-medium">Register this HTTPS callback in your Stripe Connect OAuth settings:</div>
        <div className="flex items-center gap-2">
          <code data-testid="text-stripe-oauth-callback" className="flex-1 truncate rounded bg-white border border-amber-200 px-2 py-1 font-mono text-[10.5px]">
            {stripeOAuth?.callbackUrl ?? "Loading callback URL…"}
          </code>
          <Button
            data-testid="button-copy-stripe-oauth-callback"
            size="sm"
            variant="outline"
            className="h-7 text-[11px]"
            disabled={!stripeOAuth?.callbackUrl}
            onClick={() => { if (stripeOAuth?.callbackUrl) onCopyCallback(stripeOAuth.callbackUrl); }}
          >
            {copiedCallback ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
            {copiedCallback ? "Copied" : "Copy"}
          </Button>
        </div>
        {!stripeOAuth?.configured && (
          <p>etch must configure the mode-specific Connect client ID and platform API key before this button can be used.</p>
        )}
        {stripeOAuth && !stripeOAuth.canManage && (
          <p>Only your organization's owner or admin can connect or disconnect Stripe.</p>
        )}
      </div>
    </div>
  );
}

function ManualCredentialFields({
  provider,
  accountField,
  accountId,
  setAccountId,
  activeMeta,
  savedConfig,
  creds,
  setCreds,
}: {
  provider: string;
  accountField: { label: string; placeholder: string } | undefined;
  accountId: string;
  setAccountId: (v: string) => void;
  activeMeta: PaymentProviderResponse["catalog"][number] | undefined;
  savedConfig: PaymentProviderResponse["config"] | undefined;
  creds: Record<string, string>;
  setCreds: React.Dispatch<React.SetStateAction<Record<string, string>>>;
}) {
  const isSavedProvider = savedConfig?.provider === provider;
  return (
    <>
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
            {isSavedProvider && savedConfig?.credentialHint && (
              <span className="font-mono text-[11px] text-emerald-700">Saved: {savedConfig.credentialHint}</span>
            )}
          </div>
          <Input
            data-testid={`input-provider-${field.key}`}
            type={field.secret ? "password" : "text"}
            value={creds[field.key] ?? ""}
            onChange={(e) => setCreds((cur) => ({ ...cur, [field.key]: e.target.value }))}
            placeholder={
              isSavedProvider && savedConfig?.hasCredentials
                ? "Leave blank to keep saved encrypted credential"
                : field.placeholder
            }
            className="font-mono text-xs bg-white rounded-sm"
          />
          {field.helpText && <p className="text-[11px] text-muted-foreground">{field.helpText}</p>}
        </div>
      ))}
    </>
  );
}

function PaymentProviderTestBanner({
  testResult,
}: {
  testResult: { ok: boolean; message: string; accountLabel?: string };
}) {
  return (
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
  );
}

function PaymentProviderConfigPanel({
  provider,
  mode,
  setMode,
  data,
  disconnecting,
  squareOAuth,
  stripeOAuth,
  copiedCallback,
  onDisconnectSquare,
  onDisconnectStripe,
  onCopyCallback,
  manualCredentialInputs,
}: {
  provider: string;
  mode: "sandbox" | "live";
  setMode: (m: "sandbox" | "live") => void;
  data: PaymentProviderResponse | undefined;
  disconnecting: boolean;
  squareOAuth: { configured: boolean; canManage: boolean; callbackUrl: string } | undefined;
  stripeOAuth: { configured: boolean; canManage: boolean; callbackUrl: string } | undefined;
  copiedCallback: boolean;
  onDisconnectSquare: () => void;
  onDisconnectStripe: () => void;
  onCopyCallback: (url: string) => void;
  manualCredentialInputs: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border bg-secondary/30 p-4 space-y-4">
      {provider === "square" && (
        <SquareOAuthPanel
          connected={data?.config.provider === "square" && Boolean(data.config.hasCredentials)}
          disconnecting={disconnecting}
          squareOAuth={squareOAuth}
          mode={mode}
          copiedCallback={copiedCallback}
          onDisconnect={onDisconnectSquare}
          onCopyCallback={onCopyCallback}
        />
      )}

      {provider === "stripe_connect" && (
        <StripeOAuthPanel
          connected={data?.config.provider === "stripe_connect" && Boolean(data.config.hasCredentials)}
          disconnecting={disconnecting}
          stripeOAuth={stripeOAuth}
          mode={mode}
          copiedCallback={copiedCallback}
          onDisconnect={onDisconnectStripe}
          onCopyCallback={onCopyCallback}
        />
      )}

      <div className="flex items-center justify-between gap-3">
        <Label className="text-xs font-medium">Environment</Label>
        <div className="inline-flex rounded border border-border bg-white p-0.5 text-xs font-mono">
          <button
            type="button"
            onClick={() => setMode("sandbox")}
            className={cn("px-2.5 py-1 rounded-sm", mode === "sandbox" ? "bg-foreground text-background" : "text-muted-foreground")}
          >
            Sandbox
          </button>
          <button
            type="button"
            onClick={() => setMode("live")}
            className={cn("px-2.5 py-1 rounded-sm", mode === "live" ? "bg-foreground text-background" : "text-muted-foreground")}
          >
            Live
          </button>
        </div>
      </div>

      {provider === "stripe_connect" ? (
        <details data-testid="details-stripe-manual-credentials" className="rounded-md border border-border bg-white p-3">
          <summary className="cursor-pointer text-xs font-semibold">Use manual Stripe API credentials instead</summary>
          <div className="mt-4 space-y-3">{manualCredentialInputs}</div>
        </details>
      ) : manualCredentialInputs}

      {data?.config.webhookPath && (
        <div className="text-[11px] text-muted-foreground font-mono pt-1">
          Webhook endpoint: <span className="text-foreground">{data.config.webhookPath}</span>
        </div>
      )}
    </div>
  );
}

async function savePaymentProviderRequest(body: Record<string, unknown>): Promise<PaymentProviderResponse> {
  const res = await fetch(apiUrl("/api/settings/payment-provider"), {
    method: "PUT",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as PaymentProviderResponse & { error?: string };
  if (!res.ok) throw new Error(json.error || `Failed to save provider (HTTP ${res.status})`);
  return json;
}

async function testPaymentProviderRequest(): Promise<{ ok: boolean; message: string; accountLabel?: string }> {
  const res = await fetch(apiUrl("/api/settings/payment-provider/test"), {
    method: "POST",
    credentials: "include",
  });
  const json = (await res.json()) as { ok: boolean; message: string; accountLabel?: string; error?: string };
  if (!res.ok) throw new Error(json.error || `Connection test failed (HTTP ${res.status})`);
  return json;
}

async function disconnectProviderEndpoint(path: string): Promise<{ deauthorized?: boolean }> {
  const res = await fetch(apiUrl(path), { method: "POST", credentials: "include" });
  const body = (await res.json().catch(() => ({}))) as { error?: string; deauthorized?: boolean };
  if (!res.ok) throw new Error(body.error || `Disconnect failed (HTTP ${res.status})`);
  return body;
}

function PaymentProviderActionButtons({
  testing,
  saving,
  onTest,
  onSave,
}: {
  testing: boolean;
  saving: boolean;
  onTest: () => void;
  onSave: () => void;
}) {
  return (
    <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
      <Button data-testid="button-test-provider" variant="outline" disabled={testing || saving} onClick={onTest}>
        {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plug className="w-4 h-4" />}
        {testing ? "Testing…" : "Test Connection"}
      </Button>
      <Button data-testid="button-save-provider" disabled={saving} onClick={onSave}>
        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
        {saving ? "Saving…" : "Save Payment Processor"}
      </Button>
    </div>
  );
}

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

  const [provider, setProvider] = useState("manual_cash");
  const [mode, setMode] = useState<"sandbox" | "live">("sandbox");
  const { data: squareOAuth } = useQuery<{
    configured: boolean;
    canManage: boolean;
    callbackUrl: string;
    scopes: string[];
  }>({
    queryKey: ["square-oauth-status", mode],
    queryFn: async () => {
      const res = await fetch(apiUrl(`/api/oauth/square/status?mode=${mode}`), { credentials: "include" });
      if (!res.ok) throw new Error("Failed to check Square OAuth status");
      return (await res.json()) as { configured: boolean; canManage: boolean; callbackUrl: string; scopes: string[] };
    },
  });
  const { data: stripeOAuth } = useQuery<{
    configured: boolean;
    canManage: boolean;
    callbackUrl: string;
    mode: "sandbox" | "live";
  }>({
    queryKey: ["stripe-oauth-status", mode],
    queryFn: async () => {
      const res = await fetch(apiUrl(`/api/oauth/stripe/status?mode=${mode}`), { credentials: "include" });
      if (!res.ok) throw new Error("Failed to check Stripe Connect status");
      return (await res.json()) as { configured: boolean; canManage: boolean; callbackUrl: string; mode: "sandbox" | "live" };
    },
  });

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
    handlePaymentOAuthCallbackParams(toast, refetchProvider);
  }, []);

  const disconnectSquare = async () => {
    setDisconnecting(true);
    try {
      await disconnectProviderEndpoint("/api/oauth/square/disconnect");
      void refetchProvider();
      toast({ title: "Square disconnected", description: "Reverted to Cash / Check / Wire mode." });
    } catch (e) {
      toast({ title: "Could not disconnect Square", description: errMsg(e), variant: "destructive" });
    } finally {
      setDisconnecting(false);
    }
  };

  const disconnectStripe = async () => {
    setDisconnecting(true);
    try {
      const result = await disconnectProviderEndpoint("/api/oauth/stripe/disconnect");
      await refetchProvider();
      toast({
        title: "Stripe disconnected",
        description: result.deauthorized
          ? "Stripe authorization was revoked and this organization reverted to manual payments."
          : "This organization reverted to manual payments. Stripe revocation could not be confirmed.",
      });
    } catch (error) {
      toast({ title: "Could not disconnect Stripe", description: errMsg(error), variant: "destructive" });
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
  const manualCredentialInputs = (
    <ManualCredentialFields
      provider={provider}
      accountField={accountField}
      accountId={accountId}
      setAccountId={setAccountId}
      activeMeta={activeMeta}
      savedConfig={data?.config}
      creds={creds}
      setCreds={setCreds}
    />
  );

  const saveProvider = async () => {
    setSaving(true);
    setTestResult(null);
    try {
      const json = await savePaymentProviderRequest({
        provider,
        mode,
        accountId: accountId.trim() || undefined,
        credentials: creds,
        enabled: true,
        updatedBy: code,
      });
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
      setTestResult(await testPaymentProviderRequest());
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
        <PaymentProviderConfigPanel
          provider={provider}
          mode={mode}
          setMode={setMode}
          data={data}
          disconnecting={disconnecting}
          squareOAuth={squareOAuth}
          stripeOAuth={stripeOAuth}
          copiedCallback={copiedCallback}
          onDisconnectSquare={() => void disconnectSquare()}
          onDisconnectStripe={() => void disconnectStripe()}
          onCopyCallback={(url) => {
            void navigator.clipboard.writeText(url);
            setCopiedCallback(true);
            setTimeout(() => setCopiedCallback(false), 2000);
          }}
          manualCredentialInputs={manualCredentialInputs}
        />
      )}

      {testResult && <PaymentProviderTestBanner testResult={testResult} />}

      <PaymentProviderActionButtons
        testing={testing}
        saving={saving}
        onTest={() => void testConnection()}
        onSave={() => void saveProvider()}
      />
    </div>
  );
}

type OrgBrandingPayload = {
  id: number;
  slug: string;
  name: string;
  logoUrl: string | null;
  websiteUrl: string | null;
  timeZone: string;
  googleTagId: string | null;
  equipmentWearCostPerSqft: number;
  employmentCostPerSqft: number;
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
  const [timeZone, setTimeZone] = useState("America/Chicago");
  const [logoUrl, setLogoUrl] = useState("");
  const [googleTagId, setGoogleTagId] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) {
      setName(data.name ?? "");
      setWebsiteUrl(data.websiteUrl ?? "");
      setTimeZone(data.timeZone ?? "America/Chicago");
      setLogoUrl(data.logoUrl ?? "");
      setGoogleTagId(data.googleTagId ?? "");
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
          timeZone: timeZone.trim(),
          logoUrl: logoUrl.trim() || null,
          googleTagId: googleTagId.trim() || null,
        }),
      });
      const json = (await res.json()) as OrgBrandingPayload & { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to save organization (HTTP ${res.status})`);
      qc.setQueryData(["org-branding"], json);
      setGoogleTagId(json.googleTagId ?? "");
      setTimeZone(json.timeZone);
      await qc.invalidateQueries();
      toast({
        title: "Organization profile saved",
        description: `${json.name} profile saved. Quote IDs use ${json.timeZone}.`,
      });
    } catch (e) {
      toast({ title: "Could not save organization", description: errMsg(e), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const showroomPath = data?.slug ? `/showroom/${data.slug}` : "/showroom/your-company";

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

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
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
            placeholder="Your Stone Company"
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
          <Label htmlFor="input-org-time-zone" className="text-xs font-medium flex items-center gap-1.5">
            <Globe className="h-3.5 w-3.5 text-muted-foreground" />
            Organization Time Zone
          </Label>
          <Input
            id="input-org-time-zone"
            data-testid="input-org-time-zone"
            value={timeZone}
            onChange={(e) => setTimeZone(e.target.value)}
            placeholder="America/Chicago"
            className="rounded-sm font-mono text-xs"
          />
          <p className="text-[11px] text-muted-foreground">
            Use an IANA name, such as America/Chicago. Quote IDs use this to choose their date.
          </p>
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

        <div className="space-y-1.5 md:col-span-2">
          <Label htmlFor="input-org-google-tag" className="text-xs font-medium flex items-center gap-1.5">
            <Globe className="h-3.5 w-3.5 text-muted-foreground" />
            Your Google Tag / Pixel ID
          </Label>
          <Input
            id="input-org-google-tag"
            data-testid="input-org-google-tag"
            value={googleTagId}
            onChange={(e) => setGoogleTagId(e.target.value)}
            placeholder="GTM-XXXXXXX, G-XXXXXXXXXX, or AW-XXXXXXXXXX"
            autoCapitalize="characters"
            className="rounded-sm font-mono text-xs uppercase"
          />
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Optional. Your ID runs only on your public showroom pages. Leave blank and save to remove it.
            Use your Google Tag Manager, Google Analytics, or Google Ads ID. etch&apos;s own pixel is
            never loaded on your showroom.
          </p>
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

function OperatingOverheadRatesSection() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data } = useQuery<OrgBrandingPayload>({
    queryKey: ["org-branding"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/settings/organization"), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load organization settings (HTTP ${res.status})`);
      return (await res.json()) as OrgBrandingPayload;
    },
  });

  const [equipmentWearRate, setEquipmentWearRate] = useState("0.33");
  const [employmentRate, setEmploymentRate] = useState("0.33");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) {
      setEquipmentWearRate(Number(data.equipmentWearCostPerSqft ?? 0.33).toFixed(2));
      setEmploymentRate(Number(data.employmentCostPerSqft ?? 0.33).toFixed(2));
    }
  }, [data]);

  const saveRates = async () => {
    setSaving(true);
    try {
      const equipNum = Number(equipmentWearRate);
      const empNum = Number(employmentRate);
      if (!Number.isFinite(equipNum) || equipNum < 0) {
        throw new Error("Equipment depreciation / wear & tear must be a non-negative dollar amount.");
      }
      if (!Number.isFinite(empNum) || empNum < 0) {
        throw new Error("Cost of labor / employment must be a non-negative dollar amount.");
      }
      const res = await fetch(apiUrl("/api/settings/organization"), {
        method: "PATCH",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          equipmentWearCostPerSqft: equipNum,
          employmentCostPerSqft: empNum,
        }),
      });
      const json = (await res.json()) as OrgBrandingPayload & { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to save overhead rates (HTTP ${res.status})`);
      qc.setQueryData(["org-branding"], json);
      setEquipmentWearRate(Number(json.equipmentWearCostPerSqft ?? 0.33).toFixed(2));
      setEmploymentRate(Number(json.employmentCostPerSqft ?? 0.33).toFixed(2));
      await qc.invalidateQueries({ queryKey: ["order-cost-basis"] });
      toast({
        title: "COGS overhead rates saved",
        description: `Equipment depreciation $${Number(json.equipmentWearCostPerSqft).toFixed(2)}/ft² + Labor $${Number(json.employmentCostPerSqft).toFixed(2)}/ft² applied to all orders.`,
      });
    } catch (e) {
      toast({ title: "Could not save overhead rates", description: errMsg(e), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const combined = (Number(equipmentWearRate) || 0) + (Number(employmentRate) || 0);

  return (
    <div
      className="rounded-lg border border-card-border bg-card p-6 space-y-5"
      data-testid="section-operating-overhead-rates"
    >
      <div>
        <h2 className="text-base font-semibold">
          Operating Overhead &amp; COGS Rates (Labor &amp; Equipment Operations Cost)
        </h2>
        <p className="text-xs text-muted-foreground mt-1">
          Applied automatically per ft² when tallying COGS, Landed Cost, and Gross Cost across every order, material order, bundle, and slab.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <Label htmlFor="input-equipment-wear-cost" className="text-xs font-medium">
            Equipment Operations Cost ($ / ft²)
          </Label>
          <Input
            id="input-equipment-wear-cost"
            data-testid="input-equipment-wear-cost"
            type="number"
            step="0.01"
            min="0"
            value={equipmentWearRate}
            onChange={(e) => setEquipmentWearRate(e.target.value)}
            className="rounded-sm font-mono text-xs"
          />
          <p className="text-[11px] text-muted-foreground">
            Default: $0.33 / ft² for forklift, crane, A-frame, and yard equipment operations.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="input-employment-cost" className="text-xs font-medium">
            Cost of Labor / Employment ($ / ft²)
          </Label>
          <Input
            id="input-employment-cost"
            data-testid="input-employment-cost"
            type="number"
            step="0.01"
            min="0"
            value={employmentRate}
            onChange={(e) => setEmploymentRate(e.target.value)}
            className="rounded-sm font-mono text-xs"
          />
          <p className="text-[11px] text-muted-foreground">
            Default: $0.33 / ft² for warehouse handling, receiving, and showroom labor.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="text-xs font-mono text-muted-foreground">
          Combined operating overhead:{" "}
          <span className="font-semibold text-foreground">${combined.toFixed(2)} / ft²</span>
        </div>
        <Button
          data-testid="button-save-overhead-rates"
          disabled={saving}
          onClick={() => void saveRates()}
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {saving ? "Saving…" : "Save Overhead Rates"}
        </Button>
      </div>
    </div>
  );
}

type BillingPlanPayload = {
  plans: Array<{
    id: string;
    name: string;
    description: string | null;
    prices: Array<{
      id: string;
      unitAmount: number | null;
      currency: string;
      interval: string | null;
    }>;
  }>;
};

type BillingSubscriptionPayload = {
  organizationSlug: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  subscription: {
    id: string;
    status: string;
    cancelAtPeriodEnd: boolean;
  } | null;
};

function TenantBillingSection() {
  const { toast } = useToast();
  const [busyPriceId, setBusyPriceId] = useState<string | null>(null);
  const [openingPortal, setOpeningPortal] = useState(false);

  const plansQuery = useQuery<BillingPlanPayload>({
    queryKey: ["billing-plans"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/billing/plans"), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load plans (HTTP ${res.status})`);
      return (await res.json()) as BillingPlanPayload;
    },
  });

  const subQuery = useQuery<BillingSubscriptionPayload>({
    queryKey: ["billing-subscription"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/billing/subscription"), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load subscription (HTTP ${res.status})`);
      return (await res.json()) as BillingSubscriptionPayload;
    },
  });

  const usageQuery = useQuery<{
    planTier: string;
    planLabel: string;
    trialEndsAt: string | null;
    trialExpired: boolean;
    trialDaysRemaining: number | null;
    limits: { maxSeats: number | null; maxActiveSlabs: number | null; maxMonthlyAiIngests: number | null };
    usage: { seats: number; activeSlabs: number; monthlyAiIngests: number; billingPeriodStart: string };
  }>({
    queryKey: ["billing-usage"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/billing/usage"), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load usage (HTTP ${res.status})`);
      return (await res.json()) as {
        planTier: string;
        planLabel: string;
        trialEndsAt: string | null;
        trialExpired: boolean;
        trialDaysRemaining: number | null;
        limits: { maxSeats: number | null; maxActiveSlabs: number | null; maxMonthlyAiIngests: number | null };
        usage: { seats: number; activeSlabs: number; monthlyAiIngests: number; billingPeriodStart: string };
      };
    },
  });

  const startCheckout = async (priceId: string) => {
    setBusyPriceId(priceId);
    try {
      const res = await fetch(apiUrl("/api/billing/checkout"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ priceId }),
      });
      const json = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !json.url) throw new Error(json.error || `Checkout failed (HTTP ${res.status})`);
      window.location.href = json.url;
    } catch (e) {
      toast({ title: "Could not start checkout", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusyPriceId(null);
    }
  };

  const openPortal = async () => {
    setOpeningPortal(true);
    try {
      const res = await fetch(apiUrl("/api/billing/portal"), {
        method: "POST",
        credentials: "include",
      });
      const json = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !json.url) throw new Error(json.error || `Portal failed (HTTP ${res.status})`);
      window.location.href = json.url;
    } catch (e) {
      toast({ title: "Could not open billing portal", description: errMsg(e), variant: "destructive" });
    } finally {
      setOpeningPortal(false);
    }
  };

  const sub = subQuery.data?.subscription;
  const plans = plansQuery.data?.plans ?? [];

  return (
    <div className="rounded-lg border border-card-border bg-card p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            Subscription &amp; Tenant Billing (Stripe)
          </h2>
          <p className="text-xs text-muted-foreground mt-1">
            Manage your organization&apos;s etch SaaS subscription, invoices, and payment methods via Stripe.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            data-testid="badge-subscription-status"
            className="text-xs font-mono px-2.5 py-1 rounded-sm border border-border bg-secondary/40 uppercase"
          >
            {sub ? `Plan: ${sub.status}` : "No active plan"}
          </span>
          {subQuery.data?.stripeCustomerId && (
            <Button
              size="sm"
              variant="outline"
              disabled={openingPortal}
              onClick={() => void openPortal()}
              data-testid="button-open-billing-portal"
            >
              {openingPortal ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ExternalLink className="w-3.5 h-3.5" />}
              Billing Portal
            </Button>
          )}
        </div>
      </div>

      {usageQuery.data && (
        <div className="rounded-md border border-border bg-secondary/20 p-4 space-y-3" data-testid="card-usage-quotas">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold">{usageQuery.data.planLabel}</div>
              <div className="text-xs text-muted-foreground">
                {usageQuery.data.trialExpired
                  ? "Trial expired — workspace is read-only until you select a paid plan below."
                  : usageQuery.data.trialDaysRemaining != null
                    ? `${usageQuery.data.trialDaysRemaining} day${usageQuery.data.trialDaysRemaining === 1 ? "" : "s"} remaining in your free trial`
                    : "Active plan quotas"}
              </div>
            </div>
            {usageQuery.data.trialExpired && (
              <span className="text-xs font-mono font-semibold px-2.5 py-1 rounded-sm bg-destructive/15 text-destructive border border-destructive/30">
                TRIAL EXPIRED · READ-ONLY
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              { label: "Active Seats", used: usageQuery.data.usage.seats, limit: usageQuery.data.limits.maxSeats },
              { label: "Active Slabs", used: usageQuery.data.usage.activeSlabs, limit: usageQuery.data.limits.maxActiveSlabs },
              { label: "Monthly AI Ingests", used: usageQuery.data.usage.monthlyAiIngests, limit: usageQuery.data.limits.maxMonthlyAiIngests },
            ].map((m) => {
              const pct = m.limit ? Math.min(100, Math.round((m.used / m.limit) * 100)) : 0;
              return (
                <div key={m.label} className="rounded-sm border border-border bg-card p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">{m.label}</span>
                    <span className="font-mono font-semibold">
                      {m.used.toLocaleString()} / {m.limit == null ? "∞" : m.limit.toLocaleString()}
                    </span>
                  </div>
                  {m.limit != null && (
                    <div className="h-1.5 w-full rounded-full bg-secondary overflow-hidden">
                      <div
                        className={`h-full rounded-full ${pct >= 90 ? "bg-destructive" : "bg-primary"}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {plans.length === 0 ? (
        <div className="text-xs text-muted-foreground rounded-sm border border-dashed border-border p-4">
          No Stripe subscription plans synced yet. Run the plan seed script or create active products in Stripe.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {plans.map((plan) => (
            <div
              key={plan.id}
              className="rounded-md border border-border bg-secondary/20 p-4 flex flex-col justify-between gap-3"
            >
              <div>
                <div className="font-semibold text-sm">{plan.name}</div>
                {plan.description && (
                  <p className="text-xs text-muted-foreground mt-1">{plan.description}</p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {plan.prices.map((price) => (
                  <Button
                    key={price.id}
                    size="sm"
                    variant={price.interval === "year" ? "default" : "outline"}
                    disabled={busyPriceId === price.id}
                    onClick={() => void startCheckout(price.id)}
                    data-testid={`button-subscribe-${price.id}`}
                  >
                    {busyPriceId === price.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {price.unitAmount != null ? usd(price.unitAmount / 100) : "Custom"}
                    {price.interval ? ` / ${price.interval}` : ""}
                  </Button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

type EmailProviderPayload = {
  organizationKey: string;
  provider: string;
  fromName: string;
  fromEmail: string;
  replyToEmail: string;
  hasCredentials: boolean;
  credentialHint: string | null;
  enabled: boolean;
};

function EmailProviderSection() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data } = useQuery<EmailProviderPayload>({
    queryKey: ["email-provider-settings"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/settings/email-provider"), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load email delivery settings (HTTP ${res.status})`);
      return (await res.json()) as EmailProviderPayload;
    },
  });

  const [provider, setProvider] = useState("workspace_gmail");
  const [fromName, setFromName] = useState("");
  const [fromEmail, setFromEmail] = useState("");
  const [replyToEmail, setReplyToEmail] = useState("");
  const [secretInput, setSecretInput] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) {
      setProvider(data.provider || "workspace_gmail");
      setFromName(data.fromName || "");
      setFromEmail(data.fromEmail || "");
      setReplyToEmail(data.replyToEmail || "");
    }
  }, [data]);

  const saveEmailConfig = async () => {
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        provider,
        fromName: fromName.trim(),
        fromEmail: fromEmail.trim(),
        replyToEmail: replyToEmail.trim(),
        enabled: true,
      };
      if (secretInput.trim()) {
        if (provider === "resend") payload.apiKey = secretInput.trim();
        if (provider === "postmark") payload.serverToken = secretInput.trim();
      }
      const res = await fetch(apiUrl("/api/settings/email-provider"), {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as EmailProviderPayload & { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to save email settings (HTTP ${res.status})`);
      qc.setQueryData(["email-provider-settings"], json);
      setSecretInput("");
      toast({
        title: "Email delivery settings saved",
        description: `Outbound quotes and invoices will send via ${json.provider}.`,
      });
    } catch (e) {
      toast({ title: "Could not save email settings", description: errMsg(e), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-lg border border-card-border bg-card p-6 space-y-5">
      <div>
        <h2 className="text-base font-semibold flex items-center gap-2">
          <Mail className="h-4 w-4 text-primary" />
          Per-Tenant Outbound Email Delivery
        </h2>
        <p className="text-xs text-muted-foreground mt-1">
          Send quotes and invoices from your own verified domain via Resend or Postmark, or fall back to Workspace Gmail.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          { id: "workspace_gmail", label: "Workspace Gmail" },
          { id: "resend", label: "Resend (API Key)" },
          { id: "postmark", label: "Postmark (Server Token)" },
        ].map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setProvider(opt.id)}
            data-testid={`button-email-provider-${opt.id}`}
            className={cn(
              "px-3 py-1.5 text-xs font-medium rounded-sm border transition-colors",
              provider === opt.id
                ? "border-primary bg-primary/10 text-primary"
                : "border-border bg-secondary/20 hover:bg-secondary/40",
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {provider !== "workspace_gmail" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="input-email-from-name" className="text-xs font-medium">From Name</Label>
            <Input
              id="input-email-from-name"
              value={fromName}
              onChange={(e) => setFromName(e.target.value)}
              placeholder="Your Company Sales"
              className="rounded-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="input-email-from-addr" className="text-xs font-medium">From Email (Verified Domain)</Label>
            <Input
              id="input-email-from-addr"
              value={fromEmail}
              onChange={(e) => setFromEmail(e.target.value)}
              placeholder="quotes@yourcompany.com"
              className="rounded-sm font-mono text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="input-email-reply-to" className="text-xs font-medium">Reply-To Email (optional)</Label>
            <Input
              id="input-email-reply-to"
              value={replyToEmail}
              onChange={(e) => setReplyToEmail(e.target.value)}
              placeholder="sales@yourcompany.com"
              className="rounded-sm font-mono text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="input-email-secret" className="text-xs font-medium">
              {provider === "resend" ? "Resend API Key" : "Postmark Server Token"}
              {data?.credentialHint ? ` (saved: ${data.credentialHint})` : ""}
            </Label>
            <Input
              id="input-email-secret"
              type="password"
              value={secretInput}
              onChange={(e) => setSecretInput(e.target.value)}
              placeholder={provider === "resend" ? "re_..." : "Postmark server token"}
              className="rounded-sm font-mono text-xs"
            />
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-3 pt-1">
        <div className="text-[11px] text-muted-foreground font-mono">
          {data?.organizationKey
            ? `Webhook endpoints: /api/webhooks/payments/square/${data.organizationKey} · /api/webhooks/payments/stripe/${data.organizationKey}`
            : ""}
        </div>
        <Button
          data-testid="button-save-email-provider"
          disabled={saving}
          onClick={() => void saveEmailConfig()}
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {saving ? "Saving…" : "Save Email Delivery"}
        </Button>
      </div>
    </div>
  );
}

type FacilityRow = {
  id: number;
  whId: number;
  siteKey: string;
  sortOrder?: number;
  code: string;
  name: string;
  zoneCount: number;
  baysPerZone: number;
  isShowroom: boolean;
};

function FacilitiesSection() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data } = useQuery<{ facilities: FacilityRow[] }>({
    queryKey: ["org-facilities"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/settings/facilities"), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load facilities (HTTP ${res.status})`);
      return (await res.json()) as { facilities: FacilityRow[] };
    },
  });

  const [rows, setRows] = useState<FacilityRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [addingWhId, setAddingWhId] = useState<1 | 2 | null>(null);
  const [removingId, setRemovingId] = useState<number | null>(null);

  useEffect(() => {
    if (data?.facilities) setRows(data.facilities);
  }, [data]);

  const updateRow = (id: number, patch: Partial<FacilityRow>) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const addFacility = async (whId: 1 | 2) => {
    setAddingWhId(whId);
    try {
      const res = await fetch(apiUrl("/api/settings/facilities"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ whId }),
      });
      const json = (await res.json()) as { facilities?: FacilityRow[]; error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to add facility (HTTP ${res.status})`);
      if (json.facilities) {
        qc.setQueryData(["org-facilities"], json);
        setRows(json.facilities);
      }
      toast({
        title: whId === 1 ? "Warehouse added" : "Retail storefront added",
        description:
          whId === 1
            ? "Warehouses are now indexed 1A, 1B, 1C… (bundles with nested slabs)."
            : "Retail storefronts are now indexed 2A, 2B, 2C… (individual slabs).",
      });
    } catch (e) {
      toast({ title: "Could not add facility", description: errMsg(e), variant: "destructive" });
    } finally {
      setAddingWhId(null);
    }
  };

  const removeFacility = async (fac: FacilityRow) => {
    setRemovingId(fac.id);
    try {
      const res = await fetch(apiUrl(`/api/settings/facilities/${fac.id}`), {
        method: "DELETE",
        credentials: "include",
      });
      const json = (await res.json()) as { facilities?: FacilityRow[]; error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to remove facility (HTTP ${res.status})`);
      if (json.facilities) {
        qc.setQueryData(["org-facilities"], json);
        setRows(json.facilities);
      }
      toast({
        title: "Facility removed",
        description: `Removed ${fac.name} (${fac.code}) and updated site numbering.`,
      });
    } catch (e) {
      toast({ title: "Could not remove facility", description: errMsg(e), variant: "destructive" });
    } finally {
      setRemovingId(null);
    }
  };

  const saveFacilities = async () => {
    setSaving(true);
    try {
      const res = await fetch(apiUrl("/api/settings/facilities"), {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ facilities: rows }),
      });
      const json = (await res.json()) as { facilities?: FacilityRow[]; error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to save facilities (HTTP ${res.status})`);
      if (json.facilities) qc.setQueryData(["org-facilities"], json);
      toast({
        title: "Facilities saved",
        description: "Warehouse and retail storefront names, codes, and zone counts updated.",
      });
    } catch (e) {
      toast({ title: "Could not save facilities", description: errMsg(e), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const warehouseCount = rows.filter((r) => r.whId === 1).length;
  const storefrontCount = rows.filter((r) => r.whId === 2).length;

  return (
    <div className="rounded-lg border border-card-border bg-card p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Warehouse className="h-4 w-4 text-primary" />
            Facilities &amp; Warehouse Zones
          </h2>
          <p className="text-xs text-muted-foreground mt-1">
            Configure nonpublic warehouses (Site 1 / 1A, 1B… for bundles with nested slabs) and public retail storefronts (Site 2 / 2A, 2B… for individual slabs).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="button-add-warehouse"
            disabled={addingWhId !== null}
            onClick={() => void addFacility(1)}
          >
            {addingWhId === 1 ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            Add Warehouse
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="button-add-storefront"
            disabled={addingWhId !== null}
            onClick={() => void addFacility(2)}
          >
            {addingWhId === 2 ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            Add Retail Storefront
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {rows.map((fac) => {
          const siteKey = fac.siteKey || String(fac.whId);
          const canRemove = fac.whId === 1 ? warehouseCount > 1 : storefrontCount > 1;
          return (
            <div key={fac.id} className="rounded-md border border-border bg-secondary/20 p-4 space-y-3" data-testid={`facility-card-${siteKey}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Site {siteKey} · {fac.whId === 1 ? "Warehouse (Bundles)" : "Retail Storefront (Slabs)"}
                </div>
                {canRemove && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-xs text-muted-foreground hover:text-destructive"
                    data-testid={`button-remove-facility-${siteKey}`}
                    disabled={removingId === fac.id}
                    onClick={() => void removeFacility(fac)}
                  >
                    {removingId === fac.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                    Remove
                  </Button>
                )}
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Facility Name</Label>
                <Input
                  value={fac.name}
                  onChange={(e) => updateRow(fac.id, { name: e.target.value })}
                  className="rounded-sm"
                  data-testid={`input-facility-name-${siteKey}`}
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <Label className="text-[11px] text-muted-foreground">Code</Label>
                  <Input
                    value={fac.code}
                    maxLength={6}
                    onChange={(e) => updateRow(fac.id, { code: e.target.value.toUpperCase() })}
                    className="font-mono uppercase rounded-sm"
                    data-testid={`input-facility-code-${siteKey}`}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] text-muted-foreground">Zones</Label>
                  <Input
                    type="number"
                    min={1}
                    max={20}
                    value={fac.zoneCount}
                    onChange={(e) => updateRow(fac.id, { zoneCount: Number(e.target.value) || 1 })}
                    className="font-mono rounded-sm"
                    data-testid={`input-facility-zones-${siteKey}`}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] text-muted-foreground">Bays/Zone</Label>
                  <Input
                    type="number"
                    min={1}
                    max={10}
                    value={fac.baysPerZone}
                    onChange={(e) => updateRow(fac.id, { baysPerZone: Number(e.target.value) || 1 })}
                    className="font-mono rounded-sm"
                  />
                </div>
              </div>
              <div className="rounded bg-background/80 border border-border/70 px-2.5 py-1.5 text-[11px] font-mono text-muted-foreground">
                {fac.whId === 1 ? (
                  <>
                    Zone 0 Pipeline Dens: <span className="text-foreground font-semibold">{siteKey}.0.0–{siteKey}.0.6</span> (Hold-Out{" "}
                    <span className="text-foreground font-semibold">{siteKey}.0.4.&lt;bundle_id&gt;</span> · Out{" "}
                    <span className="text-foreground font-semibold">{siteKey}.0.5.&lt;bundle_id&gt;</span> · En Route{" "}
                    <span className="text-foreground font-semibold">{siteKey}.0.6.&lt;bundle_id&gt;</span>)
                  </>
                ) : (
                  <>
                    Zone 0 Pipeline Dens: <span className="text-foreground font-semibold">{siteKey}.0.0–{siteKey}.0.6</span> (Quotes{" "}
                    <span className="text-foreground font-semibold">{siteKey}.0.4.&lt;quote_id&gt;</span> · Invoices{" "}
                    <span className="text-foreground font-semibold">{siteKey}.0.5.&lt;invoice_id&gt;</span> · In Payment{" "}
                    <span className="text-foreground font-semibold">{siteKey}.0.6</span>)
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex justify-end">
        <Button
          data-testid="button-save-facilities"
          disabled={saving || rows.length === 0}
          onClick={() => void saveFacilities()}
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {saving ? "Saving…" : "Save Facilities"}
        </Button>
      </div>
    </div>
  );
}

type InvitationItem = {
  id: number;
  email: string;
  role: string;
  team: string;
  status: string;
  expiresAt: string;
};

function TeamInvitationsSection() {
  const { membership } = useOperator();
  const { toast } = useToast();
  const qc = useQueryClient();

  const canInvite = membership?.role === "owner" || membership?.role === "admin";
  const { data } = useQuery<{ invitations: InvitationItem[] }>({
    queryKey: ["org-invitations"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/invitations"), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load invitations (HTTP ${res.status})`);
      return (await res.json()) as { invitations: InvitationItem[] };
    },
  });

  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [team, setTeam] = useState("SALES");
  const [sending, setSending] = useState(false);
  const [lastInviteUrl, setLastInviteUrl] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const sendInvite = async () => {
    if (!email.trim()) return;
    setSending(true);
    try {
      const res = await fetch(apiUrl("/api/invitations"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), role, team }),
      });
      const json = (await res.json()) as {
        acceptUrl?: string;
        emailSent?: boolean;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || `Failed to send invitation (HTTP ${res.status})`);
      setEmail("");
      setLastInviteUrl(json.acceptUrl ?? null);
      await qc.invalidateQueries({ queryKey: ["org-invitations"] });
      toast({
        title: json.emailSent ? "Invitation emailed" : "Invitation link created",
        description: json.emailSent
          ? `Sent invite link to ${email.trim()}.`
          : "Copy and share the invite link below with your teammate.",
      });
    } catch (e) {
      toast({ title: "Could not send invitation", description: errMsg(e), variant: "destructive" });
    } finally {
      setSending(false);
    }
  };

  const revokeInvite = async (id: number) => {
    try {
      const res = await fetch(apiUrl(`/api/invitations/${id}`), {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error(`Failed to revoke (HTTP ${res.status})`);
      await qc.invalidateQueries({ queryKey: ["org-invitations"] });
      toast({ title: "Invitation revoked" });
    } catch (e) {
      toast({ title: "Could not revoke invitation", description: errMsg(e), variant: "destructive" });
    }
  };

  const invites = data?.invitations ?? [];

  return (
    <div className="rounded-lg border border-card-border bg-card p-6 space-y-5">
      <div>
        <h2 className="text-base font-semibold flex items-center gap-2">
          <UserPlus className="h-4 w-4 text-primary" />
          Staff Email Invitations
        </h2>
        <p className="text-xs text-muted-foreground mt-1">
          Invite staff members by email to join your organization with a 7-day signed invite link.
        </p>
      </div>

      {canInvite && (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-5 space-y-1">
            <Label className="text-xs">Staff Email</Label>
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="alex@yourcompany.com"
              className="rounded-sm"
              data-testid="input-invite-email"
            />
          </div>
          <div className="md:col-span-2 space-y-1">
            <Label className="text-xs">Role</Label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="w-full h-9 rounded-sm border border-input bg-background px-2 text-xs"
            >
              <option value="member">Member</option>
              <option value="manager">Manager</option>
              <option value="admin">Admin</option>
            </select>
          </div>
          <div className="md:col-span-2 space-y-1">
            <Label className="text-xs">Team</Label>
            <select
              value={team}
              onChange={(e) => setTeam(e.target.value)}
              className="w-full h-9 rounded-sm border border-input bg-background px-2 text-xs"
            >
              <option value="SALES">Sales</option>
              <option value="WAREHOUSE">Warehouse</option>
              <option value="FINANCE">Finance</option>
              <option value="EXEC">Exec</option>
            </select>
          </div>
          <div className="md:col-span-3">
            <Button
              className="w-full"
              disabled={sending || !email.trim()}
              onClick={() => void sendInvite()}
              data-testid="button-send-invitation"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
              {sending ? "Sending…" : "Send Invite"}
            </Button>
          </div>
        </div>
      )}

      {lastInviteUrl && (
        <div className="rounded-sm border border-primary/30 bg-primary/5 p-3 flex items-center justify-between gap-2">
          <div className="text-xs font-mono truncate">{lastInviteUrl}</div>
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              await navigator.clipboard.writeText(lastInviteUrl);
              setCopiedInvite(true);
              setTimeout(() => setCopiedInvite(false), 2000);
            }}
          >
            {copiedInvite ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedInvite ? "Copied" : "Copy Link"}
          </Button>
        </div>
      )}

      {invites.length > 0 && (
        <div className="divide-y divide-border rounded-sm border border-border">
          {invites.slice(0, 8).map((inv) => (
            <div key={inv.id} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
              <div className="min-w-0">
                <span className="font-mono font-medium">{inv.email}</span>
                <span className="text-muted-foreground ml-2">
                  {inv.team} · {inv.role}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono uppercase text-[10px] px-2 py-0.5 rounded-sm bg-secondary">
                  {inv.status}
                </span>
                {canInvite && inv.status === "pending" && (
                  <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => void revokeInvite(inv.id)}>
                    <Trash2 className="w-3.5 h-3.5 text-muted-foreground" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
