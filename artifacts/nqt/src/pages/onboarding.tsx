import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@workspace/replit-auth-web";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  CreditCard,
  ExternalLink,
  FileSpreadsheet,
  Globe,
  LayoutDashboard,
  LoaderCircle,
  LockKeyhole,
  LogIn,
  LogOut,
  MapPin,
  PackageOpen,
  Plus,
  ShieldCheck,
  SkipForward,
  Sparkles,
  Store,
  Trash2,
  Upload,
  Users,
  Warehouse,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/fmt";
import { useOperator } from "@/lib/operator";
import { cn } from "@/lib/utils";
import "./onboarding.css";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;
const MAX_IMPORT_BYTES = 100 * 1024 * 1024;
const DRAFT_KEY = "etch_onboarding_draft_v1";

type FacilityDraft = { name: string; code: string; zoneCount: string };
type OnboardingDraft = {
  companyName?: string;
  employeeCount?: string;
  companyAddress?: string;
  websiteUrl?: string;
  warehouses?: FacilityDraft[];
  storefronts?: FacilityDraft[];
};

function readOnboardingDraft(): OnboardingDraft | null {
  try {
    const saved = sessionStorage.getItem(DRAFT_KEY);
    if (!saved) return null;
    const parsed = JSON.parse(saved) as Record<string, unknown>;
    const draft: OnboardingDraft = {};
    if (typeof parsed.companyName === "string") draft.companyName = parsed.companyName;
    if (typeof parsed.employeeCount === "string") draft.employeeCount = parsed.employeeCount;
    if (typeof parsed.companyAddress === "string") draft.companyAddress = parsed.companyAddress;
    if (typeof parsed.websiteUrl === "string") draft.websiteUrl = parsed.websiteUrl;
    if (Array.isArray(parsed.warehouses)) draft.warehouses = parsed.warehouses as FacilityDraft[];
    if (Array.isArray(parsed.storefronts)) draft.storefronts = parsed.storefronts as FacilityDraft[];
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    return draft;
  } catch {
    return null;
  }
}

function stripeSetupMessage(
  statusError: boolean,
  status: { configured: boolean; canManage: boolean } | undefined,
  mode: "sandbox" | "live",
): string {
  if (statusError) return "Could not load Stripe setup. Reload to try again.";
  if (!status) return "Checking Stripe setup…";
  if (!status.canManage) return "A workspace admin can connect Stripe.";
  if (!status.configured) {
    return `Stripe ${mode === "live" ? "live" : "test"} Connect is not configured by etch yet. You can skip this step and return later.`;
  }
  return "Stripe opens securely outside the preview. Return to this wizard after authorizing.";
}

type AuditedItem = {
  stoneClassName: string;
  speciesName: string;
  finishName: string;
  slabCount: number;
  lengthIn: number;
  widthIn: number;
  salesQuotePrice: number | null;
  supplierName: string;
  notes: string;
};
type Step = 0 | 1 | 2 | 3 | 4 | 5;
type ProviderState = { google: boolean; microsoft: boolean };
type OnboardingSettings = {
  salesTaxRatePercent: number;
  paymentProcessingFeePercent: number;
  refundWindowHours: number | null;
  refundWindowConfigured: boolean;
};

const steps = [
  "Company",
  "Inventory",
  "Payments",
  "Showroom",
  "Launch",
];

function Field({
  label,
  htmlFor,
  children,
  hint,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={htmlFor} className="text-[13px] font-semibold text-[#243b37]">
        {label}
      </Label>
      {children}
      {hint && <p className="text-xs leading-relaxed text-[#71817b]">{hint}</p>}
    </div>
  );
}

function validateOnboardingPolicy(input: {
  salesTaxRatePercent: string;
  paymentProcessingFeePercent: string;
  refundWindowHours: string;
  noRefundWindow: boolean;
}): { salesTaxRatePercent: number; paymentProcessingFeePercent: number; refundWindowHours: number | null } {
  const taxRate = Number(input.salesTaxRatePercent);
  const feeRate = Number(input.paymentProcessingFeePercent);
  const parsedRefundHours = Number(input.refundWindowHours);
  if (!input.salesTaxRatePercent.trim() || !Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
    throw new Error("Local sales tax must be a percentage between 0 and 100.");
  }
  if (!input.paymentProcessingFeePercent.trim() || !Number.isFinite(feeRate) || feeRate < 0 || feeRate > 100) {
    throw new Error("Payment processing fee must be a percentage between 0 and 100.");
  }
  if (!input.noRefundWindow) {
    const validHours = input.refundWindowHours.trim() && Number.isInteger(parsedRefundHours) && parsedRefundHours >= 0 && parsedRefundHours <= 8760;
    if (!validHours) {
      throw new Error("Enter a whole number from 0 to 8,760 hours, or choose no refund window.");
    }
  }
  return {
    salesTaxRatePercent: taxRate,
    paymentProcessingFeePercent: feeRate,
    refundWindowHours: input.noRefundWindow ? null : parsedRefundHours,
  };
}

function buildManualPaymentCredentials(input: {
  paymentProvider: "stripe_connect" | "square" | "manual_cash";
  stripeSecretKey: string;
  stripeWebhookSecret: string;
  squareAccessToken: string;
  squareLocationId: string;
}): Record<string, string> {
  const credentials: Record<string, string> = {};
  if (input.paymentProvider === "stripe_connect") {
    if (!input.stripeSecretKey.trim()) throw new Error("Add your Stripe Secret Key, or skip this for now.");
    credentials.secretKey = input.stripeSecretKey.trim();
    if (input.stripeWebhookSecret.trim()) credentials.webhookSecret = input.stripeWebhookSecret.trim();
  } else if (input.paymentProvider === "square") {
    if (!input.squareAccessToken.trim() || !input.squareLocationId.trim()) {
      throw new Error("Add your Square Access Token and Location ID, or skip this for now.");
    }
    credentials.accessToken = input.squareAccessToken.trim();
    credentials.locationId = input.squareLocationId.trim();
  }
  return credentials;
}

async function postOnboardingJson<T>(path: string, method: "POST" | "PUT" | "PATCH", body: unknown, fallbackError: string): Promise<T> {
  const response = await fetch(apiUrl(path), {
    method,
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(result.error || `${fallbackError} (HTTP ${response.status})`);
  return result;
}

function readInitialOnboardingSearchParams() {
  if (typeof window === "undefined") {
    return {
      initialProvider: "stripe_connect" as const,
      initialMode: "sandbox" as const,
      squareResult: null as string | null,
      stripeResult: null as string | null,
      resumeStep: null as Step | null,
    };
  }
  const params = new URLSearchParams(window.location.search);
  const resumeStepParam = Number(params.get("step"));
  const resumeStep: Step | null =
    resumeStepParam === 2 || resumeStepParam === 3 || resumeStepParam === 4 || resumeStepParam === 5
      ? resumeStepParam
      : null;
  return {
    initialProvider: (params.has("square_oauth") ? "square" : "stripe_connect") as "stripe_connect" | "square" | "manual_cash",
    initialMode: (params.get("stripe_mode") === "live" ? "live" : "sandbox") as "sandbox" | "live",
    squareResult: params.get("square_oauth"),
    stripeResult: params.get("stripe_oauth"),
    resumeStep,
  };
}

function buildOnboardingShareUrls(input: {
  createdOrg: { name: string; slug: string } | null;
  slug: string;
  companyName: string;
  paymentProvider: string;
}) {
  const effectiveSlug = input.createdOrg?.slug || input.slug || "your-company";
  const publicUrl = `${window.location.origin}/showroom/${encodeURIComponent(effectiveSlug)}`;
  const embedUrl = `${publicUrl}?embed=1`;
  const title = input.createdOrg?.name || input.companyName || "Stone showroom";
  const embedCode = `<iframe src="${embedUrl}" title="${title}" loading="lazy" style="width:100%;min-height:720px;border:0"></iframe>`;
  const paymentWebhookUrl = `${window.location.origin}${apiUrl(`/api/webhooks/payments/${input.paymentProvider}/${effectiveSlug}`)}`;
  return { publicUrl, embedUrl, embedCode, paymentWebhookUrl };
}

export default function OnboardingPage() {
  const auth = useAuth();
  const { organization: existingOrganization, hasTenantAccess } = useOperator();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [step, setStep] = useState<Step>(0);
  const [providers, setProviders] = useState<ProviderState>({ google: false, microsoft: false });
  const [providersLoaded, setProvidersLoaded] = useState(false);

  const [companyName, setCompanyName] = useState("");
  const [employeeCount, setEmployeeCount] = useState("");
  const [companyAddress, setCompanyAddress] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [slug, setSlug] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [googleTagId, setGoogleTagId] = useState("");
  const [warehouses, setWarehouses] = useState<FacilityDraft[]>([
    { name: "Port & Staging Warehouse", code: "WH1", zoneCount: "10" },
  ]);
  const [storefronts, setStorefronts] = useState<FacilityDraft[]>([
    { name: "Main Retail Storefront", code: "SHW", zoneCount: "10" },
  ]);
  const [creatingOrg, setCreatingOrg] = useState(false);
  const [createdOrg, setCreatedOrg] = useState<{ name: string; slug: string } | null>(null);
  const [launching, setLaunching] = useState(false);

  const [inventoryUrl, setInventoryUrl] = useState("");
  const [inventoryContent, setInventoryContent] = useState("");
  const [inventorySourceName, setInventorySourceName] = useState("");
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [auditSummary, setAuditSummary] = useState<string | null>(null);
  const [auditedItems, setAuditedItems] = useState<AuditedItem[]>([]);
  const [seeding, setSeeding] = useState(false);
  const [seedResult, setSeedResult] = useState<{ seededSlabs: number; seededBundles: number; denCode: string } | null>(null);

  const initialSearch = useMemo(() => readInitialOnboardingSearchParams(), []);
  const [paymentProvider, setPaymentProvider] = useState<"stripe_connect" | "square" | "manual_cash">(
    initialSearch.initialProvider,
  );
  const [paymentMode, setPaymentMode] = useState<"sandbox" | "live">(initialSearch.initialMode);
  const [stripeSecretKey, setStripeSecretKey] = useState("");
  const [stripeWebhookSecret, setStripeWebhookSecret] = useState("");
  const [squareAccessToken, setSquareAccessToken] = useState("");
  const [squareLocationId, setSquareLocationId] = useState("");
  const [savingPayment, setSavingPayment] = useState(false);
  const [paymentConnected, setPaymentConnected] = useState<string | null>(null);
  const [manualStripeEntry, setManualStripeEntry] = useState(false);
  const [salesTaxRatePercent, setSalesTaxRatePercent] = useState("8.25");
  const [paymentProcessingFeePercent, setPaymentProcessingFeePercent] = useState("3");
  const [refundWindowHours, setRefundWindowHours] = useState("");
  const [noRefundWindow, setNoRefundWindow] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const { data: onboardingSettings, isLoading: loadingOnboardingSettings, isError: onboardingSettingsError, refetch: refetchOnboardingSettings } = useQuery<OnboardingSettings>({
    queryKey: ["app-settings"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/settings"), { credentials: "include" });
      if (!res.ok) throw new Error(`Could not load payment policy (HTTP ${res.status})`);
      return (await res.json()) as OnboardingSettings;
    },
    enabled: hasTenantAccess && step === 3,
  });
  const { data: squareOAuth, isError: squareStatusError } = useQuery<{
    configured: boolean; canManage: boolean; callbackUrl: string;
  }>({
    queryKey: ["square-oauth-status", existingOrganization?.id, paymentMode],
    queryFn: async () => {
      const res = await fetch(apiUrl(`/api/oauth/square/status?mode=${paymentMode}`), { credentials: "include" });
      if (!res.ok) throw new Error("Could not check Square connection setup.");
      return res.json();
    },
    enabled: hasTenantAccess && step === 3,
  });
  const { data: stripeOAuth, isError: stripeStatusError } = useQuery<{
    configured: boolean; canManage: boolean; callbackUrl: string;
  }>({
    queryKey: ["stripe-oauth-status", existingOrganization?.id, paymentMode],
    queryFn: async () => {
      const res = await fetch(apiUrl(`/api/oauth/stripe/status?mode=${paymentMode}`), { credentials: "include" });
      if (!res.ok) throw new Error("Could not check Stripe connection setup.");
      return res.json();
    },
    enabled: hasTenantAccess && step === 3,
  });
  const { squareResult, stripeResult, resumeStep } = initialSearch;
  const squareConnected = squareResult === "connected";
  const stripeConnected = stripeResult === "connected";
  const resumed = useRef<string | null>(null);
  const [savingWebsite, setSavingWebsite] = useState(false);
  const [copied, setCopied] = useState<"url" | "embed" | null>(null);

  const restoreOnboardingDraft = (draft: OnboardingDraft | null) => {
    if (!draft) return;
    if (draft.companyName) setCompanyName(draft.companyName);
    if (draft.employeeCount) setEmployeeCount(draft.employeeCount);
    if (draft.companyAddress) setCompanyAddress(draft.companyAddress);
    if (draft.websiteUrl) setWebsiteUrl(draft.websiteUrl);
    if (draft.warehouses?.length) setWarehouses(draft.warehouses);
    if (draft.storefronts?.length) setStorefronts(draft.storefronts);
  };

  useEffect(() => {
    if (!onboardingSettings) return;
    setSalesTaxRatePercent(String(onboardingSettings.salesTaxRatePercent));
    setPaymentProcessingFeePercent(String(onboardingSettings.paymentProcessingFeePercent));
    setNoRefundWindow(onboardingSettings.refundWindowConfigured && onboardingSettings.refundWindowHours === null);
    setRefundWindowHours(onboardingSettings.refundWindowHours == null ? "" : String(onboardingSettings.refundWindowHours));
  }, [onboardingSettings]);

  useEffect(() => {
    restoreOnboardingDraft(readOnboardingDraft());
    fetch(apiUrl("/api/auth/providers"), { credentials: "include" })
      .then((response) => (response.ok ? response.json() : null))
      .then((result: { google?: boolean; microsoft?: boolean } | null) => {
        if (result) setProviders({ google: Boolean(result.google), microsoft: Boolean(result.microsoft) });
      })
      .catch(() => {})
      .finally(() => setProvidersLoaded(true));
  }, []);

  useEffect(() => {
    if (!auth.isLoading && auth.isAuthenticated) {
      if (hasTenantAccess && existingOrganization && resumeStep != null) {
        const resumeKey = `${existingOrganization.id}:${resumeStep}`;
        if (resumed.current === resumeKey) return;
        resumed.current = resumeKey;
        setCreatedOrg({ name: existingOrganization.name, slug: existingOrganization.slug });
        setCompanyName(existingOrganization.name);
        setSlug(existingOrganization.slug);
        if (existingOrganization.websiteUrl) setWebsiteUrl(existingOrganization.websiteUrl);
        setStep(resumeStep);
      } else if (step === 0) {
        setStep(1);
      }
    }
  }, [auth.isLoading, auth.isAuthenticated, hasTenantAccess, existingOrganization, resumeStep, step]);

  const persistDraft = () => {
    try {
      sessionStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({ companyName, employeeCount, companyAddress, websiteUrl, warehouses, storefronts }),
      );
    } catch {
      // Draft persistence is a convenience only.
    }
  };

  const signInWithProvider = (provider: "google" | "microsoft") => {
    persistDraft();
    const url = apiUrl(`/api/auth/${provider}?returnTo=${encodeURIComponent("/onboarding")}`);
    try {
      if (window.self !== window.top) {
        window.open(url, "_blank", "noopener,noreferrer");
        return;
      }
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    window.location.href = url;
  };

  const fallbackSignIn = () => {
    persistDraft();
    window.location.href = apiUrl("/login?returnTo=%2Fonboarding");
  };

  const createOrganization = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreatingOrg(true);
    try {
      const facilities = [
        ...warehouses.map((facility) => ({
          name: facility.name.trim(),
          code: facility.code.trim().toUpperCase(),
          zoneCount: Number(facility.zoneCount) || 10,
          type: "warehouse",
        })),
        ...storefronts.map((facility) => ({
          name: facility.name.trim(),
          code: facility.code.trim().toUpperCase(),
          zoneCount: Number(facility.zoneCount) || 10,
          type: "storefront",
        })),
      ];
      const response = await fetch(apiUrl("/api/onboarding/organization"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          companyName: companyName.trim(),
          employeeCount: Number(employeeCount),
          companyAddress: companyAddress.trim(),
          phoneNumber: phoneNumber.trim(),
          websiteUrl: websiteUrl.trim() || undefined,
          facilities,
        }),
      });
      const result = (await response.json()) as {
        error?: string;
        organization?: { name?: string; slug?: string };
      };
      if (!response.ok) throw new Error(result.error || `Could not start your trial (HTTP ${response.status})`);
      const org = {
        name: result.organization?.name || companyName.trim(),
        slug: result.organization?.slug || slug || companyName.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""),
      };
      setCreatedOrg(org);
      setSlug(org.slug);
      try {
        sessionStorage.removeItem(DRAFT_KEY);
      } catch {
        // ignore
      }
      await qc.invalidateQueries();
      toast({ title: "Your etch trial is ready", description: `${org.name} now has a 30-day trial.` });
      setStep(2);
    } catch (error) {
      toast({ title: "Could not create your workspace", description: errMsg(error), variant: "destructive" });
    } finally {
      setCreatingOrg(false);
    }
  };

  const handleFile = async (file?: File) => {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      setAuditError("This file is over the 100 MB import limit. Please choose a smaller CSV.");
      return;
    }
    try {
      setInventoryContent(await file.text());
      setInventorySourceName(file.name);
      setAuditError(null);
      setAuditSummary(null);
      setAuditedItems([]);
      toast({ title: "CSV ready to review", description: `${file.name} has been added to your import.` });
    } catch {
      setAuditError("We couldn't read that file. Please use a CSV UTF-8 or plain-text export.");
    }
  };

  const auditInventory = async () => {
    if (!inventoryUrl.trim() && !inventoryContent.trim()) return;
    if (new Blob([inventoryContent]).size > MAX_IMPORT_BYTES) {
      setAuditError("Inventory imports can be up to 100 MB.");
      return;
    }
    setAuditing(true);
    setAuditError(null);
    setAuditSummary(null);
    setAuditedItems([]);
    try {
      const result = await postOnboardingJson<{ summary?: string; items?: AuditedItem[] }>(
        "/api/onboarding/audit-public-inventory",
        "POST",
        {
          url: inventoryUrl.trim() || undefined,
          content: inventoryContent.trim() || undefined,
          sourceName: inventorySourceName.trim() || undefined,
        },
        "Inventory review failed",
      );
      const items = result.items || [];
      setAuditSummary(result.summary || "Import review is complete. Check each row before adding it.");
      setAuditedItems(items);
      toast({
        title: "Import is ready for your review",
        description: `${items.length} stone ${items.length === 1 ? "item" : "items"} found.`,
      });
    } catch (error) {
      const message = errMsg(error);
      setAuditError(message);
      toast({ title: "Could not review this inventory", description: message, variant: "destructive" });
    } finally {
      setAuditing(false);
    }
  };

  const seedInventory = async () => {
    if (!auditedItems.length) return;
    setSeeding(true);
    try {
      const response = await fetch(apiUrl("/api/onboarding/seed-inventory"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sourceUrl: inventoryUrl.trim() || undefined, items: auditedItems }),
      });
      const result = (await response.json()) as {
        error?: string;
        seededSlabs?: number;
        seededBundles?: number;
        denCode?: string;
      };
      if (!response.ok) throw new Error(result.error || `Could not add inventory (HTTP ${response.status})`);
      const summary = {
        seededSlabs: result.seededSlabs ?? 0,
        seededBundles: result.seededBundles ?? 0,
        denCode: result.denCode ?? "2.0.2",
      };
      setSeedResult(summary);
      await qc.invalidateQueries();
      toast({ title: "Inventory added", description: `${summary.seededSlabs} slabs are ready in ${summary.denCode}.` });
      setStep(3);
    } catch (error) {
      toast({ title: "Inventory couldn't be added", description: errMsg(error), variant: "destructive" });
    } finally {
      setSeeding(false);
    }
  };

  const saveOnboardingPolicy = async () => {
    const payload = validateOnboardingPolicy({
      salesTaxRatePercent,
      paymentProcessingFeePercent,
      refundWindowHours,
      noRefundWindow,
    });
    const result = await postOnboardingJson<OnboardingSettings>(
      "/api/settings",
      "PATCH",
      payload,
      "Could not save payment policy",
    );
    qc.setQueryData(["app-settings"], result);
  };

  const savePayment = async () => {
    setSavingPayment(true);
    setSettingsError(null);
    try {
      await saveOnboardingPolicy();
      if (squareConnected || stripeConnected) {
        toast({ title: "Payment policy saved", description: "Your quote, fee, and refund settings are ready." });
        setStep(4);
        return;
      }
      const credentials = buildManualPaymentCredentials({
        paymentProvider,
        stripeSecretKey,
        stripeWebhookSecret,
        squareAccessToken,
        squareLocationId,
      });
      const result = await postOnboardingJson<{ config?: { displayName?: string } }>(
        "/api/settings/payment-provider",
        "PUT",
        {
          provider: paymentProvider,
          mode: paymentMode,
          credentials,
          accountId: paymentProvider === "square" ? squareLocationId.trim() : undefined,
          enabled: true,
        },
        "Could not save payment settings",
      );
      const label = result.config?.displayName || (paymentProvider === "manual_cash" ? "Manual payments" : paymentProvider);
      setPaymentConnected(label);
      setStripeSecretKey("");
      setStripeWebhookSecret("");
      setSquareAccessToken("");
      setSquareLocationId("");
      toast({ title: "Payment setup saved", description: "Your payment settings are ready." });
      setStep(4);
    } catch (error) {
      toast({ title: "Payment setup couldn't be saved", description: errMsg(error), variant: "destructive" });
      setSettingsError(errMsg(error));
    } finally {
      setSavingPayment(false);
    }
  };

  const skipPaymentProcessor = async () => {
    setSavingPayment(true);
    setSettingsError(null);
    try {
      await saveOnboardingPolicy();
      setStep(4);
    } catch (error) {
      setSettingsError(errMsg(error));
      toast({ title: "Payment policy couldn't be saved", description: errMsg(error), variant: "destructive" });
    } finally {
      setSavingPayment(false);
    }
  };

  const saveWebsite = async () => {
    const normalizedUrl = websiteUrl.trim();
    const normalizedTag = googleTagId.trim().toUpperCase();
    if (normalizedUrl && !/^https?:\/\//i.test(normalizedUrl)) {
      toast({ title: "Add the full website address", description: "Include https:// at the start of your URL.", variant: "destructive" });
      return;
    }
    if (normalizedTag && !/^(GTM-[A-Z0-9]{4,12}|G-[A-Z0-9]{4,14}|AW-[0-9]{6,14})$/.test(normalizedTag)) {
      toast({
        title: "Check your Google Tag ID",
        description: "Use a valid Google Tag Manager (GTM-XXXXXXX), Analytics (G-XXXXXXXXXX), or Ads (AW-XXXXXXXXXX) ID.",
        variant: "destructive",
      });
      return;
    }
    setSavingWebsite(true);
    try {
      if (normalizedUrl || normalizedTag) {
        const payload: Record<string, string> = {};
        if (normalizedUrl) payload.websiteUrl = normalizedUrl;
        if (normalizedTag) payload.googleTagId = normalizedTag;
        const response = await fetch(apiUrl("/api/settings/organization"), {
          method: "PATCH",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
        const result = (await response.json()) as { error?: string };
        if (!response.ok) throw new Error(result.error || `Could not save your showroom settings (HTTP ${response.status})`);
        await qc.invalidateQueries();
        toast({ title: "Showroom details saved", description: "Your public showroom link and analytics tag are ready." });
      } else {
        toast({ title: "Showroom link is ready", description: "You can add your website or Google Tag anytime in Settings." });
      }
      setStep(5);
    } catch (error) {
      toast({ title: "Could not save your showroom settings", description: errMsg(error), variant: "destructive" });
    } finally {
      setSavingWebsite(false);
    }
  };

  const finishOnboarding = async (destination: "/warehouse" | "/inventory") => {
    if (!createdOrg?.slug) {
      toast({ title: "Your organization is not ready yet", variant: "destructive" });
      return;
    }
    setLaunching(true);
    try {
      const response = await fetch(apiUrl("/api/onboarding/complete"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug: createdOrg.slug }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error || `Could not finish onboarding (HTTP ${response.status})`);
      window.location.href = apiUrl(destination);
    } catch (error) {
      toast({ title: "Could not launch your workspace", description: errMsg(error), variant: "destructive" });
    } finally {
      setLaunching(false);
    }
  };

  const addFacility = (kind: "warehouse" | "storefront") => {
    if (kind === "warehouse") {
      const next = warehouses.length + 1;
      setWarehouses((current) => [...current, { name: `Warehouse ${next}`, code: `WH${next}`, zoneCount: "10" }]);
    } else {
      const next = storefronts.length + 1;
      setStorefronts((current) => [...current, { name: `Storefront ${next}`, code: `ST${next}`, zoneCount: "10" }]);
    }
  };

  const editFacility = (kind: "warehouse" | "storefront", index: number, patch: Partial<FacilityDraft>) => {
    const setter = kind === "warehouse" ? setWarehouses : setStorefronts;
    setter((current) => current.map((facility, i) => (i === index ? { ...facility, ...patch } : facility)));
  };

  const { publicUrl, embedCode, paymentWebhookUrl } = buildOnboardingShareUrls({
    createdOrg,
    slug,
    companyName,
    paymentProvider,
  });
  const totalSlabs = auditedItems.reduce((total, item) => total + Math.max(1, Number(item.slabCount) || 1), 0);

  const copyValue = async (value: string, type: "url" | "embed") => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(type);
      window.setTimeout(() => setCopied(null), 1800);
      toast({ title: type === "url" ? "Showroom link copied" : "Embed code copied" });
    } catch {
      toast({ title: "Couldn't copy automatically", description: "Select the text and copy it manually.", variant: "destructive" });
    }
  };

  const goToStep = (target: Step) => setStep(target);
  const paymentSaveDisabled = () =>
    savingPayment
    || loadingOnboardingSettings
    || onboardingSettingsError
    || (paymentProvider === "square" && !squareConnected)
    || (paymentProvider === "stripe_connect" && !stripeConnected && !manualStripeEntry);
  const paymentSaveLabel = () => {
    if (savingPayment) return "Saving securely…";
    return squareConnected || stripeConnected ? "Continue" : "Save and continue";
  };

  if (auth.isLoading && step === 0) {
    return (
      <main className="etch-onboarding min-h-[100dvh] bg-[#f4f2ed] p-5 sm:p-8">
        <div className="mx-auto grid min-h-[80vh] max-w-6xl overflow-hidden rounded-[28px] border border-[#d8d7cb] bg-[#faf9f5] shadow-[0_28px_80px_rgba(31,55,49,.12)] lg:grid-cols-[.92fr_1.08fr]">
          <div className="hidden animate-pulse bg-[#173f39] p-12 lg:block" />
          <div className="flex flex-col justify-center p-8 sm:p-14">
            <div className="h-3 w-24 animate-pulse rounded bg-[#d9ded6]" />
            <div className="mt-8 h-10 w-3/4 animate-pulse rounded bg-[#e4e5dd]" />
            <div className="mt-3 h-4 w-full animate-pulse rounded bg-[#e4e5dd]" />
            <div className="mt-12 h-14 animate-pulse rounded-xl bg-[#e4e5dd]" />
          </div>
        </div>
      </main>
    );
  }

  if (
    auth.isAuthenticated &&
    hasTenantAccess &&
    existingOrganization &&
    !createdOrg &&
    resumeStep == null &&
    step <= 1
  ) {
    return (
    <main className="etch-onboarding min-h-[100dvh] bg-[#f4f2ed] px-4 py-10 flex items-center justify-center">
        <div
          data-testid="card-already-has-org"
          className="max-w-lg w-full rounded-[24px] border border-[#d8d7cb] bg-[#fbfaf6] p-8 shadow-[0_24px_70px_rgba(31,55,49,.12)] space-y-5"
        >
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#d5e36c] text-[#173f39]">
              <span className="h-3.5 w-3.5 rotate-45 border-2 border-current" />
            </span>
            <span className="text-[20px] font-bold tracking-[-.05em] text-[#173f39]">etch</span>
          </div>
          <div className="space-y-2">
            <h1 className="font-display text-2xl font-semibold text-[#173f39]">
              This email is already linked to {existingOrganization.name}
            </h1>
            <p className="text-sm text-[#4e5f59] leading-relaxed">
              Each email address can belong to only one organization. Continue to{" "}
              <span className="font-medium text-[#173f39]">{existingOrganization.name}</span>, or sign
              out and authenticate with a different email to create a new organization.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 pt-2">
            <Button
              type="button"
              onClick={() => (window.location.href = apiUrl("/warehouse"))}
              className="bg-[#173f39] hover:bg-[#1e4f47] text-white rounded-xl"
              data-testid="button-open-existing-org"
            >
              Open {existingOrganization.name}
              <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => (window.location.href = apiUrl("/api/logout"))}
              className="rounded-xl"
              data-testid="button-signout-for-new-org"
            >
              <LogOut className="mr-2 h-4 w-4" />
              Sign out &amp; use another email
            </Button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="etch-onboarding min-h-[100dvh] bg-[#f4f2ed] px-3 py-4 sm:px-6 sm:py-8">
      <div className="mx-auto grid min-h-[calc(100dvh-2rem)] max-w-6xl overflow-hidden rounded-[28px] border border-[#d9d8ce] bg-[#fbfaf6] shadow-[0_28px_80px_rgba(31,55,49,.12)] lg:min-h-[min(850px,calc(100dvh-4rem))] lg:grid-cols-[.84fr_1.16fr]">
        <aside className="onboarding-ink relative flex min-h-[250px] flex-col justify-between overflow-hidden bg-[#171716] px-7 py-7 text-[#f5f1e8] sm:px-10 sm:py-10 lg:min-h-full lg:px-12 lg:py-12">
          <svg
            aria-hidden="true"
            className="onboarding-squiggle pointer-events-none absolute inset-0 h-full w-full opacity-90"
            viewBox="0 0 420 760"
            preserveAspectRatio="xMidYMid slice"
            fill="none"
          >
            <path d="M210 112C242 54 274 60 290 106s20 78 52 70c32-8 28-92 64-108 20-9 36 2 46 22" />
            <path d="M254 218c18-34 46-58 74-42s34 48 64 38 32-42 58-58" />
            <path d="M-24 196c28-26 62-20 82 14s42 40 72 14" opacity="0.45" />
            <path d="M-30 520c36-38 78-34 104 8s46 66 90 42c34-18 38-72 78-84 32-10 56 18 78 46" opacity="0.55" />
            <path d="M236 618c26-34 62-42 92-18s44 58 88 44" opacity="0.65" />
            <path d="M18 666c28-28 66-26 94 4s54 36 86 8" opacity="0.4" />
            <path d="M312 372c24-22 52-18 72 10s38 30 62 12" opacity="0.4" />
          </svg>
          <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 -left-28 h-80 w-80 rounded-full border border-white/10" />
          <div className="relative z-10 flex items-center justify-between">
            <span
              className="text-[22px] font-bold tracking-[-0.04em] leading-none"
              style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
            >
              <span className="text-[#E13D2A]">e</span>
              <span className="text-white">tch.</span>
            </span>
            {auth.isAuthenticated && (
              <Button
                variant="ghost"
                size="sm"
                className="h-9 rounded-full px-3 text-[#d5e1d8] hover:bg-white/10 hover:text-white"
                onClick={() => (window.location.href = apiUrl("/api/logout"))}
                data-testid="button-onboarding-signout"
              >
                <LogOut className="mr-1.5 h-3.5 w-3.5" />
                Sign out
              </Button>
            )}
          </div>

          <div className="relative z-10 my-8 max-w-md lg:my-0">
            {(() => { return step === 0 ? (
              <>
                  <div className="mb-5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.2em] text-[#f06454]">
                  <span className="h-px w-7 bg-[#e84635]" />
                  Your 30-day free trial
                </div>
                <h1 className="font-display text-[clamp(2.3rem,5vw,4rem)] font-semibold leading-[1.03] tracking-[-.055em]">
                  Start with your account.
                </h1>
                <p className="mt-5 max-w-sm text-[16px] leading-7 text-[#d4dfd7]">
                  Sign in first. Then we&apos;ll introduce etch and set up your company together.
                </p>
                <div className="mt-10 flex items-center gap-3 text-xs text-[#c6d4ca]">
                  <span className="grid h-8 w-8 place-items-center rounded-full border border-white/20 text-[#f06454]">
                    <Check className="h-4 w-4" />
                  </span>
                  Five quick steps. Set up at your pace.
                </div>
              </>
            ) : step === 1 ? (
              <>
                <div className="mb-5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.2em] text-[#f06454]">
                  <span className="h-px w-7 bg-[#e84635]" />
                  Stone, meet simple
                </div>
                <h1 className="font-display text-[clamp(2.3rem,5vw,4rem)] font-semibold leading-[1.03] tracking-[-.055em]">
                  Hi, I&apos;m etch.
                </h1>
                <p className="mt-5 max-w-sm text-[16px] leading-7 text-[#d4dfd7]">
                  Set the essentials once. Then bring inventory, quoting, and payments into one clear place.
                </p>
              </>
            ) : (
              <>
                <div className="mb-5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.2em] text-[#f06454]">
                  <span className="h-px w-7 bg-[#e84635]" />
                  Your stone business, in its element
                </div>
                <h1 className="font-display text-[clamp(2.1rem,4vw,3.4rem)] font-semibold leading-[1.04] tracking-[-.055em]">
                  {step === 2 && "Bring your slabs into view."}
                  {step === 3 && "Make getting paid feel easy."}
                  {step === 4 && "Put your showroom on the map."}
                  {step === 5 && "Ready when you are."}
                </h1>
                <p className="mt-5 max-w-sm text-sm leading-6 text-[#d4dfd7]">
                  {step === 2 && "A tidy CSV is all it takes to get your natural-stone inventory started."}
                  {step === 3 && "Choose how customers pay. You can connect a processor now or leave it for later."}
                  {step === 4 && "Add your website and share your live etch showroom wherever customers browse."}
                  {step === 5 && "Your workspace is set. Take a look around, then make it yours."}
                </p>
              </>
            ); })()}
          </div>

          <div className="relative z-10 hidden items-center justify-between border-t border-white/15 pt-5 text-[11px] text-[#b9cdc0] lg:flex">
            <span>Made for natural stone</span>
            <span className="font-mono tracking-[.12em]">ET / 01—05</span>
          </div>
        </aside>

        <section className="flex min-w-0 flex-col px-5 py-7 sm:px-9 sm:py-9 lg:px-12 lg:py-12">
          {(() => { return step === 0 ? (
            <div className="rise flex flex-1 flex-col justify-center py-2">
              <div className="mb-3 inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.18em] text-[#7a8980]">
                <span className="h-2 w-2 rounded-full bg-[#d5e36c]" />
                Your workspace starts here
              </div>
              <h2 className="font-display text-3xl font-semibold tracking-[-.045em] text-[#203a35] sm:text-[38px]">
                Sign in to get started
              </h2>
              <p className="mt-3 max-w-md text-sm leading-6 text-[#687972]">
                Use your work account. We&apos;ll keep your company details ready while you sign in.
              </p>

              <div className="mt-9 space-y-3">
                {providers.google && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-12 w-full justify-center rounded-xl border-[#d9ddd4] bg-white text-sm font-semibold text-[#263c37] shadow-sm transition duration-200 hover:-translate-y-0.5 hover:border-[#aebdb1] hover:bg-[#f7f8f2]"
                    onClick={() => signInWithProvider("google")}
                    data-testid="button-onb-signin-google"
                  >
                    <span className="mr-3 grid h-5 w-5 place-items-center rounded-full border border-[#d8ddd7] text-[12px] font-bold text-[#4b665d]">G</span>
                    Continue with Google
                  </Button>
                )}
                {providers.microsoft && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-12 w-full justify-center rounded-xl border-[#d9ddd4] bg-white text-sm font-semibold text-[#263c37] shadow-sm transition duration-200 hover:-translate-y-0.5 hover:border-[#aebdb1] hover:bg-[#f7f8f2]"
                    onClick={() => signInWithProvider("microsoft")}
                    data-testid="button-onb-signin-microsoft"
                  >
                    <span className="mr-3 grid h-4 w-4 grid-cols-2 gap-[2px]" aria-hidden="true">
                      <i className="bg-[#567c71]" /><i className="bg-[#d5e36c]" /><i className="bg-[#d98562]" /><i className="bg-[#9eb9aa]" />
                    </span>
                    Continue with Microsoft
                  </Button>
                )}
                {!providersLoaded && (
                  <div className="space-y-3" aria-label="Checking sign-in options">
                    <div className="h-12 animate-pulse rounded-xl bg-[#e9ebe4]" />
                  </div>
                )}
                {providersLoaded && !providers.google && !providers.microsoft && (
                  <div className="rounded-xl border border-[#e2d6ba] bg-[#f8f3e7] p-4">
                    <p className="text-sm font-semibold text-[#564d3b]">No sign-in provider is configured yet</p>
                    <p className="mt-1 text-xs leading-5 text-[#766b56]">
                      Google and Microsoft sign-in are currently unavailable. Continue with the standard sign-in option, or ask your workspace administrator to configure a provider.
                    </p>
                    <Button
                      type="button"
                      className="mt-4 h-11 w-full rounded-xl bg-[#d5e36c] font-semibold text-[#193c35] hover:bg-[#c9d95b]"
                      onClick={fallbackSignIn}
                      data-testid="button-onb-signin-fallback"
                    >
                      <LogIn className="mr-2 h-4 w-4" />
                      Continue to sign in
                    </Button>
                  </div>
                )}
                {providersLoaded && providers.google && !providers.microsoft && (
                  <p className="text-center text-[11px] leading-5 text-[#89948d]">
                    Microsoft sign-in can be enabled for this workspace by its administrator.
                  </p>
                )}
              </div>
              <div className="mt-8 flex items-start gap-3 rounded-xl bg-[#f1f3ec] p-4 text-xs leading-5 text-[#64746c]">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#55776a]" />
                <span>Your account is the key to your company&apos;s inventory, locations, and customer showroom.</span>
              </div>
              <div className="mt-8 text-center text-[11px] text-[#88948d]">No credit card needed to explore your 30-day trial.</div>
            </div>
          ) : (
            <>
              <div className="mb-8 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-[.17em] text-[#75847c]">Setup / {String(step).padStart(2, "0")}</p>
                  <h2 className="mt-1 font-display text-[25px] font-semibold tracking-[-.04em] text-[#203a35] sm:text-[30px]">
                    {steps[step - 1]}
                  </h2>
                </div>
                <div className="hidden shrink-0 items-center gap-1.5 sm:flex" aria-label={`Step ${step} of 5`}>
                  {steps.map((label, index) => (
                    <span
                      key={label}
                      className={cn(
                        "h-1.5 w-8 rounded-full transition-all duration-300",
                        index + 1 <= step ? "bg-[#d5e36c]" : "bg-[#e1e5dc]",
                      )}
                    />
                  ))}
                </div>
              </div>

              {(() => {
                if (step !== 1) return null;
                return (
                <form onSubmit={(event) => void createOrganization(event)} className="rise flex flex-1 flex-col">
                  <div className="grid gap-x-5 gap-y-5 sm:grid-cols-2">
                    <Field label="Company name" htmlFor="onb-company">
                      <Input
                        id="onb-company"
                        required
                        value={companyName}
                        onChange={(event) => setCompanyName(event.target.value)}
                        placeholder="e.g. Hill Country Stone"
                        className="h-11 rounded-xl border-[#d9ddd4] bg-white"
                        data-testid="input-onboarding-company-name"
                      />
                    </Field>
                    <Field label="Team size" htmlFor="onb-employees" hint="A rough count is perfect.">
                      <div className="relative">
                        <Users className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#829087]" />
                        <Input
                          id="onb-employees"
                          type="number"
                          min={1}
                          max={1000000}
                          step={1}
                          required
                          value={employeeCount}
                          onChange={(event) => setEmployeeCount(event.target.value)}
                          placeholder="Number of employees"
                          className="h-11 rounded-xl border-[#d9ddd4] bg-white pl-10"
                          data-testid="input-onboarding-employee-count"
                        />
                      </div>
                    </Field>
                    <div className="sm:col-span-2">
                      <Field label="Company address" htmlFor="onb-address">
                        <div className="relative">
                          <MapPin className="absolute left-3 top-3.5 h-4 w-4 text-[#829087]" />
                          <Input
                            id="onb-address"
                            required
                            value={companyAddress}
                            onChange={(event) => setCompanyAddress(event.target.value)}
                            placeholder="Street, city, state, ZIP"
                            className="h-11 rounded-xl border-[#d9ddd4] bg-white pl-10"
                            data-testid="input-onboarding-company-address"
                          />
                        </div>
                      </Field>
                    </div>
                    <div className="sm:col-span-2">
                      <Field label="Company website" htmlFor="onb-company-website" hint="We use the website domain and your sign-in email domain to distinguish companies with the same name.">
                        <div className="relative">
                          <Globe className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#829087]" />
                          <Input
                            id="onb-company-website"
                            type="url"
                            value={websiteUrl}
                            onChange={(event) => setWebsiteUrl(event.target.value)}
                            placeholder="https://yourstonecompany.com"
                            className="h-11 rounded-xl border-[#d9ddd4] bg-white pl-10"
                            data-testid="input-onboarding-company-website"
                          />
                        </div>
                      </Field>
                    </div>
                    <Field label="Business phone" htmlFor="onb-phone">
                      <Input
                        id="onb-phone"
                        type="tel"
                        required
                        value={phoneNumber}
                        onChange={(event) => setPhoneNumber(event.target.value)}
                        placeholder="(512) 555-0148"
                        className="h-11 rounded-xl border-[#d9ddd4] bg-white"
                        data-testid="input-onboarding-phone"
                      />
                    </Field>
                    <div className="flex items-end">
                      <div className="w-full rounded-xl border border-[#dbe5d6] bg-[#f1f5e9] px-4 py-3 text-xs leading-5 text-[#536c5c]">
                        <span className="font-semibold">30 days on us.</span> Your trial begins after you confirm your company.
                      </div>
                    </div>
                  </div>

                  <details className="group mt-6 rounded-xl border border-[#e2e3da] bg-white">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 text-sm font-semibold text-[#334a43] [&::-webkit-details-marker]:hidden">
                      <span className="flex items-center gap-2.5"><Warehouse className="h-4 w-4 text-[#678175]" />Default locations <span className="text-xs font-normal text-[#839087]">optional to edit</span></span>
                      <ChevronDown className="h-4 w-4 text-[#7a8980] transition-transform group-open:rotate-180" />
                    </summary>
                    <div className="border-t border-[#ecece5] px-4 py-4">
                      <p className="mb-4 text-xs leading-5 text-[#76857d]">We added a warehouse and showroom to get you moving. Rename them or add more; you can also adjust these later.</p>
                      {(["warehouse", "storefront"] as const).map((kind) => {
                        const list = kind === "warehouse" ? warehouses : storefronts;
                        const Icon = kind === "warehouse" ? Warehouse : Store;
                        return (
                          <div key={kind} className="mb-4 last:mb-0">
                            <div className="mb-2 flex items-center justify-between">
                              <div className="flex items-center gap-2 text-xs font-semibold capitalize text-[#435a51]"><Icon className="h-3.5 w-3.5" />{kind === "warehouse" ? "Warehouses" : "Storefronts"}</div>
                              <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs text-[#55776a]" onClick={() => addFacility(kind)} data-testid={`button-add-${kind}`}>
                                <Plus className="mr-1 h-3.5 w-3.5" /> Add
                              </Button>
                            </div>
                            <div className="space-y-2">
                              {list.map((facility, index) => (
                                <div className="grid grid-cols-[minmax(0,1fr)_70px_62px_30px] items-center gap-2" key={`${kind}-${index}`}>
                                  <Input aria-label={`${kind} ${index + 1} name`} data-testid={`input-onboarding-${kind}-${index}-name`} value={facility.name} onChange={(event) => editFacility(kind, index, { name: event.target.value })} className="h-9 min-w-0 rounded-lg border-[#e0e3da] text-xs" />
                                  <Input aria-label={`${kind} ${index + 1} code`} data-testid={`input-onboarding-${kind}-${index}-code`} value={facility.code} maxLength={6} onChange={(event) => editFacility(kind, index, { code: event.target.value.toUpperCase() })} className="h-9 rounded-lg border-[#e0e3da] font-mono text-xs" />
                                  <Input aria-label={`${kind} ${index + 1} zones`} data-testid={`input-onboarding-${kind}-${index}-zones`} type="number" min={1} max={20} value={facility.zoneCount} onChange={(event) => editFacility(kind, index, { zoneCount: event.target.value })} className="h-9 rounded-lg border-[#e0e3da] text-xs" />
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    disabled={list.length < 2}
                                    aria-label={`Remove ${kind} ${index + 1}`}
                                    data-testid={`button-remove-${kind}-${index}`}
                                    onClick={() => (kind === "warehouse" ? setWarehouses((current) => current.filter((_, i) => i !== index)) : setStorefronts((current) => current.filter((_, i) => i !== index)))}
                                    className="h-8 w-8 text-[#8b938b] hover:text-[#b65d43]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                      <p className="mt-3 text-[10px] text-[#8a958d]">Name · code · zones</p>
                    </div>
                  </details>
                  <div className="mt-auto flex flex-col-reverse justify-between gap-3 border-t border-[#e8e8df] pt-5 sm:flex-row sm:items-center">
                    <p className="text-[11px] text-[#829087]">Your company details are saved to your etch organization.</p>
                    <Button type="submit" disabled={creatingOrg || !companyName.trim() || !employeeCount || !companyAddress.trim() || !phoneNumber.trim()} className="h-11 rounded-xl bg-[#d5e36c] px-5 font-semibold text-[#193c35] shadow-sm transition duration-200 hover:-translate-y-0.5 hover:bg-[#c9d95b] disabled:opacity-60" data-testid="button-create-organization">
                      {creatingOrg ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <ArrowRight className="mr-2 h-4 w-4" />}
                      {creatingOrg ? "Setting up your trial…" : "Confirm company & start trial"}
                    </Button>
                  </div>
                </form>
                );
              })()}

              {(() => {
                if (step !== 2) return null;
                return (
                <div className="rise flex flex-1 flex-col">
                  <div className="rounded-2xl border border-[#e2e4da] bg-white p-4 sm:p-5">
                    <div className="flex items-start gap-3">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#f0f4df] text-[#5f7761]"><FileSpreadsheet className="h-5 w-5" /></span>
                      <div>
                        <h3 className="text-sm font-semibold text-[#2d453e]">Export from SlabWare as CSV UTF-8</h3>
                        <ol className="mt-2 space-y-1.5 text-xs leading-5 text-[#687972]">
                          <li><span className="mr-2 font-mono text-[#b76d4f]">01</span>Open the <strong className="font-semibold text-[#435a51]">Inventory dashboard</strong> and its slab table or list.</li>
                          <li><span className="mr-2 font-mono text-[#b76d4f]">02</span>Select the <strong className="font-semibold text-[#435a51]">Excel icon</strong> to export the table.</li>
                          <li><span className="mr-2 font-mono text-[#b76d4f]">03</span>Open the workbook in Excel or Sheets, then save or download as <strong className="font-semibold text-[#435a51]">CSV UTF-8</strong>.</li>
                        </ol>
                        <p className="mt-2 text-[11px] leading-5 text-[#89948d]">SlabWare exports an Excel workbook from this icon—not a direct CSV. The CSV save happens in your spreadsheet app.</p>
                        <a href="https://slabware.com/PostDetalhe.aspx?idp=w0y%20vvXnXL9lqsH6eHaRZQ%3D%3D" target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-[10px] font-semibold text-[#55766a] underline decoration-[#b3c3b6] underline-offset-4" data-testid="link-slabware-export-guide">
                          SlabWare export guide <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    </div>
                  </div>

                  <div className="mt-5 space-y-4">
                    <Field label="Upload your CSV" htmlFor="onb-csv" hint="CSV UTF-8 or plain text · up to 100 MB">
                      <label htmlFor="onb-csv" className="group flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-[#bfcabf] bg-[#f6f7f0] px-4 py-6 text-center transition duration-200 hover:border-[#829d82] hover:bg-[#f1f4e9]" data-testid="label-onboarding-inventory-upload">
                        <span className="grid h-10 w-10 place-items-center rounded-full bg-white text-[#627d70] shadow-sm"><Upload className="h-4 w-4" /></span>
                        <span className="mt-2 text-sm font-semibold text-[#425950]">{inventorySourceName || "Choose a CSV file"}</span>
                        <span className="mt-1 text-xs text-[#849189]">Browse files from your device</span>
                      </label>
                      <Input id="onb-csv" type="file" accept=".csv,.txt,text/csv,text/plain" className="sr-only" onChange={(event) => void handleFile(event.target.files?.[0])} data-testid="input-onboarding-inventory-export" />
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
                      <Field label="Or paste CSV contents" htmlFor="onb-paste">
                        <textarea
                          id="onb-paste"
                          data-testid="textarea-onboarding-inventory-content"
                          value={inventoryContent}
                          onChange={(event) => {
                            setInventoryContent(event.target.value);
                            setInventorySourceName("");
                            setAuditError(null);
                            setAuditSummary(null);
                            setAuditedItems([]);
                          }}
                          rows={4}
                          placeholder={"Material,Finish,Slab ID,Length,Width\nTaj Mahal,Polished,TM-001,120,74"}
                          className="w-full resize-y rounded-xl border border-[#d9ddd4] bg-white px-3 py-2.5 font-mono text-xs leading-5 text-[#354c44] placeholder:text-[#a0aaa1] shadow-sm outline-none transition focus:border-[#799787] focus:ring-2 focus:ring-[#a1b6a6]/30"
                        />
                      </Field>
                      <span className="pb-3 text-center text-[10px] font-semibold uppercase tracking-wider text-[#9aa49b]">or</span>
                      <Field label="Public inventory page (optional)" htmlFor="onb-inventory-url" hint="Useful when your inventory is already public.">
                        <div className="relative">
                          <Globe className="absolute left-3 top-3 h-4 w-4 text-[#829087]" />
                          <Input id="onb-inventory-url" value={inventoryUrl} onChange={(event) => setInventoryUrl(event.target.value)} placeholder="https://yourdomain.com/inventory" className="h-11 rounded-xl border-[#d9ddd4] bg-white pl-9 text-xs" data-testid="input-onboarding-inventory-url" />
                        </div>
                      </Field>
                    </div>
                    {inventoryContent && <p className="text-right text-[10px] text-[#89948d]">{inventoryContent.length.toLocaleString()} characters in import</p>}
                  </div>

                  {auditError && <div role="alert" className="mt-4 rounded-xl border border-[#e6c5ac] bg-[#fbf0e8] px-4 py-3 text-xs text-[#92553e]" data-testid="text-onboarding-audit-error">{auditError}</div>}
                  {auditSummary && <div className="mt-4 rounded-xl border border-[#d8e2cb] bg-[#f2f6e9] px-4 py-3 text-xs leading-5 text-[#526b59]"><span className="font-semibold">Review ready.</span> {auditSummary}</div>}

                  {auditedItems.length > 0 && (
                    <div className="mt-5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-[#435a51]">{auditedItems.length} rows · {totalSlabs} slabs to check</p>
                        <Button type="button" variant="outline" size="sm" className="h-8 rounded-lg border-[#d9ddd4] text-xs" onClick={() => setAuditedItems((items) => [...items, { stoneClassName: "Quartzite", speciesName: "", finishName: "Polished", slabCount: 1, lengthIn: 120, widthIn: 72, salesQuotePrice: null, supplierName: "", notes: "" }])} data-testid="button-add-inventory-row">
                          <Plus className="mr-1 h-3.5 w-3.5" /> Add row
                        </Button>
                      </div>
                      <div className="max-h-64 overflow-auto rounded-xl border border-[#e0e3da]">
                        <table className="w-full min-w-[620px] text-left text-xs">
                          <thead className="sticky top-0 bg-[#f3f5ef] text-[10px] uppercase tracking-wider text-[#77867c]">
                            <tr>{["Stone", "Species", "Finish", "Slabs", "Length", "Width", "Price"].map((heading) => <th key={heading} className="px-2 py-2 font-semibold">{heading}</th>)}<th /></tr>
                          </thead>
                          <tbody>
                            {auditedItems.map((item, index) => (
                              <tr key={`audit-${index}`} className="border-t border-[#edf0e9]">
                                <td className="px-2 py-2"><Input aria-label={`Stone class row ${index + 1}`} data-testid={`input-audited-stone-class-${index}`} value={item.stoneClassName} onChange={(event) => setAuditedItems((rows) => rows.map((row, i) => i === index ? { ...row, stoneClassName: event.target.value } : row))} className="h-8 w-24 border-[#e1e5dc] text-xs" /></td>
                                <td className="px-2 py-2"><Input aria-label={`Species row ${index + 1}`} data-testid={`input-audited-species-${index}`} value={item.speciesName} onChange={(event) => setAuditedItems((rows) => rows.map((row, i) => i === index ? { ...row, speciesName: event.target.value } : row))} className="h-8 w-28 border-[#e1e5dc] text-xs" /></td>
                                <td className="px-2 py-2"><Input aria-label={`Finish row ${index + 1}`} data-testid={`input-audited-finish-${index}`} value={item.finishName} onChange={(event) => setAuditedItems((rows) => rows.map((row, i) => i === index ? { ...row, finishName: event.target.value } : row))} className="h-8 w-24 border-[#e1e5dc] text-xs" /></td>
                                <td className="px-2 py-2"><Input aria-label={`Slab count row ${index + 1}`} data-testid={`input-audited-slab-count-${index}`} type="number" min={1} value={item.slabCount} onChange={(event) => setAuditedItems((rows) => rows.map((row, i) => i === index ? { ...row, slabCount: Number(event.target.value) } : row))} className="h-8 w-16 border-[#e1e5dc] text-xs" /></td>
                                <td className="px-2 py-2"><Input aria-label={`Length row ${index + 1}`} data-testid={`input-audited-length-${index}`} type="number" value={item.lengthIn} onChange={(event) => setAuditedItems((rows) => rows.map((row, i) => i === index ? { ...row, lengthIn: Number(event.target.value) } : row))} className="h-8 w-16 border-[#e1e5dc] text-xs" /></td>
                                <td className="px-2 py-2"><Input aria-label={`Width row ${index + 1}`} data-testid={`input-audited-width-${index}`} type="number" value={item.widthIn} onChange={(event) => setAuditedItems((rows) => rows.map((row, i) => i === index ? { ...row, widthIn: Number(event.target.value) } : row))} className="h-8 w-16 border-[#e1e5dc] text-xs" /></td>
                                <td className="px-2 py-2"><Input aria-label={`Price row ${index + 1}`} data-testid={`input-audited-price-${index}`} type="number" value={item.salesQuotePrice ?? ""} onChange={(event) => setAuditedItems((rows) => rows.map((row, i) => i === index ? { ...row, salesQuotePrice: event.target.value ? Number(event.target.value) : null } : row))} className="h-8 w-20 border-[#e1e5dc] text-xs" /></td>
                                <td className="px-2 py-2"><Button type="button" variant="ghost" size="icon" aria-label={`Remove row ${index + 1}`} data-testid={`button-remove-audited-row-${index}`} onClick={() => setAuditedItems((rows) => rows.filter((_, i) => i !== index))} className="h-7 w-7 text-[#929b92] hover:text-[#b65d43]"><Trash2 className="h-3.5 w-3.5" /></Button></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  <div className="mt-auto flex flex-col-reverse gap-3 border-t border-[#e8e8df] pt-5 sm:flex-row sm:items-center sm:justify-between">
                    <Button type="button" variant="ghost" className="h-10 justify-center rounded-xl text-[#75847c] hover:bg-[#f1f3ec]" onClick={() => goToStep(3)} data-testid="button-skip-inventory">
                      <SkipForward className="mr-2 h-4 w-4" /> Skip for now
                    </Button>
                    <div className="flex flex-col-reverse gap-2 sm:flex-row">
                      <Button type="button" variant="outline" disabled={auditing || (!inventoryUrl.trim() && !inventoryContent.trim())} onClick={() => void auditInventory()} className="h-11 rounded-xl border-[#d9ddd4] px-4 text-[#354c44]" data-testid="button-review-inventory-import">
                        {auditing ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
                        {auditing ? "Reviewing CSV…" : "Review import"}
                      </Button>
                      <Button type="button" disabled={seeding || auditedItems.length === 0 || auditedItems.every((item) => !item.speciesName.trim())} onClick={() => void seedInventory()} className="h-11 rounded-xl bg-[#d5e36c] px-5 font-semibold text-[#193c35] hover:bg-[#c9d95b]" data-testid="button-seed-inventory">
                        {seeding ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <ArrowRight className="mr-2 h-4 w-4" />}
                        {seeding ? "Adding inventory…" : "Approve & add to etch"}
                      </Button>
                    </div>
                  </div>
                </div>
                );
              })()}

              {(() => {
                if (step !== 3) return null;
                return (
                <div className="rise flex flex-1 flex-col">
                  <p className="mb-5 max-w-xl text-sm leading-6 text-[#6d7c74]">Connect an existing account to take online payments from quotes and invoices. Credentials are sent securely and never shown again.</p>
                  <div className="mb-5 rounded-2xl border border-[#e2e0d9] bg-[#f5f3ee] p-4 sm:p-5" data-testid="panel-onboarding-payment-policy">
                    <div className="mb-4 flex items-start gap-3">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#171716] text-white"><CreditCard className="h-4 w-4" /></span>
                      <div>
                        <h3 className="text-sm font-semibold text-[#242321]">Set your sales policy</h3>
                        <p className="mt-1 text-xs leading-5 text-[#77756f]">These defaults appear in your sales quotes. You can change them later in settings.</p>
                      </div>
                    </div>
                    {(() => {
                      if (loadingOnboardingSettings) {
                        return (
                          <div className="grid gap-3 sm:grid-cols-2" aria-label="Loading saved payment policy">
                            <div className="h-16 animate-pulse rounded-xl bg-[#e7e4dd]" />
                            <div className="h-16 animate-pulse rounded-xl bg-[#e7e4dd]" />
                          </div>
                        );
                      }
                      if (onboardingSettingsError) {
                        return (
                          <div className="flex flex-col items-start justify-between gap-3 rounded-xl border border-[#e7b9b1] bg-[#fff4f1] p-3 sm:flex-row sm:items-center" role="alert" data-testid="text-payment-policy-load-error">
                            <p className="text-xs leading-5 text-[#8e3429]">Saved policy couldn't be loaded. Retry before continuing.</p>
                            <Button type="button" variant="outline" className="h-9 rounded-lg border-[#d88b7f] text-[#8e3429]" onClick={() => void refetchOnboardingSettings()} data-testid="button-retry-payment-policy">
                              Retry settings
                            </Button>
                          </div>
                        );
                      }
                      return (
                        <>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field label="Local sales tax rate (%)" htmlFor="onb-sales-tax" hint="Applied to taxable quote subtotal.">
                            <div className="relative">
                              <Input id="onb-sales-tax" type="number" min={0} max={100} step="0.01" value={salesTaxRatePercent} onChange={(event) => setSalesTaxRatePercent(event.target.value)} className="h-11 rounded-xl border-[#d9d6cf] bg-white pr-9 tabular-nums" data-testid="input-onboarding-sales-tax-rate" />
                              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-[#8a8780]">%</span>
                            </div>
                          </Field>
                          <Field label="Payment processing fee (%)" htmlFor="onb-processing-fee" hint="Set to 0 to waive the fee.">
                            <div className="relative">
                              <Input id="onb-processing-fee" type="number" min={0} max={100} step="0.01" value={paymentProcessingFeePercent} onChange={(event) => setPaymentProcessingFeePercent(event.target.value)} className="h-11 rounded-xl border-[#d9d6cf] bg-white pr-9 tabular-nums" data-testid="input-onboarding-processing-fee-rate" />
                              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-[#8a8780]">%</span>
                            </div>
                          </Field>
                        </div>
                        <div className="mt-4 border-t border-[#e5e1d9] pt-4">
                          <Field
                            label="Refund window closes (hours after full payment)"
                            htmlFor="onb-refund-window"
                            hint="After this many hours, paid invoice slabs move automatically from Sold Den 3.0.0 to Final Den 3.0.1."
                          >
                            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                              <div className="relative max-w-[220px] flex-1">
                              <Input id="onb-refund-window" type="number" min={0} max={8760} step={1} disabled={noRefundWindow} value={refundWindowHours} onChange={(event) => setRefundWindowHours(event.target.value)} placeholder="e.g. 48" className="h-11 rounded-xl border-[#d9d6cf] bg-white pr-16 tabular-nums disabled:opacity-50" data-testid="input-onboarding-refund-window-hours" />
                                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[#8a8780]">hours</span>
                              </div>
                              <label htmlFor="onb-no-refund-window" className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border border-[#dedbd4] bg-white px-3 text-xs font-medium text-[#45433f]" data-testid="label-onboarding-no-refund-window">
                                <input id="onb-no-refund-window" type="checkbox" checked={noRefundWindow} onChange={(event) => { setNoRefundWindow(event.target.checked); if (event.target.checked) setRefundWindowHours(""); }} className="h-4 w-4 accent-[#e84635]" data-testid="checkbox-onboarding-no-refund-window" />
                                No refund window; keep in Sold for manual move
                              </label>
                            </div>
                          </Field>
                        </div>
                        </>
                      );
                    })()}
                    {settingsError && <p className="mt-3 rounded-lg bg-[#fff1ed] px-3 py-2 text-xs text-[#a63e31]" role="alert" data-testid="text-payment-policy-save-error">{settingsError}</p>}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {([
                      ["stripe_connect", "Stripe", "Connect securely with one click"],
                      ["square", "Square", "Connect securely with one click"],
                      ["manual_cash", "Manual", "Cash, check, or your own process"],
                    ] as const).map(([provider, label, description]) => (
                      <button
                        key={provider}
                        type="button"
                        onClick={() => {
                          setPaymentProvider(provider);
                          if (provider === "square" || provider === "stripe_connect") setPaymentMode("live");
                        }}
                        className={cn("rounded-xl border px-3 py-3 text-left transition duration-200", paymentProvider === provider ? "border-[#779683] bg-[#eef3e7] ring-1 ring-[#9eb6a2]/50" : "border-[#e0e3da] bg-white hover:border-[#bdcabd]")}
                        data-testid={`button-payment-provider-${provider}`}
                      >
                        <span className="flex items-center justify-between"><span className="text-sm font-semibold text-[#354c44]">{label}</span>{paymentProvider === provider && <CheckCircle2 className="h-4 w-4 text-[#63806d]" />}</span>
                        <span className="mt-1 block text-[10px] leading-4 text-[#849189]">{description}</span>
                      </button>
                    ))}
                  </div>

                  {squareResult && (
                    <p role="status" data-testid="square-oauth-result" className="mt-4 rounded-xl border p-3 text-sm">
                      {squareConnected
                        ? "Square connected securely to this organization. You can continue."
                        : squareResult === "denied"
                          ? "Square authorization was cancelled. No connection was changed. You can try again."
                          : "Square could not be connected. No connection was changed. Please try again."}
                    </p>
                  )}
                  {stripeResult && (
                    <p role="status" data-testid="stripe-oauth-result" className="mt-4 rounded-xl border p-3 text-sm">
                      {stripeConnected
                        ? "Stripe connected securely to this organization. You can continue."
                        : stripeResult === "denied"
                          ? "Stripe authorization was cancelled. No connection was changed. You can try again."
                          : "Stripe could not be connected. No connection was changed. Please try again."}
                    </p>
                  )}
                  {(() => {
                    if (paymentProvider !== "square") return null;
                    return (
                    <div className="mt-5 space-y-3 rounded-2xl border border-[#e2e4da] bg-white p-5">
                      <h3 className="font-semibold text-[#354c44]">Connect with Square</h3>
                      <p className="text-xs leading-5 text-[#77867e]">
                        Authorize etch in Square. Your merchant account and active location are linked only to this organization.
                        You do not need to copy access tokens.
                      </p>
                      <div className="flex gap-2">
                        {(["sandbox", "live"] as const).map((mode) => (
                          <Button key={mode} type="button" variant={paymentMode === mode ? "default" : "outline"}
                            onClick={() => setPaymentMode(mode)} data-testid={`button-square-oauth-mode-${mode}`}>{mode === "live" ? "Live account" : "Sandbox test"}</Button>
                        ))}
                      </div>
                      <Button type="button" data-testid="button-connect-square-onboarding"
                        disabled={!squareOAuth?.configured || !squareOAuth.canManage}
                        onClick={() => {
                          const url = apiUrl(`/api/oauth/square/start?mode=${paymentMode}&returnTo=onboarding`);
                          if (window.self !== window.top) window.open(url, "_blank", "noopener,noreferrer");
                          else window.location.assign(url);
                        }}>
                        <ExternalLink className="mr-2 h-4 w-4" /> Connect with Square
                      </Button>
                      <p className="text-xs text-[#77867e]">
                        {squareStatusError ? "Could not load Square setup. Reload to try again."
                          : !squareOAuth ? "Checking Square setup…"
                          : !squareOAuth.canManage ? "A workspace admin can connect Square."
                              : !squareOAuth.configured ? `Square ${paymentMode} connection is not configured by etch yet. You can skip this step and return later.`
                                : "Square opens securely outside the preview. Return to this wizard after authorizing."}
                      </p>
                    </div>
                    );
                  })()}
                  {(() => {
                    if (paymentProvider !== "stripe_connect") return null;
                    return (
                    <div className="mt-5 space-y-4 rounded-2xl border border-[#e2e4da] bg-white p-4 sm:p-5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2 text-sm font-semibold text-[#354c44]"><CreditCard className="h-4 w-4 text-[#648073]" />Stripe Connect</div>
                        <div className="flex rounded-lg bg-[#f0f2eb] p-1">
                          {(["sandbox", "live"] as const).map((mode) => (
                            <button type="button" key={mode} onClick={() => setPaymentMode(mode)} className={cn("rounded-md px-3 py-1.5 text-[11px] font-semibold capitalize transition", paymentMode === mode ? "bg-white text-[#375047] shadow-sm" : "text-[#7b8981]")} data-testid={`button-payment-mode-${mode}`}>{mode}</button>
                          ))}
                        </div>
                      </div>
                      <p className="text-xs leading-5 text-[#77867e]">
                        Authorize your Stripe account with etch. This links only the selected organization; you do not share API keys.
                      </p>
                      <Button type="button" data-testid="button-connect-stripe-onboarding"
                        disabled={!stripeOAuth?.configured || !stripeOAuth.canManage}
                        onClick={() => {
                          const url = apiUrl(`/api/oauth/stripe/start?mode=${paymentMode}&returnTo=onboarding`);
                          if (window.self !== window.top) window.open(url, "_blank", "noopener,noreferrer");
                          else window.location.assign(url);
                        }}>
                        <ExternalLink className="mr-2 h-4 w-4" />
                        {stripeConnected ? "Connected with Stripe" : "Connect with Stripe"}
                      </Button>
                      <p className="text-xs text-[#77867e]">
                        {stripeSetupMessage(stripeStatusError, stripeOAuth, paymentMode)}
                      </p>
                      <details onToggle={(event) => setManualStripeEntry(event.currentTarget.open)} className="rounded-xl border border-[#e8e8df] bg-[#fafbf7] p-4">
                        <summary className="cursor-pointer text-sm font-semibold text-[#52695e]" data-testid="summary-stripe-manual-fallback">
                          Use manual Stripe API credentials instead
                        </summary>
                        <div className="mt-4 space-y-4">
                          <p className="text-xs leading-5 text-[#77867e]">In your Stripe Dashboard, open Developers → API keys. Use a test secret key for sandbox, or a live secret key for production.</p>
                          <a href="https://dashboard.stripe.com/apikeys" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-[#55766a] underline decoration-[#b3c3b6] underline-offset-4 hover:text-[#315447]" data-testid="link-stripe-api-keys">Open Stripe API keys <ExternalLink className="h-3 w-3" /></a>
                          <Field label="Secret key" htmlFor="stripe-secret">
                            <Input id="stripe-secret" type="password" autoComplete="new-password" value={stripeSecretKey} onChange={(event) => setStripeSecretKey(event.target.value)} placeholder={paymentMode === "sandbox" ? "sk_test_••••••••••••" : "sk_live_••••••••••••"} className="h-11 rounded-xl border-[#d9ddd4] bg-white font-mono text-xs" data-testid="input-stripe-secret" />
                          </Field>
                          <Field label="Webhook signing secret" htmlFor="stripe-webhook" hint="Optional. Add the endpoint below in Stripe, then copy its signing secret here.">
                            <Input id="stripe-webhook" type="password" autoComplete="new-password" value={stripeWebhookSecret} onChange={(event) => setStripeWebhookSecret(event.target.value)} placeholder="whsec_••••••••••••" className="h-11 rounded-xl border-[#d9ddd4] bg-white font-mono text-xs" data-testid="input-stripe-webhook" />
                          </Field>
                          <div className="rounded-xl bg-[#f4f5ef] p-3">
                            <p className="text-[11px] leading-5 text-[#718078]">
                              In Stripe Developers → Webhooks, add this endpoint to receive payment updates:
                            </p>
                            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                              <Input
                                readOnly
                                value={paymentWebhookUrl}
                                aria-label="Stripe payment webhook URL"
                                className="h-9 min-w-0 rounded-lg border-[#d9ddd4] bg-white font-mono text-[10px]"
                                data-testid="input-stripe-payment-webhook-url"
                              />
                              <Button
                                type="button"
                                variant="outline"
                                className="h-9 shrink-0 rounded-lg border-[#d9ddd4] text-xs"
                                onClick={() => void copyValue(paymentWebhookUrl, "url")}
                                data-testid="button-copy-stripe-webhook-url"
                              >
                                {copied === "url" ? <Check className="mr-1.5 h-3.5 w-3.5" /> : <Copy className="mr-1.5 h-3.5 w-3.5" />}
                                Copy endpoint
                              </Button>
                            </div>
                            <a href="https://dashboard.stripe.com/webhooks" target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-[10px] font-semibold text-[#55766a] underline decoration-[#b3c3b6] underline-offset-4" data-testid="link-stripe-webhooks">
                              Open Stripe webhooks <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>
                        </div>
                      </details>
                    </div>
                    );
                  })()}
                  {(() => {
                    if (paymentProvider !== "square") return null;
                    return (
                    <div className="mt-5 space-y-4 rounded-2xl border border-[#e2e4da] bg-white p-4 sm:p-5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2 text-sm font-semibold text-[#354c44]"><CreditCard className="h-4 w-4 text-[#648073]" />Square credentials</div>
                        <div className="flex rounded-lg bg-[#f0f2eb] p-1">
                          {(["sandbox", "live"] as const).map((mode) => (
                            <button type="button" key={mode} onClick={() => setPaymentMode(mode)} className={cn("rounded-md px-3 py-1.5 text-[11px] font-semibold capitalize transition", paymentMode === mode ? "bg-white text-[#375047] shadow-sm" : "text-[#7b8981]")} data-testid={`button-payment-mode-${mode}`}>{mode}</button>
                          ))}
                        </div>
                      </div>
                      <p className="text-xs leading-5 text-[#77867e]">In Square Developer Dashboard, open your application and find its Access Token. Find your Location ID under Locations in the Square Dashboard.</p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1">
                        <a href="https://developer.squareup.com/apps" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-[#55766a] underline decoration-[#b3c3b6] underline-offset-4 hover:text-[#315447]" data-testid="link-square-applications">Square applications <ExternalLink className="h-3 w-3" /></a>
                        <a href="https://squareup.com/dashboard/locations" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-[#55766a] underline decoration-[#b3c3b6] underline-offset-4 hover:text-[#315447]" data-testid="link-square-locations">Square locations <ExternalLink className="h-3 w-3" /></a>
                      </div>
                      <Field label="Access token" htmlFor="square-token">
                        <Input id="square-token" type="password" autoComplete="new-password" value={squareAccessToken} onChange={(event) => setSquareAccessToken(event.target.value)} placeholder="Square access token" className="h-11 rounded-xl border-[#d9ddd4] bg-white font-mono text-xs" data-testid="input-square-token" />
                      </Field>
                      <Field label="Location ID" htmlFor="square-location">
                        <Input id="square-location" type="password" autoComplete="new-password" value={squareLocationId} onChange={(event) => setSquareLocationId(event.target.value)} placeholder="Square location ID" className="h-11 rounded-xl border-[#d9ddd4] bg-white font-mono text-xs" data-testid="input-square-location" />
                      </Field>
                      <div className="flex items-start gap-2 rounded-lg bg-[#f4f5ef] p-3 text-[11px] leading-5 text-[#718078]">
                        <LockKeyhole className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#668171]" />
                        <span>Keys stay in password fields and are sent only to save your connection. They are never logged or included in your onboarding draft.</span>
                      </div>
                    </div>
                    );
                  })()}
                  {paymentProvider === "manual_cash" && (
                    <div className="mt-5 flex items-start gap-3 rounded-2xl border border-[#e2e4da] bg-white p-5 text-sm leading-6 text-[#6d7c74]">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#f0f4df] text-[#668171]"><CreditCard className="h-4 w-4" /></span>
                      <span><strong className="font-semibold text-[#354c44]">Keep it simple.</strong> Quotes can be handled with your existing in-person process. No credentials needed.</span>
                    </div>
                  )}
                  {paymentConnected && <p className="mt-4 text-xs text-[#5f7864]">Previously connected: {paymentConnected}</p>}
                  <div className="mt-auto flex flex-col-reverse gap-3 border-t border-[#e8e8df] pt-5 sm:flex-row sm:items-center sm:justify-between">
                    <Button type="button" variant="ghost" className="h-10 rounded-xl text-[#75847c]" disabled={savingPayment || loadingOnboardingSettings || onboardingSettingsError} onClick={() => void skipPaymentProcessor()} data-testid="button-skip-payment"><SkipForward className="mr-2 h-4 w-4" />Do this later</Button>
                    <Button type="button" onClick={() => void savePayment()} disabled={paymentSaveDisabled()} className="h-11 rounded-xl bg-[#d5e36c] px-5 font-semibold text-[#193c35] hover:bg-[#c9d95b]" data-testid="button-save-payment">
                      {savingPayment ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <ArrowRight className="mr-2 h-4 w-4" />}
                      {paymentSaveLabel()}
                    </Button>
                  </div>
                </div>
                );
              })()}

              {(() => {
                if (step !== 4) return null;
                return (
                <div className="rise flex flex-1 flex-col">
                  <p className="mb-6 max-w-xl text-sm leading-6 text-[#6d7c74]">Add your business website to finish your public showroom setup. We&apos;ll save it to your organization, then give you a link and embed code.</p>
                  <Field label="Business website" htmlFor="onb-website" hint="Optional. Paste your homepage URL, including https://.">
                    <div className="relative">
                      <Globe className="absolute left-3 top-3.5 h-4 w-4 text-[#829087]" />
                      <Input id="onb-website" type="url" value={websiteUrl} onChange={(event) => setWebsiteUrl(event.target.value)} placeholder="https://yourstonecompany.com" className="h-12 rounded-xl border-[#d9ddd4] bg-white pl-10" data-testid="input-onboarding-website" />
                    </div>
                  </Field>
                  <div className="mt-5">
                    <Field
                      label="Your Google Tag / Pixel ID"
                      htmlFor="onb-google-tag"
                      hint="Optional. Under our Own Your Data policy, etch never places its own tracking pixel on your public showroom. Paste your own GTM-..., G-..., or AW-... ID so your showroom traffic flows directly to your Google account."
                    >
                      <Input
                        id="onb-google-tag"
                        value={googleTagId}
                        onChange={(event) => setGoogleTagId(event.target.value)}
                        placeholder="GTM-XXXXXXX or G-XXXXXXXXXX"
                        className="h-12 rounded-xl border-[#d9ddd4] bg-white font-mono text-sm uppercase"
                        data-testid="input-onboarding-google-tag"
                      />
                    </Field>
                  </div>
                  <div className="mt-7 rounded-2xl border border-[#dce2d7] bg-[#f4f6ef] p-4 sm:p-5">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#354c44]"><Globe className="h-4 w-4 text-[#678175]" />Add etch to your site</div>
                    <p className="mt-2 text-xs leading-5 text-[#75847c]">Your public page is <span className="font-mono text-[#4f695d]">/showroom/{createdOrg?.slug || slug || "your-company"}</span>. Use the embed version with <span className="font-mono text-[#4f695d">?embed=1</span>.</p>
                    <div className="mt-4 grid gap-2 sm:grid-cols-2">
                      {[
                        {
                          platform: "Squarespace",
                          instruction: "Edit the page → Add Block → Code. Paste the iframe, apply, then save.",
                          help: "https://support.squarespace.com/hc/en-us/articles/206543167-Add-custom-code-to-a-page-with-code-blocks",
                        },
                        {
                          platform: "Wix",
                          instruction: "Add Elements → Embed Code → Popular Embeds → Embed HTML. Paste, update, and resize.",
                          help: "https://support.wix.com/en/article/wix-editor-embedding-a-site-or-a-widget",
                        },
                        {
                          platform: "Shopify",
                          instruction: "Online Store → Pages → edit a page → Edit code. Paste the iframe in Content and save.",
                          help: "https://help.shopify.com/en/manual/online-store/add-edit-pages",
                        },
                        {
                          platform: "WooCommerce",
                          instruction: "Edit a WordPress page → add a Custom HTML block → paste the iframe and update.",
                          help: "https://wordpress.com/support/wordpress-editor/blocks/custom-html-block/",
                        },
                      ].map(({ platform, instruction, help }) => (
                        <div key={platform} className="rounded-xl border border-[#e4e8df] bg-white p-3">
                          <p className="text-xs font-semibold text-[#435a51]">{platform}</p>
                          <p className="mt-1 text-[11px] leading-4 text-[#7b8981]">{instruction}</p>
                          <a href={help} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-[10px] font-semibold text-[#55766a] underline decoration-[#b3c3b6] underline-offset-4" data-testid={`link-showroom-help-${platform.toLowerCase()}`}>
                            Platform help <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                      ))}
                    </div>
                    <p className="mt-3 text-[11px] leading-5 text-[#75847c]">
                      You can also add a regular link to the public showroom. Some themes limit embedded HTML.
                    </p>
                    <div className="mt-4 space-y-3">
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Input
                          readOnly
                          value={publicUrl}
                          aria-label="Public showroom URL"
                          className="h-10 min-w-0 rounded-lg border-[#d9ddd4] bg-white font-mono text-xs"
                          data-testid="input-onboarding-showroom-url"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          className="h-10 shrink-0 rounded-lg border-[#d9ddd4]"
                          onClick={() => void copyValue(publicUrl, "url")}
                          data-testid="button-copy-showroom-url"
                        >
                          {copied === "url" ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
                          {copied === "url" ? "Copied" : "Copy link"}
                        </Button>
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <textarea
                          readOnly
                          value={embedCode}
                          aria-label="Showroom embed code"
                          rows={3}
                          className="min-w-0 flex-1 resize-y rounded-lg border border-[#d9ddd4] bg-white px-3 py-2 font-mono text-[10px] leading-4 text-[#718078]"
                          data-testid="textarea-onboarding-showroom-embed"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          className="h-10 shrink-0 rounded-lg border-[#d9ddd4]"
                          onClick={() => void copyValue(embedCode, "embed")}
                          data-testid="button-copy-showroom-embed"
                        >
                          {copied === "embed" ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
                          {copied === "embed" ? "Copied" : "Copy embed"}
                        </Button>
                      </div>
                    </div>
                  </div>
                  <div className="mt-auto flex flex-col-reverse gap-3 border-t border-[#e8e8df] pt-5 sm:flex-row sm:items-center sm:justify-between">
                    <Button type="button" variant="ghost" className="h-10 rounded-xl text-[#75847c]" disabled={savingWebsite} onClick={() => void saveWebsite()} data-testid="button-skip-website"><SkipForward className="mr-2 h-4 w-4" />Skip for now</Button>
                    <Button type="button" disabled={savingWebsite} onClick={() => void saveWebsite()} className="h-11 rounded-xl bg-[#d5e36c] px-5 font-semibold text-[#193c35] hover:bg-[#c9d95b]" data-testid="button-save-website">
                      {savingWebsite ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <ArrowRight className="mr-2 h-4 w-4" />}
                      {savingWebsite ? "Saving…" : "Save & see your showroom"}
                    </Button>
                  </div>
                </div>
                );
              })()}

              {(() => {
                if (step !== 5) return null;
                return (
                <div className="rise flex flex-1 flex-col">
                  <div className="mb-5 flex items-center gap-3 rounded-2xl border border-[#d8e2cb] bg-[#f0f5e7] p-4">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#d5e36c] text-[#345445]"><Check className="h-5 w-5" /></span>
                    <div>
                      <p className="text-sm font-semibold text-[#354c44]">{createdOrg?.name || companyName} is ready</p>
                      <p className="mt-0.5 text-xs text-[#748379]">Your 30-day etch trial is underway.</p>
                    </div>
                  </div>
                  <div className="space-y-3">
                    <div className="rounded-2xl border border-[#e2e4da] bg-white p-4">
                      <p className="mb-2 flex items-center gap-2 text-xs font-semibold text-[#435a51]"><Globe className="h-4 w-4 text-[#678175]" />Public showroom</p>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Input readOnly value={publicUrl} aria-label="Public showroom URL" className="h-10 min-w-0 rounded-lg border-[#e1e5dc] bg-[#fafbf8] font-mono text-xs text-[#5f7067]" data-testid="input-public-showroom-url" />
                        <Button type="button" variant="outline" className="h-10 shrink-0 rounded-lg border-[#d9ddd4]" onClick={() => void copyValue(publicUrl, "url")} data-testid="button-copy-public-url">
                          {copied === "url" ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}{copied === "url" ? "Copied" : "Copy link"}
                        </Button>
                      </div>
                      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                        <Input readOnly value={embedCode} aria-label="Showroom embed code" className="h-10 min-w-0 rounded-lg border-[#e1e5dc] bg-[#fafbf8] font-mono text-[10px] text-[#718078]" data-testid="input-showroom-embed-code" />
                        <Button type="button" variant="outline" className="h-10 shrink-0 rounded-lg border-[#d9ddd4]" onClick={() => void copyValue(embedCode, "embed")} data-testid="button-copy-embed">
                          {copied === "embed" ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}{copied === "embed" ? "Copied" : "Copy embed"}
                        </Button>
                      </div>
                      <a href={publicUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[#55766a] underline decoration-[#b3c3b6] underline-offset-4 hover:text-[#315447]" data-testid="link-public-showroom">
                        Preview public page <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="flex items-start gap-3 rounded-2xl border border-[#e2e4da] bg-white p-4">
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#f0f4df] text-[#678175]"><Warehouse className="h-4 w-4" /></span>
                        <div><p className="text-sm font-semibold text-[#435a51]">Warehouse setup</p><p className="mt-1 text-xs leading-5 text-[#829087]">{warehouses.length} {warehouses.length === 1 ? "warehouse" : "warehouses"} configured. Adjust zones and locations any time.</p></div>
                      </div>
                      <div className="flex items-start gap-3 rounded-2xl border border-[#e2e4da] bg-white p-4">
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#f8eee8] text-[#b67455]"><PackageOpen className="h-4 w-4" /></span>
                        <div>
                          <p className="text-sm font-semibold text-[#435a51]">Inventory</p>
                          <p className="mt-1 text-xs leading-5 text-[#829087]">{seedResult ? `${seedResult.seededSlabs} slabs · ${seedResult.seededBundles} bundles added` : "Add slabs, bundles, and supplier arrivals whenever you’re ready."}</p>
                        </div>
                      </div>
                    </div>
                    {paymentConnected && <p className="flex items-center gap-2 px-1 text-xs text-[#6e8075]"><CheckCircle2 className="h-4 w-4 text-[#71926f]" />Payments connected: {paymentConnected}</p>}
                  </div>
                  <div className="mt-auto grid gap-3 border-t border-[#e8e8df] pt-5 sm:grid-cols-2">
                    <Button type="button" variant="outline" disabled={launching} onClick={() => void finishOnboarding("/warehouse")} className="h-12 rounded-xl border-[#d9ddd4] bg-white font-semibold text-[#354c44] transition duration-200 hover:-translate-y-0.5 hover:border-[#aebdb1]" data-testid="button-launch-warehouse">
                      {launching ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <Warehouse className="mr-2 h-4 w-4 text-[#6f887a]" />} Open warehouse
                    </Button>
                    <Button type="button" disabled={launching} onClick={() => void finishOnboarding("/inventory")} className="h-12 rounded-xl bg-[#d5e36c] font-semibold text-[#193c35] shadow-sm transition duration-200 hover:-translate-y-0.5 hover:bg-[#c9d95b]" data-testid="button-launch-inventory">
                      <LayoutDashboard className="mr-2 h-4 w-4" /> Go to inventory <ArrowRight className="ml-2 h-4 w-4" />
                    </Button>
                  </div>
                </div>
                );
              })()}
            </>
          ); })()}
        </section>
      </div>
    </main>
  );
}
