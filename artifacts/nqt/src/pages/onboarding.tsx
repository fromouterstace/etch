import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@workspace/replit-auth-web";
import {
  Building2,
  Warehouse,
  Store,
  Loader2,
  LogOut,
  LogIn,
  ArrowRight,
  Plus,
  Trash2,
  Globe,
  Sparkles,
  CreditCard,
  CheckCircle2,
  ShieldCheck,
  SkipForward,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

type FacilityDraft = {
  name: string;
  code: string;
  zoneCount: string;
};

type AuditedItemDraft = {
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

type WizardStep = 1 | 2 | 3 | 4;

function siteKeyFor(whId: 1 | 2, idx: number, total: number): string {
  return total === 1 ? String(whId) : `${whId}${String.fromCharCode(65 + idx)}`;
}

const ONBOARDING_DRAFT_KEY = "etch_onboarding_draft_v1";
const MAX_ONBOARDING_IMPORT_BYTES = 100 * 1024 * 1024;

export default function OnboardingPage() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const auth = useAuth();

  const [step, setStep] = useState<WizardStep>(1);
  const [providers, setProviders] = useState<{ google: boolean; microsoft: boolean }>({
    google: false,
    microsoft: false,
  });

  // Step 1: Organization & Facilities (persisted in sessionStorage across OAuth return)
  const [companyName, setCompanyName] = useState("");
  const [slug, setSlug] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [warehouses, setWarehouses] = useState<FacilityDraft[]>([
    { name: "Port & Staging Warehouse", code: "WH1", zoneCount: "10" },
  ]);
  const [storefronts, setStorefronts] = useState<FacilityDraft[]>([
    { name: "Main Retail Storefront", code: "SHW", zoneCount: "10" },
  ]);
  const [creatingOrg, setCreatingOrg] = useState(false);
  const [createdOrg, setCreatedOrg] = useState<{ name: string; slug: string } | null>(null);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(ONBOARDING_DRAFT_KEY);
      if (saved) {
        const draft = JSON.parse(saved) as {
          companyName?: string;
          slug?: string;
          websiteUrl?: string;
          warehouses?: FacilityDraft[];
          storefronts?: FacilityDraft[];
        };
        if (draft.companyName) setCompanyName(draft.companyName);
        if (draft.slug) setSlug(draft.slug);
        if (draft.websiteUrl) setWebsiteUrl(draft.websiteUrl);
        if (Array.isArray(draft.warehouses) && draft.warehouses.length > 0) setWarehouses(draft.warehouses);
        if (Array.isArray(draft.storefronts) && draft.storefronts.length > 0) setStorefronts(draft.storefronts);
      }
    } catch {
      // ignore storage errors
    }
    fetch(apiUrl("/api/auth/providers"))
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { google?: boolean; microsoft?: boolean } | null) => {
        if (d) setProviders({ google: Boolean(d.google), microsoft: Boolean(d.microsoft) });
      })
      .catch(() => {});
  }, []);

  const persistDraft = () => {
    try {
      sessionStorage.setItem(
        ONBOARDING_DRAFT_KEY,
        JSON.stringify({ companyName, slug, websiteUrl, warehouses, storefronts }),
      );
    } catch {
      // ignore
    }
  };

  const triggerSocialSignIn = (provider: "google" | "microsoft") => {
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

  // Step 2: Public Inventory Audit with Claude -> Seed into Den 2.0.2
  const [hasPublicInventory, setHasPublicInventory] = useState<"unknown" | "yes" | "no">("unknown");
  const [inventoryUrl, setInventoryUrl] = useState("");
  const [inventoryContent, setInventoryContent] = useState("");
  const [inventorySourceName, setInventorySourceName] = useState("");
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [auditSummary, setAuditSummary] = useState<string | null>(null);
  const [auditedItems, setAuditedItems] = useState<AuditedItemDraft[]>([]);
  const [seeding, setSeeding] = useState(false);
  const [seedResult, setSeedResult] = useState<{
    seededSlabs: number;
    seededBundles: number;
    denCode: string;
  } | null>(null);

  // Step 3: Payment Processor Setup (Optional)
  const [paymentProvider, setPaymentProvider] = useState<"stripe" | "square" | "manual_cash">("stripe");
  const [paymentMode, setPaymentMode] = useState<"sandbox" | "live">("sandbox");
  const [stripeSecretKey, setStripeSecretKey] = useState("");
  const [stripeWebhookSecret, setStripeWebhookSecret] = useState("");
  const [squareAccessToken, setSquareAccessToken] = useState("");
  const [squareLocationId, setSquareLocationId] = useState("");
  const [savingPayment, setSavingPayment] = useState(false);
  const [paymentConnected, setPaymentConnected] = useState<string | null>(null);

  const addWarehouseDraft = () => {
    const nextLetter = String.fromCharCode(65 + warehouses.length);
    setWarehouses((prev) => [
      ...prev,
      { name: `Warehouse 1${nextLetter}`, code: `WH${nextLetter}`, zoneCount: "10" },
    ]);
  };

  const addStorefrontDraft = () => {
    const nextLetter = String.fromCharCode(65 + storefronts.length);
    setStorefronts((prev) => [
      ...prev,
      { name: `Retail Storefront 2${nextLetter}`, code: `ST${nextLetter}`, zoneCount: "10" },
    ]);
  };

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyName.trim()) return;
    setCreatingOrg(true);
    try {
      const res = await fetch(apiUrl("/api/onboarding/organization"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          companyName: companyName.trim(),
          slug: slug.trim() || undefined,
          websiteUrl: websiteUrl.trim() || undefined,
          warehouses: warehouses.map((w) => ({
            name: w.name.trim(),
            code: w.code.trim().toUpperCase(),
            zoneCount: Number(w.zoneCount) || 10,
          })),
          storefronts: storefronts.map((s) => ({
            name: s.name.trim(),
            code: s.code.trim().toUpperCase(),
            zoneCount: Number(s.zoneCount) || 10,
          })),
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        organization?: { name: string; slug: string };
      };
      if (!res.ok) throw new Error(json.error || `Could not create organization (HTTP ${res.status})`);
      setCreatedOrg(json.organization ?? { name: companyName.trim(), slug: slug.trim() });
      if (websiteUrl.trim() && !inventoryUrl.trim()) {
        setInventoryUrl(websiteUrl.trim());
      }
      try {
        sessionStorage.removeItem(ONBOARDING_DRAFT_KEY);
      } catch {
        // ignore
      }
      await qc.invalidateQueries();
      toast({
        title: "30-day free trial started",
        description: `Workspace created for ${json.organization?.name ?? companyName}.`,
      });
      setStep(2);
    } catch (err) {
      toast({ title: "Setup failed", description: errMsg(err), variant: "destructive" });
    } finally {
      setCreatingOrg(false);
    }
  };

  const handleAuditPublicInventory = async () => {
    if (!inventoryUrl.trim() && !inventoryContent.trim()) return;
    if (inventoryContent && new Blob([inventoryContent]).size > MAX_ONBOARDING_IMPORT_BYTES) {
      setAuditError("Inventory imports can be up to 100 MB.");
      return;
    }
    setAuditing(true);
    setAuditError(null);
    setAuditSummary(null);
    setAuditedItems([]);
    try {
      const res = await fetch(apiUrl("/api/onboarding/audit-public-inventory"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          url: inventoryUrl.trim() || undefined,
          content: inventoryContent.trim() || undefined,
          sourceName: inventorySourceName.trim() || undefined,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        summary?: string;
        items?: AuditedItemDraft[];
      };
      if (!res.ok) {
        const message = json.error || `Audit failed (HTTP ${res.status})`;
        setAuditError(message);
        throw new Error(message);
      }
      setAuditSummary(json.summary ?? "Audit complete.");
      setAuditedItems(json.items ?? []);
      setAuditError(null);
      toast({
        title: "Claude finished auditing your public inventory",
        description: `Found ${json.items?.length ?? 0} stone item(s). Review and approve to seed into Den 2.0.2.`,
      });
    } catch (err) {
      if (!auditError) setAuditError(errMsg(err));
      toast({ title: "Could not audit inventory source", description: errMsg(err), variant: "destructive" });
    } finally {
      setAuditing(false);
    }
  };

  const handleInventoryExport = async (file?: File) => {
    if (!file) return;
    if (file.size > MAX_ONBOARDING_IMPORT_BYTES) {
      setAuditError("Inventory imports can be up to 100 MB.");
      return;
    }
    try {
      const text = await file.text();
      setInventoryContent(text);
      setInventorySourceName(file.name);
      setAuditError(null);
      toast({
        title: "Inventory export ready",
        description: `${file.name} is ready for Claude to audit.`,
      });
    } catch {
      setAuditError("Could not read that file. Please choose a CSV or text export.");
    }
  };

  const updateAuditedItem = (idx: number, patch: Partial<AuditedItemDraft>) => {
    setAuditedItems((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  };

  const handleApproveAndSeed = async () => {
    if (auditedItems.length === 0) return;
    setSeeding(true);
    try {
      const res = await fetch(apiUrl("/api/onboarding/seed-inventory"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceUrl: inventoryUrl.trim() || undefined,
          items: auditedItems,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        seededSlabs?: number;
        seededBundles?: number;
        denCode?: string;
      };
      if (!res.ok) throw new Error(json.error || `Could not seed inventory (HTTP ${res.status})`);
      setSeedResult({
        seededSlabs: json.seededSlabs ?? 0,
        seededBundles: json.seededBundles ?? 0,
        denCode: json.denCode ?? "2.0.2",
      });
      await qc.invalidateQueries();
      toast({
        title: "Inventory seeded into Den 2.0.2",
        description: `${json.seededSlabs ?? 0} slab(s) across ${json.seededBundles ?? 0} bundle(s) are ready in Den 2.0.2.`,
      });
      setStep(3);
    } catch (err) {
      toast({ title: "Seeding failed", description: errMsg(err), variant: "destructive" });
    } finally {
      setSeeding(false);
    }
  };

  const handleSavePaymentProcessor = async () => {
    setSavingPayment(true);
    try {
      const credentials: Record<string, string> = {};
      if (paymentProvider === "stripe") {
        if (!stripeSecretKey.trim()) {
          throw new Error("Enter your Stripe Secret Key (or click Skip for now).");
        }
        credentials.secretKey = stripeSecretKey.trim();
        if (stripeWebhookSecret.trim()) {
          credentials.webhookSecret = stripeWebhookSecret.trim();
        }
      } else if (paymentProvider === "square") {
        if (!squareAccessToken.trim() || !squareLocationId.trim()) {
          throw new Error("Enter your Square Access Token and Location ID (or click Skip for now).");
        }
        credentials.accessToken = squareAccessToken.trim();
        credentials.locationId = squareLocationId.trim();
      }

      const res = await fetch(apiUrl("/api/settings/payment-provider"), {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          provider: paymentProvider,
          mode: paymentMode,
          credentials,
          accountId: paymentProvider === "square" ? squareLocationId.trim() : undefined,
          enabled: true,
        }),
      });
      const json = (await res.json()) as { error?: string; config?: { displayName?: string } };
      if (!res.ok) throw new Error(json.error || `Could not save payment processor (HTTP ${res.status})`);
      setPaymentConnected(json.config?.displayName ?? paymentProvider);
      toast({
        title: "Payment processor connected",
        description: `${json.config?.displayName ?? paymentProvider} (${paymentMode}) is encrypted and active.`,
      });
      setStep(4);
    } catch (err) {
      toast({ title: "Payment setup failed", description: errMsg(err), variant: "destructive" });
    } finally {
      setSavingPayment(false);
    }
  };

  const stepLabels = [
    { num: 1 as const, label: "Workspace & Sites" },
    { num: 2 as const, label: "Public Inventory Audit" },
    { num: 3 as const, label: "Payment Processor" },
    { num: 4 as const, label: "Launch" },
  ];

  const totalPendingSlabs = auditedItems.reduce((sum, i) => sum + Math.max(1, Number(i.slabCount) || 1), 0);

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-4xl rounded-xl border border-border bg-card p-6 sm:p-8 space-y-6 shadow-sm">
        {/* Top bar */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-primary font-semibold">
              <span>etch · 30-Day Free Trial</span>
              <span className="rounded-full bg-primary/10 border border-primary/20 px-2 py-0.5 text-[10px]">
                1 Seat Included
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight mt-1.5">
              {step === 1 && "Create your organization & sites"}
              {step === 2 && "Audit your public inventory with Claude"}
              {step === 3 && "Connect your payment processor"}
              {step === 4 && "Your etch workspace is ready"}
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              {step === 1 && "Start your 30-day, 1-seat free trial with your company profile, warehouses, and retail storefronts."}
              {step === 2 && "Share a public inventory URL so Claude can audit your stones and seed approved slabs into Den 2.0.2."}
              {step === 3 && "Connect Stripe or Square to collect invoice payments online, or skip and configure it later in Settings."}
              {step === 4 && "Everything is configured. Jump straight into your Interactive Warehouse Grid or Inventory."}
            </p>
          </div>
          {auth.isAuthenticated ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                window.location.href = apiUrl("/api/logout");
              }}
            >
              <LogOut className="w-3.5 h-3.5 mr-1.5" />
              Sign Out
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                window.location.href = apiUrl("/login");
              }}
            >
              <LogIn className="w-3.5 h-3.5 mr-1.5" />
              Existing Account? Log In
            </Button>
          )}
        </div>

        {/* Stepper */}
        <div className="grid grid-cols-4 gap-2 pt-1">
          {stepLabels.map((s) => (
            <div
              key={s.num}
              className={cn(
                "rounded-md border px-3 py-2 text-xs flex items-center gap-2 transition-colors",
                step === s.num
                  ? "border-primary bg-primary/10 text-foreground font-semibold"
                  : step > s.num
                    ? "border-emerald-300 bg-emerald-50/70 text-emerald-900"
                    : "border-border bg-secondary/30 text-muted-foreground",
              )}
            >
              <span className="font-mono text-[11px]">{step > s.num ? "✓" : s.num}</span>
              <span className="truncate">{s.label}</span>
            </div>
          ))}
        </div>

        {/* STEP 1: Organization & Facilities */}
        {step === 1 && (
          <form onSubmit={(e) => void handleCreateOrg(e)} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="onb-company" className="text-xs font-medium flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-muted-foreground" />
                  Company Name
                </Label>
                <Input
                  id="onb-company"
                  required
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="Austin Natural Stone"
                  data-testid="input-onboarding-company-name"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="onb-slug" className="text-xs font-medium">
                  Showroom URL Slug (optional)
                </Label>
                <Input
                  id="onb-slug"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="austin-stone"
                  className="font-mono text-xs"
                  data-testid="input-onboarding-slug"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="onb-website" className="text-xs font-medium">
                Company Website (optional)
              </Label>
              <Input
                id="onb-website"
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                placeholder="https://austinnaturalstone.com"
                className="font-mono text-xs"
              />
            </div>

            <div className="space-y-3 pt-2 border-t border-border">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Warehouses &amp; Retail Storefronts
                </div>
                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={addWarehouseDraft} data-testid="button-onb-add-warehouse">
                    <Plus className="w-3.5 h-3.5" />
                    Add Warehouse
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={addStorefrontDraft} data-testid="button-onb-add-storefront">
                    <Plus className="w-3.5 h-3.5" />
                    Add Retail Storefront
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {warehouses.map((w, idx) => {
                  const key = siteKeyFor(1, idx, warehouses.length);
                  return (
                    <div key={`wh-${idx}`} className="rounded-md border border-border bg-secondary/20 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs font-semibold flex items-center gap-1.5">
                          <Warehouse className="w-3.5 h-3.5 text-primary" />
                          Site {key} · Warehouse (Bundles)
                        </div>
                        {warehouses.length > 1 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-6 px-2 text-xs text-muted-foreground hover:text-destructive"
                            onClick={() => setWarehouses((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            <Trash2 className="w-3 h-3" />
                          </Button>
                        )}
                      </div>
                      <Input
                        value={w.name}
                        onChange={(e) =>
                          setWarehouses((prev) => prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r)))
                        }
                        placeholder="Warehouse Name"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <Label className="text-[11px] text-muted-foreground">Code (2-6 chars)</Label>
                          <Input
                            value={w.code}
                            onChange={(e) =>
                              setWarehouses((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, code: e.target.value.toUpperCase() } : r)),
                              )
                            }
                            maxLength={6}
                            className="font-mono uppercase"
                          />
                        </div>
                        <div>
                          <Label className="text-[11px] text-muted-foreground">Zones (1-20)</Label>
                          <Input
                            type="number"
                            min={1}
                            max={20}
                            value={w.zoneCount}
                            onChange={(e) =>
                              setWarehouses((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, zoneCount: e.target.value } : r)),
                              )
                            }
                            className="font-mono"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}

                {storefronts.map((s, idx) => {
                  const key = siteKeyFor(2, idx, storefronts.length);
                  return (
                    <div key={`st-${idx}`} className="rounded-md border border-border bg-secondary/20 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs font-semibold flex items-center gap-1.5">
                          <Store className="w-3.5 h-3.5 text-primary" />
                          Site {key} · Retail Storefront (Slabs)
                        </div>
                        {storefronts.length > 1 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-6 px-2 text-xs text-muted-foreground hover:text-destructive"
                            onClick={() => setStorefronts((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            <Trash2 className="w-3 h-3" />
                          </Button>
                        )}
                      </div>
                      <Input
                        value={s.name}
                        onChange={(e) =>
                          setStorefronts((prev) => prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r)))
                        }
                        placeholder="Retail Storefront Name"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <Label className="text-[11px] text-muted-foreground">Code (2-6 chars)</Label>
                          <Input
                            value={s.code}
                            onChange={(e) =>
                              setStorefronts((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, code: e.target.value.toUpperCase() } : r)),
                              )
                            }
                            maxLength={6}
                            className="font-mono uppercase"
                          />
                        </div>
                        <div>
                          <Label className="text-[11px] text-muted-foreground">Zones (1-20)</Label>
                          <Input
                            type="number"
                            min={1}
                            max={20}
                            value={s.zoneCount}
                            onChange={(e) =>
                              setStorefronts((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, zoneCount: e.target.value } : r)),
                              )
                            }
                            className="font-mono"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {!auth.isLoading && !auth.isAuthenticated ? (
              <div className="rounded-lg border border-primary/25 bg-primary/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-foreground">
                    Verify your owner account to activate your 30-day free trial
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Your company &amp; site details above are saved automatically and will be ready when you return.
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {providers.google && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => triggerSocialSignIn("google")}
                      data-testid="button-onb-signin-google"
                    >
                      Continue with Google
                    </Button>
                  )}
                  {providers.microsoft && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => triggerSocialSignIn("microsoft")}
                      data-testid="button-onb-signin-microsoft"
                    >
                      Continue with Microsoft
                    </Button>
                  )}
                  {!providers.google && !providers.microsoft && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        persistDraft();
                        window.location.href = apiUrl("/login?returnTo=%2Fonboarding");
                      }}
                    >
                      Sign In to Continue
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex justify-end pt-2">
                <Button
                  type="submit"
                  disabled={creatingOrg || !companyName.trim()}
                  data-testid="button-create-organization"
                >
                  {creatingOrg ? (
                    <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                  ) : (
                    <ArrowRight className="w-4 h-4 mr-1.5" />
                  )}
                  {creatingOrg ? "Creating workspace…" : "Start 30-Day Trial & Continue"}
                </Button>
              </div>
            )}
          </form>
        )}

        {/* STEP 2: Public Inventory Audit with Claude -> Den 2.0.2 */}
        {step === 2 && (
          <div className="space-y-5">
            <div className="rounded-lg border border-border bg-secondary/20 p-4 space-y-3">
              <div className="text-sm font-semibold">Do you have a public inventory page today?</div>
              <p className="text-xs text-muted-foreground">
                If your website lists your live stone inventory, share the URL and Claude will audit it so you can approve and seed those slabs straight into <span className="font-mono font-semibold text-foreground">Den 2.0.2</span> (Hold-In).
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  data-testid="button-has-public-inventory-yes"
                  onClick={() => setHasPublicInventory("yes")}
                  className={cn(
                    "rounded-lg border p-4 text-left transition-all",
                    hasPublicInventory === "yes"
                      ? "border-primary bg-primary/10 ring-1 ring-primary/30"
                      : "border-border bg-background hover:bg-secondary/40",
                  )}
                >
                  <div className="font-semibold text-sm flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-primary" />
                    Yes — audit my public inventory URL
                  </div>
                  <div className="text-xs text-muted-foreground mt-1">
                    Claude extracts stone species, finishes, quantities, and dimensions for your review.
                  </div>
                </button>
                <button
                  type="button"
                  data-testid="button-has-public-inventory-no"
                  onClick={() => {
                    setHasPublicInventory("no");
                    setStep(3);
                  }}
                  className="rounded-lg border border-border bg-background hover:bg-secondary/40 p-4 text-left transition-all"
                >
                  <div className="font-semibold text-sm flex items-center gap-2">
                    <SkipForward className="w-4 h-4 text-muted-foreground" />
                    No — I&apos;ll add inventory later
                  </div>
                  <div className="text-xs text-muted-foreground mt-1">
                    Start with a clean yard and upload supplier invoices or packing lists anytime.
                  </div>
                </button>
              </div>
            </div>

            {hasPublicInventory === "yes" && (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Globe className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                    <Input
                      value={inventoryUrl}
                      onChange={(e) => {
                        setInventoryUrl(e.target.value);
                        setAuditSummary(null);
                        setAuditedItems([]);
                        setAuditError(null);
                      }}
                      placeholder="https://yourcompany.com/live-inventory"
                      className="pl-9 font-mono text-xs"
                      data-testid="input-onboarding-inventory-url"
                    />
                  </div>
                  <Button
                    type="button"
                    disabled={auditing || (!inventoryUrl.trim() && !inventoryContent.trim())}
                    onClick={() => void handleAuditPublicInventory()}
                    data-testid="button-audit-public-inventory"
                  >
                    {auditing ? (
                      <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                    ) : (
                      <Sparkles className="w-4 h-4 mr-1.5" />
                    )}
                    {auditing ? "Auditing with Claude…" : "Audit with Claude"}
                  </Button>
                </div>

                <div className="rounded-md border border-dashed border-border bg-secondary/20 p-4 space-y-3">
                  <div>
                    <div className="text-xs font-semibold">If the inventory site blocks access</div>
                    <p className="text-[11px] text-muted-foreground mt-1">
                      Some inventory platforms reject automated requests. Export the inventory as CSV or text from your site, then upload it here or paste the exported contents. Large exports up to 100 MB are split and audited automatically; you do not need to divide them. You can approve the results into Den 2.0.2.
                    </p>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="space-y-1 flex-1">
                      <Label htmlFor="onb-inventory-export" className="text-[11px]">Upload CSV or text export</Label>
                      <Input
                        id="onb-inventory-export"
                        type="file"
                        accept=".csv,.txt,.html,.json,text/csv,text/plain,text/html,application/json"
                        onChange={(e) => void handleInventoryExport(e.target.files?.[0])}
                        className="text-xs file:mr-3 file:rounded file:border-0 file:bg-secondary file:px-2 file:py-1"
                        data-testid="input-onboarding-inventory-export"
                      />
                    </div>
                    {inventorySourceName && (
                      <span className="text-[11px] text-muted-foreground">{inventorySourceName} loaded</span>
                    )}
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="onb-inventory-content" className="text-[11px]">
                      Or paste inventory page text / CSV
                    </Label>
                    <textarea
                      id="onb-inventory-content"
                      value={inventoryContent}
                      onChange={(e) => {
                        setInventoryContent(e.target.value);
                        setInventorySourceName("");
                        setAuditError(null);
                        setAuditSummary(null);
                        setAuditedItems([]);
                      }}
                      placeholder={"Material,Finish,Slab ID,Length,Width,Price\nTaj Mahal,Polished,TM-001,120,74,3200"}
                      rows={5}
                      className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs font-mono shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      data-testid="textarea-onboarding-inventory-content"
                    />
                    <div className="text-[10px] text-muted-foreground text-right">
                      {inventoryContent.length.toLocaleString()} characters · large imports are audited in sections
                    </div>
                  </div>
                </div>

                {auditError && (
                  <div
                    role="alert"
                    className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
                    data-testid="text-onboarding-audit-error"
                  >
                    {auditError}
                  </div>
                )}

                {auditSummary && (
                  <div className="rounded-md border border-primary/25 bg-primary/5 px-4 py-3 text-xs text-foreground">
                    <span className="font-semibold">Claude Audit Summary:</span> {auditSummary}
                  </div>
                )}

                {auditedItems.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs text-muted-foreground">
                        Review and edit defaults before approving. All{" "}
                        <span className="font-mono font-semibold text-foreground">{totalPendingSlabs} slab(s)</span> will
                        report in <span className="font-mono font-semibold text-foreground">Den 2.0.2</span> (Hold-In) until you assign physical showroom bays.
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setAuditedItems((prev) => [
                            ...prev,
                            {
                              stoneClassName: "Quartzite",
                              speciesName: "",
                              finishName: "Polished",
                              slabCount: 1,
                              lengthIn: 120,
                              widthIn: 72,
                              salesQuotePrice: null,
                              supplierName: "Onboarding Seed",
                              notes: "",
                            },
                          ])
                        }
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Row
                      </Button>
                    </div>

                    <div className="rounded-md border border-border overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-secondary/50 border-b border-border text-muted-foreground">
                          <tr>
                            <th className="p-2 text-left">Stone Class</th>
                            <th className="p-2 text-left">Species</th>
                            <th className="p-2 text-left">Finish</th>
                            <th className="p-2 text-right w-16">Slabs</th>
                            <th className="p-2 text-right w-20">L&quot;</th>
                            <th className="p-2 text-right w-20">W&quot;</th>
                            <th className="p-2 text-right w-24">Price $</th>
                            <th className="p-2 w-10"></th>
                          </tr>
                        </thead>
                        <tbody>
                          {auditedItems.map((item, idx) => (
                            <tr key={idx} className="border-b border-border/60 last:border-0">
                              <td className="p-1.5">
                                <Input
                                  value={item.stoneClassName}
                                  onChange={(e) => updateAuditedItem(idx, { stoneClassName: e.target.value })}
                                  className="h-8 text-xs"
                                />
                              </td>
                              <td className="p-1.5">
                                <Input
                                  value={item.speciesName}
                                  onChange={(e) => updateAuditedItem(idx, { speciesName: e.target.value })}
                                  className="h-8 text-xs"
                                  placeholder="Taj Mahal"
                                />
                              </td>
                              <td className="p-1.5">
                                <Input
                                  value={item.finishName}
                                  onChange={(e) => updateAuditedItem(idx, { finishName: e.target.value })}
                                  className="h-8 text-xs"
                                />
                              </td>
                              <td className="p-1.5">
                                <Input
                                  type="number"
                                  min={1}
                                  max={50}
                                  value={item.slabCount}
                                  onChange={(e) => updateAuditedItem(idx, { slabCount: Number(e.target.value) || 1 })}
                                  className="h-8 text-xs font-mono text-right"
                                />
                              </td>
                              <td className="p-1.5">
                                <Input
                                  type="number"
                                  min={12}
                                  max={240}
                                  value={item.lengthIn}
                                  onChange={(e) => updateAuditedItem(idx, { lengthIn: Number(e.target.value) || 120 })}
                                  className="h-8 text-xs font-mono text-right"
                                />
                              </td>
                              <td className="p-1.5">
                                <Input
                                  type="number"
                                  min={12}
                                  max={160}
                                  value={item.widthIn}
                                  onChange={(e) => updateAuditedItem(idx, { widthIn: Number(e.target.value) || 72 })}
                                  className="h-8 text-xs font-mono text-right"
                                />
                              </td>
                              <td className="p-1.5">
                                <Input
                                  type="number"
                                  min={0}
                                  value={item.salesQuotePrice ?? ""}
                                  placeholder="—"
                                  onChange={(e) =>
                                    updateAuditedItem(idx, {
                                      salesQuotePrice: e.target.value ? Number(e.target.value) : null,
                                    })
                                  }
                                  className="h-8 text-xs font-mono text-right"
                                />
                              </td>
                              <td className="p-1.5 text-center">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                                  onClick={() => setAuditedItems((prev) => prev.filter((_, i) => i !== idx))}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                      <Button type="button" variant="ghost" size="sm" onClick={() => setStep(3)}>
                        Skip seeding for now
                      </Button>
                      <Button
                        type="button"
                        disabled={seeding || auditedItems.every((i) => !i.speciesName.trim())}
                        onClick={() => void handleApproveAndSeed()}
                        data-testid="button-approve-seed-inventory"
                      >
                        {seeding ? (
                          <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4 mr-1.5" />
                        )}
                        {seeding
                          ? "Seeding into Den 2.0.2…"
                          : `Approve & Seed ${totalPendingSlabs} Slab(s) into Den 2.0.2`}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* STEP 3: Payment Processor Setup (Optional) */}
        {step === 3 && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                { id: "stripe" as const, title: "Stripe", desc: "Cards, ACH & hosted invoice links" },
                { id: "square" as const, title: "Square", desc: "In-showroom POS & online invoices" },
                { id: "manual_cash" as const, title: "Manual / Wire / Check", desc: "Record offline payments manually" },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPaymentProvider(p.id)}
                  data-testid={`button-select-processor-${p.id}`}
                  className={cn(
                    "rounded-lg border p-4 text-left transition-all",
                    paymentProvider === p.id
                      ? "border-primary bg-primary/10 ring-1 ring-primary/30"
                      : "border-border bg-secondary/20 hover:bg-secondary/40",
                  )}
                >
                  <div className="font-semibold text-sm flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-primary" />
                    {p.title}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1">{p.desc}</div>
                </button>
              ))}
            </div>

            {paymentProvider !== "manual_cash" && (
              <div className="rounded-lg border border-border bg-secondary/20 p-4 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-primary" />
                    Encrypted Tenant Credentials ({paymentProvider === "stripe" ? "Stripe" : "Square"})
                  </div>
                  <div className="flex items-center gap-1 rounded-md border border-border bg-background p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setPaymentMode("sandbox")}
                      className={cn(
                        "px-2.5 py-1 rounded-sm font-medium",
                        paymentMode === "sandbox" ? "bg-primary text-primary-foreground" : "text-muted-foreground",
                      )}
                    >
                      Sandbox
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaymentMode("live")}
                      className={cn(
                        "px-2.5 py-1 rounded-sm font-medium",
                        paymentMode === "live" ? "bg-primary text-primary-foreground" : "text-muted-foreground",
                      )}
                    >
                      Live
                    </button>
                  </div>
                </div>

                {paymentProvider === "stripe" ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs">Stripe Secret Key</Label>
                      <Input
                        type="password"
                        value={stripeSecretKey}
                        onChange={(e) => setStripeSecretKey(e.target.value)}
                        placeholder={paymentMode === "live" ? "sk_live_..." : "sk_test_..."}
                        className="font-mono text-xs"
                        data-testid="input-onb-stripe-secret"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Webhook Signing Secret (optional)</Label>
                      <Input
                        type="password"
                        value={stripeWebhookSecret}
                        onChange={(e) => setStripeWebhookSecret(e.target.value)}
                        placeholder="whsec_..."
                        className="font-mono text-xs"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs">Square Access Token</Label>
                      <Input
                        type="password"
                        value={squareAccessToken}
                        onChange={(e) => setSquareAccessToken(e.target.value)}
                        placeholder="EAAAl..."
                        className="font-mono text-xs"
                        data-testid="input-onb-square-token"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Square Location ID</Label>
                      <Input
                        value={squareLocationId}
                        onChange={(e) => setSquareLocationId(e.target.value)}
                        placeholder="L..."
                        className="font-mono text-xs"
                        data-testid="input-onb-square-location"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setStep(4)}
                data-testid="button-skip-payment-processor"
              >
                Skip for now (configure later in Settings)
              </Button>
              <Button
                type="button"
                disabled={savingPayment}
                onClick={() => void handleSavePaymentProcessor()}
                data-testid="button-save-onboarding-payment"
              >
                {savingPayment ? (
                  <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                ) : (
                  <CreditCard className="w-4 h-4 mr-1.5" />
                )}
                {savingPayment ? "Connecting…" : "Connect Payment Processor"}
              </Button>
            </div>
          </div>
        )}

        {/* STEP 4: Launch Summary */}
        {step === 4 && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-lg border border-border bg-secondary/20 p-4 space-y-1">
                <div className="text-[11px] uppercase tracking-wider text-muted-foreground">Trial Plan</div>
                <div className="font-semibold text-sm">{createdOrg?.name || companyName}</div>
                <div className="text-xs text-muted-foreground">30-Day Free Trial · 1 Seat Active</div>
              </div>
              <div className="rounded-lg border border-border bg-secondary/20 p-4 space-y-1">
                <div className="text-[11px] uppercase tracking-wider text-muted-foreground">Inventory Seed</div>
                <div className="font-semibold text-sm">
                  {seedResult
                    ? `${seedResult.seededSlabs} slab(s) in Den ${seedResult.denCode}`
                    : "Empty yard (ready for invoices)"}
                </div>
                <div className="text-xs text-muted-foreground">
                  {seedResult
                    ? "Assign physical bays from Den 2.0.2 to publish live."
                    : "Upload supplier invoices or packing lists anytime."}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-secondary/20 p-4 space-y-1">
                <div className="text-[11px] uppercase tracking-wider text-muted-foreground">Payment Processor</div>
                <div className="font-semibold text-sm">{paymentConnected ?? "Not connected yet"}</div>
                <div className="text-xs text-muted-foreground">
                  {paymentConnected ? "Encrypted & ready for invoicing" : "Connect anytime under Settings"}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button
                variant="outline"
                onClick={() => {
                  window.location.href = apiUrl("/inventory");
                }}
              >
                Open Inventory
              </Button>
              <Button
                data-testid="button-launch-workspace"
                onClick={() => {
                  window.location.href = apiUrl(seedResult ? "/warehouse" : "/inventory");
                }}
              >
                <ArrowRight className="w-4 h-4 mr-1.5" />
                {seedResult ? "Open Warehouse Grid (Den 2.0.2)" : "Launch Workspace"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
