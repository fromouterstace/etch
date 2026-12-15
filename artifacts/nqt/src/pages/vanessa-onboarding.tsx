import { useEffect, useMemo, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  getGetOnboardingAssistantStateQueryKey,
  getSearchOnboardingAddressesQueryKey,
  useGetOnboardingAssistantState,
  useAutoDistributeOnboardingInventory,
  useListOnboardingAssistantRoles,
  useSearchOnboardingAddresses,
  useSendOnboardingAssistantMessage,
  useUpdateOnboardingAssistantState,
  type OnboardingAssistantData,
  type OnboardingAssistantStep,
} from "@workspace/api-client-react";
import {
  ArrowLeft, ArrowRight, Check, CheckCircle2, Clipboard, FileSpreadsheet, Headphones,
  LoaderCircle, PackageCheck, Pause, Play, ShieldCheck, Store, Upload, Warehouse,
} from "lucide-react";
import { useOperator } from "@/lib/operator";
import { cn } from "@/lib/utils";
import { VanessaAssistant } from "@/components/vanessa-assistant";

const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const apiUrl = (path: string) => `${API_BASE}${path}`;
const stages = ["intro", "payments", "warehouse", "inventory", "review", "distribution", "showroom", "terms"] as const;
type Step = (typeof stages)[number];
const stepLabels: Record<Step, string> = {
  intro: "Your company", payments: "Payment processing", warehouse: "Interactive warehouse", inventory: "Inventory source", review: "Review import", distribution: "Distribution", showroom: "Showroom", terms: "Ownership & policies",
};
const prompts: Record<Step, string> = {
  intro: "Welcome to etch. I’ll help set up your stone operations, one clear step at a time. What should we call your company?",
  payments: "Payment connections stay in secure Settings, never in our conversation. Would you like to connect a processor now, or return to it later?",
  warehouse: "Let’s name the places your team actually works; I’ll use those names throughout. What should we call your primary warehouse?",
  inventory: "Your inventory stays yours, and we only review it after you give consent. Would you like to share a file or a public inventory link?",
  review: "I’ve prepared a careful first pass from the source you shared. Would you like to review these rows before anything is imported?",
  distribution: "Inventory movement follows a clear operational sequence, using your facility names rather than Den coordinates. Which locations should receive the starting inventory?",
  showroom: "Your showroom link stays here in your workspace, ready for you to copy when you choose. How would you like visitors to see prices?",
  terms: "Your company owns its inventory data, and you can review the policies before accepting. Are you ready to accept the Terms of Use, GDPR, CCPA, and Own Your Data?",
};
const policyRows = [
  ["terms_of_use", "Terms of Use", "/tou"],
  ["gdpr", "GDPR data notice", "/own-your-data"],
  ["ccpa", "CCPA", "/ccpa"],
  ["own_your_data", "Own Your Data", "/own-your-data"],
] as const;
const lifecycleRows = [
  ["In", "Stone arrives and gets accepted."],
  ["Delta", "Check what arrived against what was expected."],
  ["Hold-in", "Staged and waiting for a spot."],
  ["Location", "Stored in a bay and slot, and available."],
  ["Hold-out", "Set aside for an order or quote."],
  ["Out", "Cleared to leave or be sold."],
  ["Onward", "On its way to the next site, or in payment."],
] as const;

type InventoryRow = {
  stoneClassName: string; speciesName: string; finishName: string; slabCount: number;
  lengthIn: number; widthIn: number; salesQuotePrice: number | null; supplierName: string; notes: string;
  facilityWhId?: 1 | 2; bundleCode?: string; blockCode?: string; imageUrls?: string[];
  slabDetails?: Array<{ slabNo?: string; blockCode?: string; bundleCode?: string; lengthIn: number; widthIn: number; imageUrl?: string | null }>;
};
type AuditReply = { summary?: string; items?: InventoryRow[] };

function Button({ children, onClick, disabled, kind = "primary", type = "button" }: { children: ReactNode; onClick?: () => void; disabled?: boolean; kind?: "primary" | "quiet"; type?: "button" | "submit" }) {
  return <button type={type} onClick={onClick} disabled={disabled} className={cn("inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold transition-transform disabled:cursor-not-allowed disabled:opacity-45", kind === "primary" ? "bg-[#25483e] text-[#f6f1e7] hover:-translate-y-0.5 hover:bg-[#1b3a31]" : "border border-[#d8cebc] bg-[#fffdf8] text-[#42574d] hover:bg-[#eee9df]")}>{children}</button>;
}
function Input({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return <label className="block space-y-1.5"><span className="text-xs font-semibold text-[#526256]">{label}</span><input {...props} className={cn("h-12 w-full rounded-xl border border-[#d9d1c3] bg-[#fffdf9] px-3.5 text-sm text-[#263c33] outline-none placeholder:text-[#9c9a8d] focus:border-[#718b7c] focus:ring-2 focus:ring-[#718b7c]/15", props.className)} /></label>;
}
function TextArea({ label, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string }) {
  return <label className="block space-y-1.5"><span className="text-xs font-semibold text-[#526256]">{label}</span><textarea {...props} className={cn("w-full rounded-xl border border-[#d9d1c3] bg-[#fffdf9] px-3.5 py-3 text-sm text-[#263c33] outline-none placeholder:text-[#9c9a8d] focus:border-[#718b7c] focus:ring-2 focus:ring-[#718b7c]/15", props.className)} /></label>;
}

export default function VanessaOnboardingPage() {
  const [, setLocation] = useLocation();
  const { organization, authLoading, isAuthenticated } = useOperator();
  const qc = useQueryClient();
  const stateQuery = useGetOnboardingAssistantState();
  const rolesQuery = useListOnboardingAssistantRoles();
  const update = useUpdateOnboardingAssistantState();
  const send = useSendOnboardingAssistantMessage();
  const autoDistribute = useAutoDistributeOnboardingInventory();
  const state = stateQuery.data?.state;
  const data = state?.data ?? {};
  const assistantStep = state?.currentStep ?? "intro";
  const current = stages.includes(assistantStep as Step) ? (assistantStep as Step) : "intro";
  const isComplete = assistantStep === "complete";
  const [addressQuery, setAddressQuery] = useState("");
  const [addressSuggestionsOpen, setAddressSuggestionsOpen] = useState(false);
  const [debouncedAddress, setDebouncedAddress] = useState("");
  const addressParams = useMemo(() => ({ q: debouncedAddress }), [debouncedAddress]);
  const addressQueryResult = useSearchOnboardingAddresses(addressParams, {
    query: {
      enabled: debouncedAddress.trim().length >= 3,
      queryKey: getSearchOnboardingAddressesQueryKey(addressParams),
      staleTime: 20_000,
    },
  });
  const paymentStatusQuery = useQuery({
    queryKey: ["onboarding-payment-oauth-status", organization?.id],
    queryFn: async () => {
      const [stripeResponse, squareResponse] = await Promise.all([
        fetch(apiUrl("/api/oauth/stripe/status?mode=sandbox"), { credentials: "include" }),
        fetch(apiUrl("/api/oauth/square/status?mode=sandbox"), { credentials: "include" }),
      ]);
      if (!stripeResponse.ok || !squareResponse.ok) throw new Error("Could not check secure payment connection status.");
      return {
        stripe: await stripeResponse.json() as { configured: boolean; canManage: boolean; callbackUrl?: string; connected?: boolean; displayName?: string | null },
        square: await squareResponse.json() as { configured: boolean; canManage: boolean; callbackUrl?: string; connected?: boolean; displayName?: string | null },
      };
    },
    enabled: current === "payments" && isAuthenticated,
    retry: 1,
    staleTime: 30_000,
  });
  const [values, setValues] = useState<OnboardingAssistantData>({});
  const [initialized, setInitialized] = useState(false);
  const [error, setError] = useState("");
  const [busyLabel, setBusyLabel] = useState("");
  const [inventoryText, setInventoryText] = useState("");
  const [fileName, setFileName] = useState("");
  const [consent, setConsent] = useState(false);
  const [manualEntry, setManualEntry] = useState(false);
  const [manualStone, setManualStone] = useState("");
  const [manualClass, setManualClass] = useState("Natural Stone");
  const [manualFinish, setManualFinish] = useState("Polished");
  const [manualSlabCount, setManualSlabCount] = useState("1");
  const [manualLength, setManualLength] = useState("120");
  const [manualWidth, setManualWidth] = useState("72");
  const [manualPhotoUrl, setManualPhotoUrl] = useState("");
  const [manualLotCode, setManualLotCode] = useState("");
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const [warehouseName, setWarehouseName] = useState("Main Stone Warehouse");
  const [storefrontName, setStorefrontName] = useState("Main Showroom");
  const [accepted, setAccepted] = useState<string[]>([]);
  const [showroomLinkCopied, setShowroomLinkCopied] = useState(false);
  const [voiceOn, setVoiceOn] = useState(false);
  const [humanHelp, setHumanHelp] = useState(false);
  const [pendingSkip, setPendingSkip] = useState<Step | null>(null);
  const persistTimer = useRef<number | null>(null);

  const invalidateState = async () => {
    await qc.invalidateQueries({ queryKey: getGetOnboardingAssistantStateQueryKey() });
  };
  const saveAssistant = async (action: "save" | "advance" | "skip" | "back" | "pause" | "complete", nextStep?: OnboardingAssistantStep, nextData?: OnboardingAssistantData) => {
    if (persistTimer.current !== null) {
      window.clearTimeout(persistTimer.current);
      persistTimer.current = null;
    }
    const result = await update.mutateAsync({ data: { action, nextStep, data: nextData } });
    await invalidateState();
    return result.state;
  };
  const updateData = (key: keyof OnboardingAssistantData, value: OnboardingAssistantData[keyof OnboardingAssistantData]) => {
    const next = { ...values, [key]: value };
    setValues(next);
    if (!initialized) return;
    if (persistTimer.current !== null) window.clearTimeout(persistTimer.current);
    persistTimer.current = window.setTimeout(() => {
      update.mutate({ data: { action: "save", nextStep: current, data: next } });
    }, 450);
  };
  const setInventorySite = (index: number, whId: 1 | 2) => {
    const items = [...(values.inventoryItems ?? [])];
    const item = items[index];
    if (!item) return;
    items[index] = { ...item, facilityWhId: whId };
    updateData("inventoryItems", items);
  };

  useEffect(() => {
    if (!authLoading && !isAuthenticated) setLocation(`/login?returnTo=${encodeURIComponent("/onboarding")}`);
  }, [authLoading, isAuthenticated, setLocation]);

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedAddress(addressQuery.trim()), 280);
    return () => window.clearTimeout(timeout);
  }, [addressQuery]);

  useEffect(() => () => {
    if (persistTimer.current !== null) window.clearTimeout(persistTimer.current);
  }, []);

  useEffect(() => {
    if (!state || initialized) return;
    const initialData = { ...state.data };
    if (!initialData.firstName && stateQuery.data?.user.firstName) initialData.firstName = stateQuery.data.user.firstName;
    if (!initialData.lastName && stateQuery.data?.user.lastName) initialData.lastName = stateQuery.data.user.lastName;
    if (!initialData.email && stateQuery.data?.user.email) initialData.email = stateQuery.data.user.email;
    if (!initialData.companyName && organization?.name) initialData.companyName = organization.name;
    setValues(initialData);
    setConsent(Boolean(initialData.inventoryConsent));
    setReviewConfirmed(Boolean(initialData.reviewApproved));
    setAccepted(initialData.acceptedPolicies ?? []);
    setWarehouseName(initialData.facilitySiteKeys?.[0] ?? "Main Stone Warehouse");
    setStorefrontName(initialData.facilitySiteKeys?.[1] ?? "Main Showroom");
    setInitialized(true);
  }, [state, stateQuery.data?.user, organization?.name, initialized]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const returnedFromOAuth = params.has("stripe_oauth") || params.has("square_oauth");
    if (!returnedFromOAuth || current !== "payments" || !state) return;
    void paymentStatusQuery.refetch().finally(() => {
      window.history.replaceState({}, "", window.location.pathname);
    });
  }, [current, state, paymentStatusQuery.refetch]);

  const steps = useMemo(() => stages.map((id) => ({ id, label: stepLabels[id] })), []);
  const activeIndex = Math.max(0, stages.indexOf(current));
  const progress = isComplete ? 100 : Math.round((activeIndex / (stages.length - 1)) * 100);
  const currentPrompt = prompts[current];
  const connectedProcessor = paymentStatusQuery.data?.stripe.connected
    ? paymentStatusQuery.data.stripe.displayName || "Stripe"
    : paymentStatusQuery.data?.square.connected
      ? paymentStatusQuery.data.square.displayName || "Square"
      : "";
  const processorConnected = Boolean(connectedProcessor);
  const speakPrompt = () => {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(currentPrompt);
    utterance.rate = 0.93;
    utterance.pitch = 1.02;
    const voice = window.speechSynthesis.getVoices().find((item) => /^en(-US|-CA|-GB)?$/i.test(item.lang) && /female|samantha|ava|serena/i.test(item.name));
    if (voice) utterance.voice = voice;
    window.speechSynthesis.speak(utterance);
  };

  const setErrorMessage = (message: unknown) => setError(message instanceof Error ? message.message : "That step could not be saved. Please try again.");
  const goNext = async (next: OnboardingAssistantStep, nextData = values) => {
    setError("");
    await saveAssistant("advance", next, nextData);
  };
  const goBack = async () => {
    if (activeIndex < 1) return;
    const previous = stages[activeIndex - 1];
    await saveAssistant("back", previous, values);
  };
  const submitIntro = async (event: FormEvent) => {
    event.preventDefault();
    if (!values.firstName?.trim() || !values.lastName?.trim() || !values.email?.trim() || !values.phoneNumber?.trim() || !values.companyName?.trim() || !values.companyAddress?.trim() || !values.roleCode) {
      setError("Add your name, email, phone, company name and address, and a canonical role to continue.");
      return;
    }
    setBusyLabel("Creating workspace");
    setError("");
    try {
      await saveAssistant("save", "intro", values);
      const response = await fetch(apiUrl("/api/onboarding/organization"), {
        method: "POST", credentials: "include", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          firstName: values.firstName.trim(),
          lastName: values.lastName.trim(),
          contactEmail: values.email.trim(),
          roleCode: values.roleCode,
          companyName: values.companyName.trim(), companyAddress: values.companyAddress.trim(),
          phoneNumber: values.phoneNumber.trim(), websiteUrl: values.websiteUrl?.trim() || undefined,
          facilities: [
            { name: warehouseName.trim(), code: "WH1", zoneCount: 10, type: "warehouse" },
            { name: storefrontName.trim(), code: "SHW", zoneCount: 10, type: "storefront" },
          ],
        }),
      });
      const result = await response.json() as { error?: string; organization?: { slug?: string } };
      if (!response.ok) throw new Error(result.error || `Workspace setup failed (HTTP ${response.status}).`);
      const nextData = { ...values, organizationSlug: result.organization?.slug ?? values.organizationSlug };
      setValues(nextData);
      await qc.invalidateQueries();
    } catch (caught) { setErrorMessage(caught); }
    finally { setBusyLabel(""); }
  };

  const readInventoryFile = async (file?: File) => {
    if (!file) return;
    if (file.size > 100 * 1024 * 1024) { setError("Choose a CSV file under 100 MB."); return; }
    setFileName(file.name);
    setInventoryText(await file.text());
    setError("");
  };
  const reviewInventory = async () => {
    if (!consent) { setError("Please give consent before we collect or review inventory data."); return; }
    if (!values.inventoryUrl?.trim() && !inventoryText.trim()) { setError("Add a public inventory URL or choose a CSV file."); return; }
    setBusyLabel("Reviewing source");
    setError("");
    try {
      const consentData = { ...values, inventoryConsent: true };
      setValues(consentData);
      await saveAssistant("save", "inventory", consentData);
      const response = await fetch(apiUrl("/api/onboarding/audit-public-inventory"), {
        method: "POST", credentials: "include", headers: { "content-type": "application/json" },
        body: JSON.stringify({ consent: true, url: values.inventoryUrl?.trim() || undefined, content: inventoryText.trim() || undefined, sourceName: fileName || values.inventorySourceName || undefined }),
      });
      const result = await response.json() as AuditReply & { error?: string };
      if (!response.ok) throw new Error(result.error || `Inventory review failed (HTTP ${response.status}).`);
      const items = (result.items ?? []).map((item) => ({ ...item, facilityWhId: item.facilityWhId ?? 1, salesQuotePrice: item.salesQuotePrice ?? null }));
      const nextData = { ...values, inventoryConsent: true, inventoryReviewed: true, reviewApproved: false, inventorySourceName: fileName || values.inventorySourceName, inventorySummary: result.summary ?? "Inventory review is ready.", inventoryItems: items, expectedSlabCount: items.reduce((count, item) => count + item.slabCount, 0) };
      setValues(nextData);
      await goNext("review", nextData);
    } catch (caught) { setErrorMessage(caught); }
    finally { setBusyLabel(""); }
  };
  const reviewManualInventory = async () => {
    if (!consent) { setError("Please confirm the inventory-data consent before reviewing this entry."); return; }
    const slabCount = Number(manualSlabCount);
    const lengthIn = Number(manualLength);
    const widthIn = Number(manualWidth);
    if (!manualStone.trim() || !Number.isInteger(slabCount) || slabCount < 1 || slabCount > 5000 || !Number.isFinite(lengthIn) || lengthIn < 1 || !Number.isFinite(widthIn) || widthIn < 1) {
      setError("Enter a stone name, valid slab count, and dimensions.");
      return;
    }
    const item: InventoryRow = {
      stoneClassName: manualClass.trim() || "Natural Stone",
      speciesName: manualStone.trim(),
      finishName: manualFinish.trim() || "Polished",
      slabCount,
      lengthIn,
      widthIn,
      salesQuotePrice: null,
      supplierName: "Manual onboarding entry",
      notes: "Entered by the workspace owner during onboarding.",
      facilityWhId: 1,
      ...(manualLotCode.trim() ? { bundleCode: manualLotCode.trim() } : {}),
      ...(manualPhotoUrl.trim() ? { imageUrls: [manualPhotoUrl.trim()] } : {}),
    };
    const nextData = {
      ...values,
      inventoryConsent: true,
      inventoryReviewed: true,
      reviewApproved: false,
      inventorySourceName: "Manual inventory entry",
      inventorySummary: "You entered this starting inventory manually. Review the stone, quantity, dimensions, photo, and destination before import.",
      inventoryItems: [item],
      expectedSlabCount: slabCount,
    };
    setValues(nextData);
    setError("");
    setBusyLabel("Preparing your review");
    try { await goNext("review", nextData); } catch (caught) { setErrorMessage(caught); }
    finally { setBusyLabel(""); }
  };
  const approveAndImport = async () => {
    if (!reviewConfirmed) { setError("Confirm the reviewed rows before importing them."); return; }
    if (!values.inventoryItems?.length) { setError("There are no reviewed rows to import. You can continue without importing."); return; }
    setBusyLabel("Importing reviewed inventory");
    setError("");
    try {
      const approvedData = { ...values, reviewApproved: true, inventoryReviewed: true };
      setValues(approvedData);
      await saveAssistant("save", "review", approvedData);
      const response = await fetch(apiUrl("/api/onboarding/seed-inventory"), {
        method: "POST", credentials: "include", headers: { "content-type": "application/json" },
        body: JSON.stringify({ sourceUrl: values.inventoryUrl?.trim() || undefined, items: approvedData.inventoryItems }),
      });
      const result = await response.json() as { error?: string; seededSlabs?: number; denCode?: string };
      if (!response.ok) throw new Error(result.error || `Inventory import failed (HTTP ${response.status}).`);
      const seededAt = new Date().toISOString();
      const nextData = {
        ...approvedData,
        inventorySeededAt: seededAt,
        inventoryBatchOrderIds: Array.isArray((result as { batchOrderIds?: unknown }).batchOrderIds)
          ? (result as { batchOrderIds: number[] }).batchOrderIds
          : approvedData.inventoryBatchOrderIds,
        expectedSlabCount: result.seededSlabs ?? values.expectedSlabCount ?? 0,
      };
      setValues(nextData);
      await qc.invalidateQueries();
      await goNext("distribution", nextData);
    } catch (caught) { setErrorMessage(caught); }
    finally { setBusyLabel(""); }
  };
  const saveFacility = async (event: FormEvent) => {
    event.preventDefault();
    const keys = [warehouseName.trim(), storefrontName.trim()].filter(Boolean);
    const nextData = { ...values, facilitySiteKeys: keys };
    setValues(nextData);
    setBusyLabel("Saving site names");
    setError("");
    try {
      const currentResponse = await fetch(apiUrl("/api/settings/facilities"), { credentials: "include" });
      const currentResult = await currentResponse.json() as { error?: string; facilities?: Array<{ id: number; whId: 1 | 2; siteKey: string; code: string; name: string; zoneCount: number; baysPerZone: number }> };
      if (!currentResponse.ok || !currentResult.facilities?.length) throw new Error(currentResult.error || "Could not load your configured sites.");
      const facilities = currentResult.facilities.map((facility) => ({
        ...facility,
        name: facility.whId === 1 ? warehouseName.trim() : storefrontName.trim(),
      }));
      const saveResponse = await fetch(apiUrl("/api/settings/facilities"), {
        method: "PUT", credentials: "include", headers: { "content-type": "application/json" },
        body: JSON.stringify({ facilities }),
      });
      const saveResult = await saveResponse.json() as { error?: string };
      if (!saveResponse.ok) throw new Error(saveResult.error || "Could not save your site names.");
      await goNext("inventory", nextData);
    } catch (caught) { setErrorMessage(caught); }
    finally { setBusyLabel(""); }
  };
  const saveDistribution = async () => {
    const nextData = { ...values, facilitySiteKeys: [warehouseName.trim(), storefrontName.trim()].filter(Boolean) };
    setValues(nextData);
    setError("");
    try {
      await saveAssistant("save", "distribution", nextData);
      if (!values.inventorySeededAt && !data.inventorySeededAt) {
        await saveAssistant("skip", "showroom", nextData);
        return;
      }
      setBusyLabel("Assigning inventory to available dens");
      const summary = await autoDistribute.mutateAsync();
      await invalidateState();
      await goNext("showroom", {
        ...nextData,
        autoDistributionSummary: summary,
      });
    } catch (caught) { setErrorMessage(caught); }
    finally { setBusyLabel(""); }
  };
  const saveShowroom = async (event: FormEvent) => {
    event.preventDefault();
    setBusyLabel("Saving showroom");
    setError("");
    try {
      if (values.websiteUrl?.trim() || values.showroomPriceVisibility) {
        const response = await fetch(apiUrl("/api/settings/organization"), {
          method: "PATCH", credentials: "include", headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ...(values.websiteUrl?.trim() ? { websiteUrl: values.websiteUrl.trim() } : {}),
            ...(values.showroomPriceVisibility ? { showroomPriceVisibility: values.showroomPriceVisibility } : {}),
          }),
        });
        const result = await response.json() as { error?: string };
        if (!response.ok) throw new Error(result.error || `Could not save showroom details (HTTP ${response.status}).`);
      }
      const slug = values.organizationSlug || organization?.slug;
      const url = slug ? `${window.location.origin}/showroom/${encodeURIComponent(slug)}` : "";
      const nextData = { ...values, showroomUrl: url || undefined, showroomPriceVisibility: values.showroomPriceVisibility ?? "quote_only" };
      setValues(nextData);
      await qc.invalidateQueries();
      await goNext("terms", nextData);
    } catch (caught) { setErrorMessage(caught); }
    finally { setBusyLabel(""); }
  };
  const startProcessor = (processor: "stripe" | "square") => {
    const url = apiUrl(`/api/oauth/${processor}/start?mode=sandbox&returnTo=onboarding`);
    window.location.href = url;
  };
  const skipPayments = async () => {
    const nextData = { ...values, processorConnected: false, contactRequested: humanHelp };
    setValues(nextData);
    try { await saveAssistant("skip", "warehouse", nextData); } catch (caught) { setErrorMessage(caught); }
  };
  const finish = async () => {
    const allAccepted = policyRows.every(([key]) => accepted.includes(key));
    if (!allAccepted) { setError("Please accept each of the four policies to finish."); return; }
    setBusyLabel("Finishing setup");
    setError("");
    try {
      const nextData = { ...values, acceptedPolicies: accepted as NonNullable<OnboardingAssistantData["acceptedPolicies"]>, policyAcceptedAt: new Date().toISOString() };
      setValues(nextData);
      await saveAssistant("complete", "complete", nextData);
      if (nextData.organizationSlug) {
        const response = await fetch(apiUrl("/api/onboarding/complete"), {
          method: "POST", credentials: "include", headers: { "content-type": "application/json" },
          body: JSON.stringify({ slug: nextData.organizationSlug }),
        });
        const result = await response.json() as { error?: string };
        if (!response.ok) throw new Error(result.error || `Could not complete workspace setup (HTTP ${response.status}).`);
      }
      await qc.invalidateQueries();
      setLocation("/inventory");
    } catch (caught) { setErrorMessage(caught); }
    finally { setBusyLabel(""); }
  };
  const copyShowroom = async () => {
    if (!values.showroomUrl) return;
    try { await navigator.clipboard.writeText(values.showroomUrl); setShowroomLinkCopied(true); window.setTimeout(() => setShowroomLinkCopied(false), 1800); }
    catch { setError("Copy isn’t available here. Select the showroom link and copy it."); }
  };
  const askHuman = async () => {
    setHumanHelp(true);
    const message = "I would like a person to help me with onboarding.";
    try {
      await send.mutateAsync({ data: { message } });
      await invalidateState();
      const nextData = { ...values, contactRequested: true };
      setValues(nextData);
      await saveAssistant("save", current, nextData);
    } catch (caught) { setErrorMessage(caught); }
  };
  const skipCurrent = () => {
    if (current === "intro" || current === "terms") return;
    setPendingSkip(current);
  };
  const confirmSkip = async () => {
    if (!pendingSkip) return;
    const skipped = pendingSkip;
    setPendingSkip(null);
    const target = stages[stages.indexOf(skipped) + 1];
    if (!target) return;
    setError("");
    try { await saveAssistant("skip", target, values); } catch (caught) { setErrorMessage(caught); }
  };

  if (stateQuery.isLoading || rolesQuery.isLoading || !initialized) {
    return <main className="vanessa-shell grid min-h-[100dvh] place-items-center p-6"><div className="w-full max-w-3xl space-y-4 rounded-[28px] border border-[#ded5c6] bg-[#faf8f2] p-8"><div className="h-4 w-28 animate-pulse rounded bg-[#e6dfd1]" /><div className="h-10 w-2/3 animate-pulse rounded bg-[#e6dfd1]" /><div className="h-40 animate-pulse rounded-2xl bg-[#eee8dc]" /></div></main>;
  }
  if (stateQuery.isError || rolesQuery.isError) {
    return <main className="vanessa-shell grid min-h-[100dvh] place-items-center p-6"><section className="max-w-lg rounded-3xl border border-[#d8cebc] bg-[#faf8f2] p-8"><p className="font-mono text-xs uppercase tracking-[.18em] text-[#9c694e]">Connection paused</p><h1 className="mt-3 font-serif text-4xl text-[#243e35]">We couldn’t open setup.</h1><p className="mt-3 text-sm leading-6 text-[#68786d]">Your details are safe. Try loading the onboarding state again.</p><Button onClick={() => { void stateQuery.refetch(); void rolesQuery.refetch(); }}><ArrowRight className="h-4 w-4" /> Retry</Button></section></main>;
  }
  const currentRoleCode = values.roleCode ?? "";
  const showImport = current === "review" && Boolean(values.inventoryItems?.length);
  const totalSlabs = values.inventoryItems?.reduce((sum, item) => sum + item.slabCount, 0) ?? 0;
  const now = busyLabel || (update.isPending ? "Saving this step" : "");
  const renderStep = () => {
    switch (current) {
      case "intro":
        return <form onSubmit={submitIntro} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2"><Input label="First name" autoComplete="given-name" value={values.firstName ?? ""} onChange={(e) => updateData("firstName", e.target.value)} data-testid="input-first-name" /><Input label="Last name" autoComplete="family-name" value={values.lastName ?? ""} onChange={(e) => updateData("lastName", e.target.value)} data-testid="input-last-name" /></div>
          <div className="grid gap-4 sm:grid-cols-2"><Input label="Work email" type="email" autoComplete="email" value={values.email ?? ""} onChange={(e) => updateData("email", e.target.value)} data-testid="input-email" /><Input label="Phone number" type="tel" autoComplete="tel" value={values.phoneNumber ?? ""} onChange={(e) => updateData("phoneNumber", e.target.value)} data-testid="input-phone" /></div>
          <Input label="Company name" autoComplete="organization" value={values.companyName ?? ""} onChange={(e) => updateData("companyName", e.target.value)} data-testid="input-company-name" />
          <div className="relative">
            <Input label="Company address" placeholder="Start typing a street address" autoComplete="street-address" value={values.companyAddress ?? ""} onFocus={() => setAddressSuggestionsOpen(true)} onChange={(e) => { updateData("companyAddress", e.target.value); setAddressQuery(e.target.value); setAddressSuggestionsOpen(true); }} data-testid="input-company-address" />
            {addressSuggestionsOpen && debouncedAddress.trim().length >= 3 && Boolean(addressQueryResult.data?.suggestions.length) && <div role="listbox" aria-label="Address suggestions" className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-[#d9d1c3] bg-[#fffdf9] p-1 shadow-xl">{addressQueryResult.data?.suggestions.map((suggestion) => <button type="button" role="option" aria-selected={false} key={`${suggestion.latitude}-${suggestion.longitude}-${suggestion.displayName}`} onClick={() => { updateData("companyAddress", suggestion.displayName); setAddressQuery(suggestion.displayName); setAddressSuggestionsOpen(false); }} className="block w-full rounded-lg px-3 py-2.5 text-left text-xs leading-5 text-[#405447] hover:bg-[#edf0e7]" data-testid="button-address-suggestion">{suggestion.displayName}</button>)}</div>}
            {addressSuggestionsOpen && debouncedAddress.trim().length >= 3 && addressQueryResult.isFetching && <p role="status" className="absolute z-20 mt-1 w-full rounded-lg bg-[#fffdf9] px-3 py-2 text-xs text-[#778173] shadow">Searching OpenStreetMap…</p>}
            {addressSuggestionsOpen && debouncedAddress.trim().length >= 3 && addressQueryResult.isError && <p role="alert" className="absolute z-20 mt-1 w-full rounded-lg bg-[#fffdf9] px-3 py-2 text-xs text-[#87533e] shadow">Address suggestions are unavailable. You can still enter the address manually.</p>}
          </div>
          <p className="-mt-3 text-[11px] leading-4 text-[#858477]">Search suggestions are provided by OpenStreetMap; your address query is sent to that service. You can also enter the full address manually.</p>
          <div className="grid gap-4 sm:grid-cols-2"><Input label="Company website (optional)" type="url" placeholder="https://" autoComplete="url" value={values.websiteUrl ?? ""} onChange={(e) => updateData("websiteUrl", e.target.value)} data-testid="input-website" />
            <label className="block space-y-1.5"><span className="text-xs font-semibold text-[#526256]">Your role</span><select value={currentRoleCode} onChange={(e) => updateData("roleCode", e.target.value)} className="h-12 w-full rounded-xl border border-[#d9d1c3] bg-[#fffdf9] px-3 text-sm outline-none focus:border-[#718b7c]" data-testid="select-role"><option value="">Choose a role</option>{(rolesQuery.data?.roles ?? []).slice().sort((a, b) => a.sortOrder - b.sortOrder).map((role) => <option value={role.roleCode} key={role.roleCode}>{role.name}</option>)}</select></label></div>
          {currentRoleCode && <p className="text-xs leading-5 text-[#7a8074]">{rolesQuery.data?.roles.find((role) => role.roleCode === currentRoleCode)?.description}</p>}
          <div className="rounded-2xl border border-[#e0d7c7] bg-[#f1eee5] p-4"><div className="flex items-start gap-3"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#567262]" /><p className="text-xs leading-5 text-[#5c695d]">Your company owns the data you bring to etch. We use it to organize your operations; you remain in control of your inventory and showroom information.</p></div></div>
          <div className="flex justify-end"><Button type="submit" disabled={Boolean(now) || !rolesQuery.data?.roles.length}>{now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}{now || "Create my workspace"}<ArrowRight className="h-4 w-4" /></Button></div>
        </form>;
      case "inventory":
        return <div className="space-y-5"><div className="rounded-2xl border border-[#cfd9cf] bg-[#edf2e9] p-4 text-sm leading-6 text-[#4e6555]">Before we collect inventory data, please confirm you’re authorized to share it. The source is reviewed first; nothing is imported until you approve the rows.</div>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#d9d1c3] bg-[#fffdf9] p-4 text-sm leading-5 text-[#47584e]"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 accent-[#25483e]" data-testid="checkbox-inventory-consent" /><span>I have permission to share this inventory source with etch for review.</span></label>
          {values.websiteUrl && <div className="rounded-xl border border-[#ded5c6] bg-[#fffdf9] p-3"><p className="text-xs text-[#667267]">Is your inventory listed on your company website?</p><button type="button" onClick={() => updateData("inventoryUrl", values.websiteUrl)} className="mt-2 text-xs font-semibold text-[#45634e] underline underline-offset-2">Use {values.websiteUrl}</button></div>}
          <Input label="Public inventory URL (optional)" type="url" placeholder="https://…" value={values.inventoryUrl ?? ""} onChange={(e) => updateData("inventoryUrl", e.target.value)} data-testid="input-inventory-url" />
          <Input label="Approximate number of slabs (optional)" type="number" min="0" max="1000000" value={values.expectedSlabCount ?? ""} onChange={(e) => updateData("expectedSlabCount", e.target.value ? Number(e.target.value) : null)} data-testid="input-expected-slab-count" />
          <p className="text-xs leading-5 text-[#7a8074]">If a page requires login, don’t share credentials. Use a CSV export or enter a small starting set instead.</p>
          <div className="relative rounded-2xl border border-dashed border-[#c8bda9] bg-[#f5f1e7] p-5"><input type="file" accept=".csv,text/csv,text/plain" onChange={(e) => void readInventoryFile(e.target.files?.[0])} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Choose a CSV inventory file" data-testid="input-inventory-file" /><div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-[#e8dfce] text-[#5d715f]"><Upload className="h-5 w-5" /></span><span><strong className="block text-sm text-[#354a3d]">{fileName || "Choose a CSV inventory file"}</strong><span className="text-xs text-[#818275]">CSV or plain text, up to 100 MB</span></span></div></div>
          <TextArea label="Or paste an inventory export" rows={4} placeholder="Paste a CSV or inventory text here…" value={inventoryText} onChange={(e) => setInventoryText(e.target.value)} data-testid="input-inventory-text" />
          <button type="button" onClick={() => setManualEntry((value) => !value)} className="text-xs font-semibold text-[#45634e] underline underline-offset-2">{manualEntry ? "Hide manual entry" : "Start with a few slabs"}</button>
          {manualEntry && <div className="space-y-3 rounded-2xl border border-[#ded5c6] bg-[#fffdf9] p-4"><p className="text-xs leading-5 text-[#667267]">Add a small starting set. You can review and correct it before anything is imported.</p><div className="grid gap-3 sm:grid-cols-2"><Input label="Stone name" value={manualStone} onChange={(e) => setManualStone(e.target.value)} /><Input label="Stone class" value={manualClass} onChange={(e) => setManualClass(e.target.value)} /><Input label="Finish" value={manualFinish} onChange={(e) => setManualFinish(e.target.value)} /><Input label="Lot / bundle code (optional)" value={manualLotCode} onChange={(e) => setManualLotCode(e.target.value)} /><Input label="Number of slabs" type="number" min="1" max="5000" value={manualSlabCount} onChange={(e) => setManualSlabCount(e.target.value)} /><Input label="Length in inches" type="number" min="1" value={manualLength} onChange={(e) => setManualLength(e.target.value)} /><Input label="Width in inches" type="number" min="1" value={manualWidth} onChange={(e) => setManualWidth(e.target.value)} /><Input label="Photo URL (optional)" type="url" placeholder="https://" value={manualPhotoUrl} onChange={(e) => setManualPhotoUrl(e.target.value)} /></div><Button disabled={!consent || Boolean(now)} onClick={() => void reviewManualInventory()}>{now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}{now || "Review manual entry"}</Button></div>}
           <div className="flex flex-wrap justify-between gap-3"><Button kind="quiet" onClick={skipCurrent}>I’ll do this later</Button><Button disabled={!consent || Boolean(now)} onClick={() => void reviewInventory()}>{now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}{now || "Review inventory"}</Button></div></div>;
      case "review":
        return <div className="space-y-5"><div className="rounded-2xl bg-[#f0ece1] p-4"><p className="text-sm leading-6 text-[#566456]">{values.inventorySummary ?? "Here’s the inventory review. Check the material and quantities before import."}</p><p className="mt-2 font-mono text-xs text-[#738071]">{values.inventorySourceName || values.inventoryUrl || "Shared inventory source"} · {values.inventoryItems?.length ?? 0} inventory groups · {totalSlabs.toLocaleString()} slabs</p></div>
          <div className="rounded-2xl border border-[#d9d1c3] bg-[#fffdf9] p-4 text-xs leading-5 text-[#5f6b60]"><strong className="block text-sm text-[#405448]">Why we’re methodical</strong><p className="mt-1">SlabWare data leakage is why consent, careful counts, and a clear record matter. “The more scientific you are about something, the more likely it is to work.”</p><p className="mt-2"><strong>Own your data.</strong> I care about data integrity, and I know you do too. The QBR string helps etch connect its features; it does not give etch ownership of your data. You own it.</p></div>
          {showImport ? <div className="overflow-x-auto rounded-2xl border border-[#ded5c6] bg-[#fffdf9]"><table className="min-w-[620px] w-full text-left text-xs"><thead className="bg-[#f1eee5] text-[#68786d]"><tr>{["Stone", "Finish", "Slabs", "Dimensions", "Supplier"].map((cell) => <th key={cell} className="px-3 py-3 font-semibold">{cell}</th>)}</tr></thead><tbody>{values.inventoryItems?.map((item, i) => <tr key={`${item.speciesName}-${i}`} className="border-t border-[#eee9df]"><td className="px-3 py-3"><strong className="block text-[#31493d]">{item.speciesName}</strong><span className="text-[#8a887c]">{item.stoneClassName}</span></td><td className="px-3 py-3">{item.finishName}</td><td className="px-3 py-3 font-mono">{item.slabCount}</td><td className="px-3 py-3">{item.lengthIn} × {item.widthIn} in</td><td className="px-3 py-3">{item.supplierName || "—"}</td></tr>)}</tbody></table></div> : <div className="rounded-2xl border border-[#d9d1c3] bg-[#fffdf9] p-5 text-sm text-[#6b7468]">No inventory rows were found in this source. You can skip import and continue setup.</div>}
          {showImport && <div className="space-y-2"><p className="text-xs font-semibold text-[#526256]">Choose the starting site for each inventory group</p>{values.inventoryItems?.map((item, index) => {
            const sampleImage = item.slabDetails?.find((slab) => slab.imageUrl)?.imageUrl ?? item.imageUrls?.[0];
            return <div key={`${item.speciesName}-${item.bundleCode ?? ""}-${index}`} className="flex flex-wrap items-center gap-3 rounded-xl border border-[#ded5c6] bg-[#fffdf9] p-3">
              {sampleImage ? <img src={sampleImage} alt={`Sample ${item.speciesName} slab`} loading="lazy" referrerPolicy="no-referrer" className="h-12 w-16 rounded-lg object-cover" /> : <span className="grid h-12 w-16 place-items-center rounded-lg bg-[#f0ece1] text-[10px] text-[#8a887c]">No photo</span>}
              <span className="min-w-0 flex-1"><strong className="block truncate text-sm text-[#31493d]">{item.speciesName}{item.bundleCode ? ` · ${item.bundleCode}` : ""}</strong><span className="text-xs text-[#818275]">{item.slabCount} slabs · {item.finishName}</span></span>
              <select value={item.facilityWhId ?? 1} onChange={(event) => setInventorySite(index, Number(event.target.value) === 2 ? 2 : 1)} aria-label={`Site for ${item.speciesName}`} className="rounded-lg border border-[#d9d1c3] bg-[#fffdf9] px-2 py-2 text-xs" data-testid={`select-inventory-site-${index}`}><option value={1}>{warehouseName}</option><option value={2}>{storefrontName}</option></select>
            </div>;
          })}</div>}
          {showImport && <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#d9d1c3] bg-[#fffdf9] p-4 text-sm text-[#47584e]"><input type="checkbox" checked={reviewConfirmed} onChange={(e) => setReviewConfirmed(e.target.checked)} className="mt-0.5 accent-[#25483e]" data-testid="checkbox-review-approved" /><span>I checked the counts, materials, photos, and site assignments and approve importing these rows.</span></label>}
          <div className="flex flex-wrap justify-between gap-3"><Button kind="quiet" onClick={() => void goBack()}><ArrowLeft className="h-4 w-4" /> Back</Button><div className="flex gap-2"><Button kind="quiet" onClick={skipCurrent}>Continue without import</Button>{showImport && <Button disabled={!reviewConfirmed || Boolean(now)} onClick={() => void approveAndImport()}>{now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <PackageCheck className="h-4 w-4" />}{now || "Approve & import"}</Button>}</div></div></div>;
      case "warehouse":
        return <form onSubmit={saveFacility} className="space-y-5"><div className="rounded-2xl border border-[#ded5c6] bg-[#f3f0e7] p-4"><p className="flex items-center gap-2 text-sm font-semibold text-[#3d5547]"><Warehouse className="h-4 w-4" /> One interactive warehouse, connected end to end</p><p className="mt-2 text-xs leading-5 text-[#738071]">Procurement, operations, warehouse, sales, marketing, and finance work from one shared view. etch connects Accounts Payable and Accounts Receivable to detailed line-item reporting. Site 1 is your private warehouse; Site 2 is your public showroom.</p></div>
          <div className="grid gap-3 sm:grid-cols-[1fr_auto]"><Input label="Primary warehouse" value={warehouseName} onChange={(e) => setWarehouseName(e.target.value)} data-testid="input-warehouse-name" /><div className="self-end rounded-xl bg-[#eee9df] px-4 py-3 text-xs text-[#677367]">Site 1<br /><span className="font-mono text-[#31493d]">Warehouse</span></div></div><div className="grid gap-3 sm:grid-cols-[1fr_auto]"><Input label="Showroom / customer-facing location" value={storefrontName} onChange={(e) => setStorefrontName(e.target.value)} data-testid="input-facility-showroom" /><div className="self-end rounded-xl bg-[#eee9df] px-4 py-3 text-xs text-[#677367]">Site 2<br /><span className="font-mono text-[#31493d]">Showroom</span></div></div>
          <div className="rounded-2xl border border-[#ded5c6] bg-[#fffdf9] p-4"><p className="text-xs font-semibold text-[#405448]">Every site uses the same seven physical steps</p><div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">{lifecycleRows.map(([name, description], index) => <div key={name} className="rounded-lg bg-[#f6f3ec] p-2"><p className="text-[9px] font-mono text-[#899184]">0{index + 1}</p><strong className="text-[11px] text-[#405448]">{name}</strong><p className="mt-1 text-[10px] leading-4 text-[#778074]">{description}</p></div>)}</div></div>
          <div className="rounded-2xl border border-[#ded5c6] bg-[#f3f0e7] p-4"><p className="flex items-center gap-2 text-sm font-semibold text-[#3d5547]"><Warehouse className="h-4 w-4" /> A place for each slab</p><p className="mt-2 text-xs leading-5 text-[#738071]">Location names are the language your team will see. etch keeps the underlying identifiers out of the walkthrough.</p></div>
          <div className="flex justify-between"><Button kind="quiet" onClick={() => void goBack()}><ArrowLeft className="h-4 w-4" /> Back</Button><Button type="submit">Save locations <ArrowRight className="h-4 w-4" /></Button></div></form>;
      case "distribution":
        return <div className="space-y-5"><div className="rounded-2xl border border-[#d9d1c3] bg-[#fffdf9] p-5"><p className="font-serif text-2xl text-[#2b4438]">One lifecycle at every site</p><p className="mt-1 text-xs leading-5 text-[#7a8074]">Stone comes in, gets checked, waits, gets a home, gets claimed, leaves, and moves on—at every site, every time.</p><div className="mt-4 grid gap-2 sm:grid-cols-2">{lifecycleRows.map(([name, description], index) => <div key={name} className="rounded-xl border border-[#ece7dd] bg-[#fbfaf7] p-3"><p className="text-[10px] font-mono text-[#899184]">{String(index + 1).padStart(2, "0")}</p><strong className="text-xs text-[#405448]">{name}</strong><p className="mt-1 text-xs leading-5 text-[#778074]">{description}</p></div>)}</div></div>
          <p className="text-sm leading-6 text-[#647166]">Site 1 is your nonpublic warehouse. Site 2 is your public-facing showroom. Imported inventory starts in that site’s Hold-in stage; this step places each reviewed slab in an available den slot. You can rename zones and bays later.</p>
          {values.autoDistributionSummary && <div className="rounded-xl border border-[#d9d1c3] bg-[#edf2e9] p-4 text-sm text-[#465a4a]"><strong>Inventory placed</strong><p className="mt-1 text-xs">{values.autoDistributionSummary.distributedSlabs.toLocaleString()} slabs across {values.autoDistributionSummary.distributedBundles.toLocaleString()} bundles.</p><p className="mt-1 text-xs">{values.autoDistributionSummary.bySite.map((site) => `${site.whId === 1 ? warehouseName : storefrontName}: ${site.slabs} slabs in ${site.denCount} dens`).join(" · ")}</p></div>}
          <div className="rounded-xl border border-[#dfd3bf] bg-[#f4efe4] p-4 text-xs leading-5 text-[#6e705f]"><strong className="font-semibold text-[#495b4c]">Financial staging is separate from physical sites.</strong> In the 1-3-7 Double Play, 0.0.0 and 3.0.0 are financial staging dens; 0.0.1 is Accounts Payable and 3.0.1 is Accounts Receivable. They are not additional warehouses or steps in the physical inventory flow.</div>
          <div className="flex justify-between"><Button kind="quiet" onClick={() => void goBack()}><ArrowLeft className="h-4 w-4" /> Back</Button><Button disabled={Boolean(now)} onClick={() => void saveDistribution()}>{now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}{values.inventorySeededAt || data.inventorySeededAt ? "Place imported inventory" : "Continue without import"} <ArrowRight className="h-4 w-4" /></Button></div></div>;
      case "showroom":
        return <form onSubmit={saveShowroom} className="space-y-5"><div className="rounded-2xl border border-[#d8cebc] bg-[#fffdf9] p-5"><div className="flex items-start gap-3"><Store className="mt-1 h-5 w-5 text-[#71836f]" /><div className="min-w-0 flex-1"><p className="text-xs font-semibold text-[#68766b]">Your private workspace link</p><p className="mt-1 break-all font-mono text-sm text-[#31493d]">{values.showroomUrl || (values.organizationSlug ? `${window.location.origin}/showroom/${values.organizationSlug}` : "Your link will appear once the workspace is ready.")}</p></div></div><div className="mt-4 flex justify-end"><Button kind="quiet" onClick={copyShowroom}><Clipboard className="h-4 w-4" />{showroomLinkCopied ? "Copied" : "Copy showroom link"}</Button></div><p className="mt-3 text-[11px] leading-5 text-[#8a887c]">The link is shown only here. Vanessa never sends it to anyone for you.</p></div>
          <label className="block space-y-1.5"><span className="text-xs font-semibold text-[#526256]">Showroom price visibility</span><select value={values.showroomPriceVisibility ?? "quote_only"} onChange={(e) => updateData("showroomPriceVisibility", e.target.value as "public" | "hidden" | "quote_only")} className="h-12 w-full rounded-xl border border-[#d9d1c3] bg-[#fffdf9] px-3 text-sm" data-testid="select-price-visibility"><option value="public">Show prices publicly</option><option value="quote_only">Prices by quote</option><option value="hidden">Hide prices</option></select></label>
          <div className="flex justify-between"><Button kind="quiet" onClick={() => void goBack()}><ArrowLeft className="h-4 w-4" /> Back</Button><Button type="submit" disabled={Boolean(now)}>{now || "Save showroom"}<ArrowRight className="h-4 w-4" /></Button></div></form>;
      case "payments":
        return <div className="space-y-5"><div className="rounded-2xl border border-[#d9d1c3] bg-[#f2efe5] p-4"><div className="flex items-start gap-3"><ShieldCheck className="mt-0.5 h-4 w-4 text-[#557262]" /><p className="text-xs leading-5 text-[#677268]">Vanessa will never ask for or store payment credentials in conversation. Connection happens only in the secure payment flow; you can manage it later in Settings.</p></div></div>
          {paymentStatusQuery.isLoading && <div className="grid gap-3 sm:grid-cols-2" aria-label="Checking processor availability"><div className="h-32 animate-pulse rounded-2xl bg-[#e9e3d7]" /><div className="h-32 animate-pulse rounded-2xl bg-[#e9e3d7]" /></div>}
          {paymentStatusQuery.isError && <div role="alert" className="rounded-xl border border-[#d6b3a1] bg-[#f5e9e1] p-3 text-xs text-[#87533e]">Secure connection status is unavailable. You can skip this step and return to Settings.</div>}
          {processorConnected ? <div className="flex items-center gap-3 rounded-xl border border-[#cddacb] bg-[#edf3e9] p-4"><CheckCircle2 className="h-5 w-5 text-[#587c61]" /><p className="text-sm text-[#435c49]">{connectedProcessor} is connected to this workspace.</p></div> : paymentStatusQuery.data && <div className="grid gap-3 sm:grid-cols-2">
            {(["stripe", "square"] as const).map((processor) => {
              const status = paymentStatusQuery.data?.[processor];
              const title = processor === "stripe" ? "Stripe" : "Square";
              const canConnect = Boolean(status?.configured && status.canManage);
              return <button type="button" key={processor} disabled={!canConnect} onClick={() => startProcessor(processor)} className="rounded-2xl border border-[#d9d1c3] bg-[#fffdf9] p-5 text-left disabled:cursor-not-allowed disabled:opacity-55">
                <span className="font-mono text-xs uppercase tracking-wider text-[#a16b4f]">{canConnect ? "Connect securely" : status?.canManage ? "Not available yet" : "Workspace admin only"}</span><strong className="mt-2 block font-serif text-2xl text-[#30473b]">{title}</strong><span className="mt-2 block text-xs leading-5 text-[#7c8175]">{canConnect ? "Continue to secure authorization. Credentials stay outside Vanessa." : status?.canManage ? `${title} Connect is not configured by etch yet. You can set it up later in Settings.` : "A workspace admin can connect this processor."}</span>
              </button>;
            })}
          </div>}
          <label className="flex items-start gap-3 rounded-xl border border-[#ded5c6] bg-[#fffdf9] p-4 text-sm text-[#59675b]"><input type="checkbox" checked={humanHelp} onChange={(e) => setHumanHelp(e.target.checked)} className="mt-0.5 accent-[#25483e]" />I’d like a person to help me with payment setup.</label>
          <p className="text-xs leading-5 text-[#7c8175]">Online invoice checkout can make funds available sooner, but settlement timing depends on your processor and account.</p>
          <div className="flex flex-wrap justify-between gap-3"><Button kind="quiet" onClick={() => void goBack()}><ArrowLeft className="h-4 w-4" /> Back</Button><div className="flex gap-2"><Button kind="quiet" onClick={() => void skipPayments()}>Set up later</Button>{processorConnected && <Button onClick={() => void goNext("warehouse", { ...values, contactRequested: humanHelp })}>Continue <ArrowRight className="h-4 w-4" /></Button>}</div></div></div>;
      case "terms":
        return <div className="space-y-5"><div className="rounded-2xl border border-[#d9d1c3] bg-[#f2efe5] p-4"><p className="font-serif text-2xl text-[#30473b]">Your data, your call.</p><p className="mt-2 text-sm leading-6 text-[#68766b]">You retain ownership of your company’s inventory and operational data. etch processes it to provide your workspace; review each policy before continuing.</p></div>
          <div className="space-y-2">{policyRows.map(([key, label, href]) => <label key={key} className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#ded5c6] bg-[#fffdf9] px-4 py-3"><span className="flex items-center gap-3"><input type="checkbox" checked={accepted.includes(key)} onChange={(e) => setAccepted((items) => e.target.checked ? [...items, key] : items.filter((item) => item !== key))} className="accent-[#25483e]" data-testid={`checkbox-policy-${key}`} /><span className="text-sm font-medium text-[#415448]">{label}</span></span><a href={href} target="_blank" rel="noreferrer" className="text-xs font-semibold text-[#71836f] underline underline-offset-2">Review</a></label>)}</div>
          <label className="flex items-start gap-3 rounded-xl bg-[#f0ece1] p-4 text-xs leading-5 text-[#647064]"><input type="checkbox" checked={humanHelp} onChange={(e) => setHumanHelp(e.target.checked)} className="mt-0.5 accent-[#25483e]" />I’d like a human to follow up about onboarding. <span className="sr-only">Optional</span></label>
          <div className="flex justify-between"><Button kind="quiet" onClick={() => void goBack()}><ArrowLeft className="h-4 w-4" /> Back</Button><Button onClick={() => void finish()} disabled={accepted.length < 4 || Boolean(now)}>{now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}{now || "Accept & open workspace"}</Button></div></div>;
    }
  };

  return <main className="vanessa-shell vanessa-grain min-h-[100dvh] px-4 py-6 sm:px-7 sm:py-9">
    <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[270px_minmax(0,1fr)]">
      <aside className="vanessa-in flex flex-col rounded-[26px] border border-[#d9d0c1] bg-[#ede9df]/90 p-5 lg:sticky lg:top-6 lg:h-[calc(100dvh-3rem)]">
        <div className="flex items-center justify-between"><div className="font-display text-lg font-bold tracking-[-.05em] text-[#29483c]"><span className="text-[#b66d4d]">e</span>tch</div><span className="font-mono text-[10px] tracking-[.16em] text-[#8a8a7c]">FIELD GUIDE 01</span></div>
        <div className="mt-10"><p className="font-mono text-[10px] uppercase tracking-[.18em] text-[#a06b4f]">Workspace setup</p><h1 className="mt-2 font-serif text-4xl leading-[.97] text-[#263f34]">A good start<br />for good stone.</h1><p className="mt-4 text-xs leading-5 text-[#728075]">A guided setup with Vanessa. Your progress is saved as you go.</p></div>
        <div className="mt-8 h-1.5 overflow-hidden rounded-full bg-[#d9d4c8]"><div className="h-full rounded-full bg-[#66816e]" style={{ width: `${progress}%` }} /></div>
        <nav className="mt-6 flex-1 space-y-1.5">{steps.map(({ id, label }, index) => { const active = id === current; const done = state?.completedSteps.includes(id); return <div key={id} className={cn("flex items-center gap-3 rounded-xl px-3 py-2.5", active ? "bg-[#fffdf8] text-[#2a4438] shadow-sm" : "text-[#7b8174]")}><span className={cn("grid h-7 w-7 place-items-center rounded-full border text-[10px] font-mono", done ? "border-[#6f8b74] bg-[#6f8b74] text-white" : active ? "border-[#8aa08b] text-[#4f6953]" : "border-[#d2cbbb]")}>{done ? <Check className="h-3.5 w-3.5" /> : `0${index + 1}`}</span><span className="text-xs font-medium">{label}</span></div>; })}</nav>
        <div className="mt-4 rounded-2xl bg-[#e4dfd2] p-4"><div className="flex items-center gap-2 text-[#506950]"><Headphones className="h-4 w-4" /><span className="text-xs font-semibold">A steady guide</span></div><p className="mt-2 text-[11px] leading-5 text-[#73786c]">Short answers, clear next steps, and a person when you need one.</p></div>
        <p className="mt-4 font-mono text-[9px] tracking-[.13em] text-[#999384]">IN · DELTA · HOLD-IN · LOCATION</p>
      </aside>
      <section className="vanessa-in min-w-0 rounded-[26px] border border-[#d9d0c1] bg-[#faf8f2]/95 p-5 shadow-[0_22px_70px_rgba(65,65,46,.08)] sm:p-8 lg:p-10">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[#e5ddcf] pb-6"><div className="max-w-2xl"><p className="font-mono text-[10px] uppercase tracking-[.2em] text-[#a36a4e]">Vanessa · {isComplete ? "Complete" : current === "intro" ? "Introduction" : stepLabels[current]}</p><h2 className="mt-2 font-serif text-4xl leading-[1.05] text-[#263f34] sm:text-5xl">{isComplete ? "Your workspace is ready." : current === "intro" ? "Let’s get to know your operation." : current === "terms" ? "Set the terms clearly." : stepLabels[current]}</h2></div>
          <button type="button" onClick={() => { setVoiceOn(!voiceOn); if (!voiceOn) speakPrompt(); else if ("speechSynthesis" in window) window.speechSynthesis.cancel(); }} className="flex items-center gap-2 rounded-full border border-[#d9d1c3] bg-[#fffdf9] px-3 py-2 text-xs font-semibold text-[#546858] hover:bg-[#f1eee5]" data-testid="button-voice-prompt">{voiceOn ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}{voiceOn ? "Pause voice" : "Hear Vanessa"}</button></header>
        {current !== "intro" && <div className="my-5 flex items-start gap-3 rounded-2xl bg-[#edf0e7] p-4"><span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#dce5d7] text-[#4e6e56]"><Headphones className="h-4 w-4" /></span><div><p className="text-sm leading-6 text-[#475c4b]">{currentPrompt}</p><button type="button" onClick={speakPrompt} className="mt-1 text-[10px] font-semibold text-[#70816f] underline underline-offset-2">Listen again</button></div></div>}
        {current === "intro" && <div className="my-5 flex items-start gap-3 rounded-2xl bg-[#edf0e7] p-4"><span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#dce5d7] text-[#4e6e56]"><Headphones className="h-4 w-4" /></span><div><p className="text-sm leading-6 text-[#475c4b]">{currentPrompt}</p><button type="button" onClick={speakPrompt} className="mt-1 text-[10px] font-semibold text-[#70816f] underline underline-offset-2">Listen again</button></div></div>}
        {error && <div role="alert" className="my-4 rounded-xl border border-[#d6b3a1] bg-[#f5e9e1] px-4 py-3 text-sm text-[#87533e]">{error}</div>}
        {now && <div role="status" className="my-4 flex items-center gap-2 text-xs text-[#647366]"><LoaderCircle className="h-3.5 w-3.5 animate-spin" />{now}…</div>}
        <div className="mt-6">{isComplete ? <div className="rounded-2xl bg-[#edf2e9] p-6 text-center"><CheckCircle2 className="mx-auto h-10 w-10 text-[#5c7c62]" /><p className="mt-3 font-serif text-3xl text-[#2d4a3b]">You’re ready to begin.</p><p className="mt-2 text-sm text-[#6d786b]">Your inventory and locations are waiting in etch.</p><Button onClick={() => setLocation("/inventory")}><ArrowRight className="h-4 w-4" /> Open inventory</Button></div> : renderStep()}</div>
        {current !== "terms" && current !== "intro" && !isComplete && <button type="button" onClick={skipCurrent} className="mt-5 text-xs font-medium text-[#838477] underline underline-offset-4">Skip this step for now</button>}
        <footer className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-[#e5ddcf] pt-5"><p className="text-[10px] text-[#898779]">Progress is saved to your account · {data.companyName || "Private setup"}</p><button type="button" onClick={() => void askHuman()} className="text-xs font-semibold text-[#60755f] underline underline-offset-4" data-testid="button-human-help">Ask a person to help</button></footer>
      </section>
    </div>
    {pendingSkip && <div role="dialog" aria-modal="true" aria-labelledby="skip-title" className="fixed inset-0 z-50 grid place-items-center bg-[#17251f]/35 p-4"><section className="w-full max-w-sm rounded-3xl border border-[#d9d0c1] bg-[#faf8f2] p-6 shadow-2xl"><p className="font-mono text-[10px] uppercase tracking-[.18em] text-[#a36a4e]">One quick check</p><h2 id="skip-title" className="mt-2 font-serif text-3xl text-[#263f34]">Skip {stepLabels[pendingSkip]}?</h2><p className="mt-2 text-sm leading-6 text-[#6b776b]">I’ll save that you skipped this step. You can return to it later in setup.</p><div className="mt-5 flex justify-end gap-2"><Button kind="quiet" onClick={() => setPendingSkip(null)}>Keep this step</Button><Button onClick={() => void confirmSkip()}>Skip once <ArrowRight className="h-4 w-4" /></Button></div></section></div>}
    <VanessaAssistant />
  </main>;
}
