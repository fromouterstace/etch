import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  getGetOnboardingAssistantStateQueryKey,
  getSearchOnboardingAddressesQueryKey,
  useGetOnboardingAssistantState,
  useAutoDistributeOnboardingInventory,
  useListOnboardingAssistantRoles,
  useSearchOnboardingAddresses,
  useUpdateOnboardingAssistantState,
  type OnboardingAssistantData,
  type OnboardingAssistantStep,
} from "@workspace/api-client-react";
import {
  ArrowLeft, ArrowRight, Banknote, Building2, Check, CheckCircle2, Clipboard, CreditCard,
  EyeOff, FileSpreadsheet, Gem, Globe2, Headphones, Landmark, LoaderCircle, Package, PackageCheck,
  MessageCircle, Pause, Play, ShieldCheck, Store, Upload, Volume2, VolumeX, Warehouse,
  type LucideIcon,
} from "lucide-react";
import { useOperator } from "@/lib/operator";
import { cn } from "@/lib/utils";
import { VanessaAssistant } from "@/components/vanessa-assistant";
import { DEFAULT_VANESSA_VOICE, fixedVoiceAudioUrl, savedSoundEnabled, savedVoiceId, saveSoundEnabled, saveVoiceId, type VanessaVoiceId } from "@/lib/vanessa-voice";
import "@/styles/vanessa-onboarding.css";

const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const apiUrl = (path: string) => `${API_BASE}${path}`;
const stages = ["intro", "payments", "warehouse", "inventory", "review", "distribution", "showroom", "terms"] as const;
type Step = (typeof stages)[number];
const optionalSteps = new Set<Step>(["payments", "inventory", "review", "distribution"]);
const notYetPayment = "Not yet, set this up later";
const stepLabels: Record<Step, string> = {
  intro: "Your company", payments: "Payment processing", warehouse: "Interactive warehouse", inventory: "Inventory source", review: "Review import", distribution: "Distribution", showroom: "Showroom", terms: "Ownership & policies",
};
const prompts: Record<Step, string> = {
  intro: "First, what should we call your company?",
  payments: "How do your customers usually pay you?",
  warehouse: "How is your business set up?",
  inventory: "Where does your inventory live today?",
  review: "Here's what I found. Does this look right?",
  distribution: "Want me to give every waiting slab a home?",
  showroom: "How should prices show on your public showroom?",
  terms: "Last step. Here's how your data works.",
};
const speechHelpers: Record<Step, string> = {
  intro: "Add your company details and a good address for your workspace.",
  payments: "Select every way customers pay; secure processor setup stays separate.",
  warehouse: "Choose the places and workflow that fit your operation.",
  inventory: "Pick the source that is easiest for you to share.",
  review: "Check the total, material groups, and sample before import.",
  distribution: "You can place slabs yourself now or let etch find available slots.",
  showroom: "Choose how customers will see pricing on your public link.",
  terms: "Your company owns its data; review the terms before you accept.",
};
const welcomeSpeech = "Welcome to etch. I'm Vanessa. I'll set up your stone operations with you, one step at a time. It takes about 10 minutes, and you can stop anytime.";
const finishSpeech = "You're all set. Your showroom is live, and I'll be in the navigation bar whenever you need me.";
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
  ["Location available", "Stored in a bay and slot, ready for sale."],
  ["Hold-out", "Set aside for an order or quote."],
  ["Out", "Cleared to leave or be sold."],
  ["Onward", "On its way to the next site, or in payment."],
] as const;
const setupRows = [
  { title: "Your business", description: "company details and how you get paid.", Icon: Building2 },
  { title: "Your stone", description: "bring in your inventory and place it in your warehouse.", Icon: Gem },
  { title: "Go live", description: "turn on your showroom and choose your policies.", Icon: CheckCircle2 },
] as const;
const paymentOptions = [
  { title: "Card online", description: "Accept cards through a secure processor.", Icon: CreditCard },
  { title: "Bank transfer (ACH)", description: "Collect payment directly from customers.", Icon: Landmark },
  { title: "Check", description: "Record checks as customer payments.", Icon: FileSpreadsheet },
  { title: "Cash", description: "Record cash payments.", Icon: Banknote },
  { title: notYetPayment, description: "Connect a processor whenever you are ready.", Icon: Package },
] as const;

function AnswerCard({
  title,
  description,
  Icon,
  selected,
  onClick,
  choiceType = "radio",
  testId,
}: {
  title: string;
  description: string;
  Icon: LucideIcon;
  selected: boolean;
  onClick: () => void;
  choiceType?: "radio" | "checkbox";
  testId?: string;
}) {
  return <button type="button" role={choiceType} aria-checked={selected} data-choice-card data-testid={testId} onClick={onClick}
    className={cn("flex min-h-[88px] w-full items-start justify-between gap-3 rounded-[14px] border bg-white p-4 text-left transition-colors", selected ? "border-2 border-[#234a40] bg-[#eaf3ec]" : "border-[#e5e7eb] hover:bg-[#f8faf8]")}>
    <span className="flex min-w-0 items-start gap-3">
      <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#f0f3ed] text-[#486353]"><Icon className="h-5 w-5" /></span>
      <span className="min-w-0"><strong className="block text-lg leading-6 text-[#263f34]">{title}</strong><span className="mt-1 block text-sm leading-5 text-[#667085]">{description}</span></span>
    </span>
    <span aria-hidden="true" className={cn("mt-1 grid h-5 w-5 shrink-0 place-items-center border", choiceType === "checkbox" ? "rounded" : "rounded-full", selected ? "border-[#234a40] bg-[#234a40] text-white" : "border-[#b8c0b9] bg-white")}>
      {selected && (choiceType === "checkbox" ? <Check className="h-3.5 w-3.5" /> : <span className="h-2 w-2 rounded-full bg-white" />)}
    </span>
  </button>;
}

type InventoryRow = {
  stoneClassName: string; speciesName: string; finishName: string; slabCount: number;
  lengthIn: number; widthIn: number; salesQuotePrice: number | null; supplierName: string; notes: string;
  facilityWhId?: 1 | 2; bundleCode?: string; blockCode?: string; imageUrls?: string[];
  slabDetails?: Array<{ slabNo?: string; blockCode?: string; bundleCode?: string; lengthIn: number; widthIn: number; imageUrl?: string | null }>;
};
type AuditReply = { summary?: string; items?: InventoryRow[] };

function Button({ children, onClick, disabled, kind = "primary", type = "button", className }: { children: ReactNode; onClick?: () => void; disabled?: boolean; kind?: "primary" | "quiet"; type?: "button" | "submit"; className?: string }) {
  return <button type={type} onClick={onClick} disabled={disabled} className={cn("inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold transition-transform disabled:cursor-not-allowed disabled:opacity-45", kind === "primary" ? "bg-[#234a40] text-white hover:-translate-y-0.5 hover:bg-[#1b3a31]" : "border border-[#d8cebc] bg-[#fffdf8] text-[#42574d] hover:bg-[#eee9df]", className)}>{children}</button>;
}
function Input({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return <label className="block space-y-1.5"><span className="text-xs font-semibold text-[#526256]">{label}</span><input {...props} className={cn("h-12 w-full rounded-xl border border-[#d9d1c3] bg-[#fffdf9] px-3.5 text-sm text-[#263c33] outline-none placeholder:text-[#9c9a8d] focus:border-[#718b7c] focus:ring-2 focus:ring-[#718b7c]/15", props.className)} /></label>;
}
function TextArea({ label, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string }) {
  return <label className="block space-y-1.5"><span className="text-xs font-semibold text-[#526256]">{label}</span><textarea {...props} className={cn("w-full rounded-xl border border-[#d9d1c3] bg-[#fffdf9] px-3.5 py-3 text-sm text-[#263c33] outline-none placeholder:text-[#9c9a8d] focus:border-[#718b7c] focus:ring-2 focus:ring-[#718b7c]/15", props.className)} /></label>;
}
function handleChoiceKeyboard(event: KeyboardEvent<HTMLFieldSetElement>, continueStep: () => void) {
  if (event.key === "Enter") {
    event.preventDefault();
    continueStep();
    return;
  }
  const directions: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
  const direction = directions[event.key];
  if (!direction) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-choice-card]"));
  const currentIndex = buttons.indexOf(event.target as HTMLButtonElement);
  if (currentIndex < 0 || !buttons.length) return;
  event.preventDefault();
  buttons[(currentIndex + direction + buttons.length) % buttons.length]?.focus();
}

export default function VanessaOnboardingPage() {
  const [, setLocation] = useLocation();
  const { organization, authLoading, isAuthenticated } = useOperator();
  const qc = useQueryClient();
  const stateQuery = useGetOnboardingAssistantState();
  const rolesQuery = useListOnboardingAssistantRoles();
  const update = useUpdateOnboardingAssistantState();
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
  const [voiceId, setVoiceId] = useState<VanessaVoiceId>(DEFAULT_VANESSA_VOICE);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const [welcome, setWelcome] = useState(false);
  const [soundMode, setSoundMode] = useState<"sound" | "captions">("captions");
  const [businessTypeChoice, setBusinessTypeChoice] = useState("");
  const [paymentMethods, setPaymentMethods] = useState<string[]>([]);
  const [inventorySourceChoice, setInventorySourceChoice] = useState("");
  const [distributionMode, setDistributionMode] = useState<"" | "automatic" | "manual">("");
  const [tourOpen, setTourOpen] = useState(false);
  const [emailConflict, setEmailConflict] = useState(false);
  const questionRef = useRef<HTMLHeadingElement | null>(null);
  const [humanHelp, setHumanHelp] = useState(false);
  const [pendingSkip, setPendingSkip] = useState<Step | null>(null);
  const persistTimer = useRef<number | null>(null);
  const previousVoiceStep = useRef(current);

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
    setError("");
    if (key === "email") setEmailConflict(false);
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
    setWelcome(state.currentStep === "intro" && !state.completedSteps.includes("intro"));
    setVoiceId(savedVoiceId());
    const sound = savedSoundEnabled();
    setSoundMode(sound ? "sound" : "captions");
    setVoiceOn(false);
    setInitialized(true);
  }, [state, stateQuery.data?.user, organization?.name, initialized]);

  useEffect(() => {
    questionRef.current?.focus();
  }, [current, welcome, isComplete]);

  useEffect(() => () => {
    audioRef.current?.pause();
    if (audioUrlRef.current?.startsWith("blob:")) URL.revokeObjectURL(audioUrlRef.current);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const returnedFromOAuth = params.has("stripe_oauth") || params.has("square_oauth");
    if (!returnedFromOAuth || current !== "payments" || !state) return;
    void paymentStatusQuery.refetch().finally(() => {
      window.history.replaceState({}, "", window.location.pathname);
    });
  }, [current, state, paymentStatusQuery.refetch]);

  useEffect(() => {
    if (current === "payments" && paymentStatusQuery.isError) {
      setError("Secure connection status is unavailable. You can skip this step and return to Settings.");
    }
  }, [current, paymentStatusQuery.isError]);
  useEffect(() => {
    if (addressQueryResult.isError) setError("Address suggestions are unavailable. You can enter the address manually.");
  }, [addressQueryResult.isError]);

  const activeIndex = Math.max(0, stages.indexOf(current));
  const progress = isComplete ? 100 : Math.round((activeIndex / (stages.length - 1)) * 100);
  const currentPrompt = prompts[current];
  const connectedProcessor = paymentStatusQuery.data?.stripe.connected
    ? paymentStatusQuery.data.stripe.displayName || "Stripe"
    : paymentStatusQuery.data?.square.connected
      ? paymentStatusQuery.data.square.displayName || "Square"
      : "";
  const processorConnected = Boolean(connectedProcessor);
  const playPrompt = async (force = false) => {
    setError("");
    try {
      if (audioRef.current && !audioRef.current.paused) {
        if (!force) {
          audioRef.current.pause();
          setVoiceOn(false);
          return;
        }
        audioRef.current.pause();
      }
      const step = welcome ? "welcome" : isComplete ? "complete" : current;
      const url = fixedVoiceAudioUrl(step, voiceId);
      if (audioUrlRef.current?.startsWith("blob:")) URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => setVoiceOn(false);
      audio.onerror = () => { setVoiceOn(false); setError("Audio is unavailable. Vanessa’s words remain here to read."); };
      await audio.play();
      setVoiceOn(true);
    } catch {
      setVoiceOn(false);
      setError("Audio is unavailable. Vanessa’s words remain here to read.");
    }
  };
  const setSoundModeAndPersist = (mode: "sound" | "captions") => {
    setSoundMode(mode);
    const enabled = mode === "sound";
    setVoiceOn(false);
    saveSoundEnabled(enabled);
    saveVoiceId(voiceId);
    if (!enabled) {
      audioRef.current?.pause();
      setVoiceOn(false);
    }
  };
  useEffect(() => {
    if (previousVoiceStep.current !== current) {
      previousVoiceStep.current = current;
      if (soundMode === "sound" && !welcome && !isComplete) void playPrompt(true);
    }
  }, [current, soundMode, welcome, isComplete]);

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
      if (!response.ok) {
        if (response.status === 409 || /already (registered|exists)|email.+(used|exists|taken)|duplicate/i.test(result.error ?? "")) {
          setEmailConflict(true);
          throw new Error("That email already belongs to an etch workspace. Try another email, or sign in to that workspace instead.");
        }
        throw new Error("We couldn’t create your workspace. Please check your details and try again.");
      }
      setEmailConflict(false);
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
    if (!businessTypeChoice) {
      setError("Choose the setup that best matches your business.");
      return;
    }
    if (!warehouseName.trim() || !storefrontName.trim()) {
      setError("Add a name for both working locations.");
      return;
    }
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
      if (distributionMode === "manual") {
        await goNext("showroom", nextData);
        return;
      }
      if (!values.inventorySeededAt && !data.inventorySeededAt) {
        await goNext("showroom", nextData);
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
      setError("");
    } catch (caught) { setErrorMessage(caught); }
    finally { setBusyLabel(""); }
  };
  const copyShowroom = async () => {
    if (!values.showroomUrl) return;
    try { await navigator.clipboard.writeText(values.showroomUrl); setShowroomLinkCopied(true); window.setTimeout(() => setShowroomLinkCopied(false), 1800); }
    catch { setError("Copy isn’t available here. Select the showroom link and copy it."); }
  };
  const skipCurrent = () => {
    if (!optionalSteps.has(current)) return;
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
  const saveAndExit = async () => {
    try {
      setError("");
      await saveAssistant("save", current, values);
      setLocation(organization || values.organizationSlug ? "/warehouse" : "/");
    } catch (caught) { setErrorMessage(caught); }
  };
  const continueCurrent = () => {
    if (welcome) {
      if (soundMode === "sound") void playPrompt(true);
      setWelcome(false);
      return;
    }
    if (current === "intro" || current === "warehouse" || current === "showroom") {
      document.querySelector<HTMLFormElement>(".vanessa-step-form")?.requestSubmit();
    } else if (current === "inventory") {
      if (inventorySourceChoice === "fresh") {
        setManualEntry(true);
        void reviewManualInventory();
      }
      else void reviewInventory();
    } else if (current === "review") {
      if (showImport) void approveAndImport();
      else skipCurrent();
    } else if (current === "payments") {
      if (paymentMethods.includes(notYetPayment)) void skipPayments();
      else if (paymentMethods.length > 0) void goNext("warehouse", { ...values, processorConnected, contactRequested: humanHelp });
    } else if (current === "distribution") {
      void saveDistribution();
    } else if (current === "terms") {
      void finish();
    }
  };
  const canContinue = () => {
    if (welcome) return true;
    if (current === "intro") {
      return Boolean(values.firstName?.trim() && values.lastName?.trim() && values.email?.trim() && values.phoneNumber?.trim() && values.companyName?.trim() && values.companyAddress?.trim() && values.roleCode);
    }
    if (current === "payments") return paymentMethods.length > 0;
    if (current === "warehouse") return Boolean(businessTypeChoice && warehouseName.trim() && storefrontName.trim());
    if (current === "inventory") {
      if (!consent || !inventorySourceChoice) return false;
      if (inventorySourceChoice === "website") return Boolean(values.inventoryUrl?.trim());
      if (inventorySourceChoice === "spreadsheet") return Boolean(fileName || inventoryText.trim());
      if (inventorySourceChoice === "system") return Boolean(values.inventoryUrl?.trim() || inventoryText.trim());
      return Boolean(manualStone.trim() && Number(manualSlabCount) > 0 && Number(manualLength) > 0 && Number(manualWidth) > 0);
    }
    if (current === "review") return !showImport || reviewConfirmed;
    if (current === "distribution") return Boolean(distributionMode);
    if (current === "terms") return accepted.length === policyRows.length;
    return true;
  };

  if (stateQuery.isLoading || rolesQuery.isLoading || !initialized) {
    return <main className="vanessa-shell grid min-h-[100dvh] place-items-center p-6"><div className="w-full max-w-3xl space-y-4 rounded-[28px] border border-[#ded5c6] bg-[#faf8f2] p-8"><div className="h-4 w-28 animate-pulse rounded bg-[#e6dfd1]" /><div className="h-10 w-2/3 animate-pulse rounded bg-[#e6dfd1]" /><div className="h-40 animate-pulse rounded-2xl bg-[#eee8dc]" /></div></main>;
  }
  if (stateQuery.isError || rolesQuery.isError) {
    return <main className="vanessa-shell grid min-h-[100dvh] place-items-center p-6"><section role="alert" className="max-w-lg rounded-3xl border border-[#d7bd7e] bg-[#f8f0dc] p-8 text-[#6b5628]"><p className="font-mono text-xs uppercase tracking-[.18em]">Vanessa</p><h1 className="mt-3 font-serif text-4xl">We couldn’t open setup.</h1><p className="mt-3 text-sm leading-6">Your details are safe. Try loading the onboarding state again.</p><Button onClick={() => { void stateQuery.refetch(); void rolesQuery.refetch(); }}><ArrowRight className="h-4 w-4" /> Retry</Button></section></main>;
  }
  const currentRoleCode = values.roleCode ?? "";
  const showImport = current === "review" && Boolean(values.inventoryItems?.length);
  const totalSlabs = values.inventoryItems?.reduce((sum, item) => sum + item.slabCount, 0) ?? 0;
  const materialGroups = Object.entries((values.inventoryItems ?? []).reduce<Record<string, number>>((groups, item) => {
    groups[item.speciesName] = (groups[item.speciesName] ?? 0) + item.slabCount;
    return groups;
  }, {})).sort((first, second) => second[1] - first[1]).slice(0, 3).map(([name, slabs]) => ({ name, slabs }));
  const now = busyLabel || (update.isPending ? "Saving this step" : "");
  const renderStep = () => {
    switch (current) {
      case "intro":
        return <form onSubmit={submitIntro} className="vanessa-step-form space-y-5 rounded-2xl border border-[#e5e7eb] bg-white p-5 sm:p-6">
          <div className="space-y-3"><p className="text-xs font-semibold tracking-[.08em] text-[#526256]">YOUR DETAILS</p><div className="grid gap-4 md:grid-cols-2"><Input label="First name" autoComplete="given-name" value={values.firstName ?? ""} onChange={(e) => updateData("firstName", e.target.value)} data-testid="input-first-name" /><Input label="Last name" autoComplete="family-name" value={values.lastName ?? ""} onChange={(e) => updateData("lastName", e.target.value)} data-testid="input-last-name" /><Input label="Work email" type="email" autoComplete="email" value={values.email ?? ""} onChange={(e) => updateData("email", e.target.value)} className={emailConflict ? "border-amber-700 ring-2 ring-amber-200" : undefined} data-testid="input-email" /><Input label="Phone number" type="tel" autoComplete="tel" value={values.phoneNumber ?? ""} onChange={(e) => updateData("phoneNumber", e.target.value)} data-testid="input-phone" /></div></div>
          <div className="space-y-3"><p className="text-xs font-semibold tracking-[.08em] text-[#526256]">COMPANY DETAILS</p><Input label="Company name" autoComplete="organization" value={values.companyName ?? ""} onChange={(e) => updateData("companyName", e.target.value)} data-testid="input-company-name" />
          <div className="relative">
            <Input label="Company address" placeholder="Start typing a street address" autoComplete="street-address" value={values.companyAddress ?? ""} onFocus={() => setAddressSuggestionsOpen(true)} onChange={(e) => { updateData("companyAddress", e.target.value); setAddressQuery(e.target.value); setAddressSuggestionsOpen(true); }} data-testid="input-company-address" />
            {addressSuggestionsOpen && debouncedAddress.trim().length >= 3 && Boolean(addressQueryResult.data?.suggestions.length) && <div role="listbox" aria-label="Address suggestions" className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-[#d9d1c3] bg-[#fffdf9] p-1 shadow-xl">{addressQueryResult.data?.suggestions.map((suggestion) => <button type="button" role="option" aria-selected={false} key={`${suggestion.latitude}-${suggestion.longitude}-${suggestion.displayName}`} onClick={() => { updateData("companyAddress", suggestion.displayName); setAddressQuery(suggestion.displayName); setAddressSuggestionsOpen(false); }} className="block w-full rounded-lg px-3 py-2.5 text-left text-xs leading-5 text-[#405447] hover:bg-[#edf0e7]" data-testid="button-address-suggestion">{suggestion.displayName}</button>)}</div>}
            {addressSuggestionsOpen && debouncedAddress.trim().length >= 3 && addressQueryResult.isFetching && <p role="status" className="absolute z-20 mt-1 w-full rounded-lg bg-[#fffdf9] px-3 py-2 text-xs text-[#778173] shadow">Searching OpenStreetMap…</p>}
          </div>
          <p className="-mt-3 text-[11px] leading-4 text-[#858477]">Search suggestions are provided by OpenStreetMap; your address query is sent to that service. You can also enter the full address manually.</p>
          <div className="grid gap-4 md:grid-cols-2"><Input label="Company website (optional)" type="url" placeholder="https://" autoComplete="url" value={values.websiteUrl ?? ""} onChange={(e) => updateData("websiteUrl", e.target.value)} data-testid="input-website" />
            <label className="block space-y-1.5"><span className="text-xs font-semibold text-[#526256]">Your role</span><select value={currentRoleCode} onChange={(e) => updateData("roleCode", e.target.value)} className="h-12 w-full rounded-xl border border-[#d9d1c3] bg-[#fffdf9] px-3 text-sm outline-none focus:border-[#718b7c]" data-testid="select-role"><option value="">Choose a role</option>{(rolesQuery.data?.roles ?? []).slice().sort((a, b) => a.sortOrder - b.sortOrder).map((role) => <option value={role.roleCode} key={role.roleCode}>{role.name}</option>)}</select></label></div>
          </div>
          {currentRoleCode && <p className="text-xs leading-5 text-[#7a8074]">{rolesQuery.data?.roles.find((role) => role.roleCode === currentRoleCode)?.description}</p>}
          <div className="rounded-2xl border border-[#e0d7c7] bg-[#f1eee5] p-4"><div className="flex items-start gap-3"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#567262]" /><p className="text-xs leading-5 text-[#5c695d]">Your company owns the data you bring to etch. We use it to organize your operations; you remain in control of your inventory and showroom information.</p></div></div>
          <div className="vanessa-step-actions flex justify-end"><Button type="submit" disabled={Boolean(now) || !rolesQuery.data?.roles.length || !canContinue()}>{now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}{now || "Continue"}<ArrowRight className="h-4 w-4" /></Button></div>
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
           {manualEntry && <div className="space-y-3 rounded-2xl border border-[#ded5c6] bg-[#fffdf9] p-4"><p className="text-xs leading-5 text-[#667267]">Add a small starting set. You can review and correct it before anything is imported.</p><div className="grid gap-3 md:grid-cols-2"><Input label="Stone name" value={manualStone} onChange={(e) => setManualStone(e.target.value)} /><Input label="Stone class" value={manualClass} onChange={(e) => setManualClass(e.target.value)} /><Input label="Finish" value={manualFinish} onChange={(e) => setManualFinish(e.target.value)} /><Input label="Lot / bundle code (optional)" value={manualLotCode} onChange={(e) => setManualLotCode(e.target.value)} /><Input label="Number of slabs" type="number" min="1" max="5000" value={manualSlabCount} onChange={(e) => setManualSlabCount(e.target.value)} /><Input label="Length in inches" type="number" min="1" value={manualLength} onChange={(e) => setManualLength(e.target.value)} /><Input label="Width in inches" type="number" min="1" value={manualWidth} onChange={(e) => setManualWidth(e.target.value)} /><Input label="Photo URL (optional)" type="url" placeholder="https://" value={manualPhotoUrl} onChange={(e) => setManualPhotoUrl(e.target.value)} /></div><Button disabled={!consent || Boolean(now)} onClick={() => void reviewManualInventory()}>{now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}{now || "Review manual entry"}</Button></div>}
           <div className="vanessa-step-actions flex justify-between"><Button kind="quiet" onClick={() => void goBack()}><ArrowLeft className="h-4 w-4" /> Back</Button><Button disabled={!canContinue() || Boolean(now)} onClick={continueCurrent}>{now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}{now || "Continue"}</Button></div></div>;
      case "review":
        return <div className="space-y-5"><div className="rounded-2xl bg-[#f0ece1] p-4"><p className="text-sm leading-6 text-[#566456]">{values.inventorySummary ?? "Here’s the inventory review. Check the material and quantities before import."}</p><p className="mt-2 font-mono text-xs text-[#738071]">{values.inventorySourceName || values.inventoryUrl || "Shared inventory source"} · {values.inventoryItems?.length ?? 0} inventory groups · {totalSlabs.toLocaleString()} slabs</p></div>
           <div className="grid gap-3 md:grid-cols-2"><div className="rounded-xl border border-[#ded5c6] bg-[#fffdf9] p-4"><p className="text-xs font-semibold text-[#526256]">Total slabs</p><p className="mt-1 font-serif text-3xl text-[#30473b]">{totalSlabs.toLocaleString()}</p></div><div className="rounded-xl border border-[#ded5c6] bg-[#fffdf9] p-4"><p className="text-xs font-semibold text-[#526256]">Top material groups</p>{materialGroups.length ? <ul className="mt-2 space-y-1 text-sm text-[#405448]">{materialGroups.map((group) => <li key={group.name} className="flex justify-between gap-2"><span>{group.name}</span><span className="font-mono">{group.slabs.toLocaleString()}</span></li>)}</ul> : <p className="mt-2 text-sm text-[#778074]">No material groups found yet.</p>}</div></div>
           {values.inventoryItems?.[0] && <div className="rounded-xl border border-[#ded5c6] bg-[#fffdf9] p-4"><p className="mb-3 text-xs font-semibold text-[#526256]">One sample slab</p><div className="flex items-center gap-3">{(values.inventoryItems[0].slabDetails?.find((slab) => slab.imageUrl)?.imageUrl ?? values.inventoryItems[0].imageUrls?.[0]) ? <img src={values.inventoryItems[0].slabDetails?.find((slab) => slab.imageUrl)?.imageUrl ?? values.inventoryItems[0].imageUrls?.[0]} alt={`Sample ${values.inventoryItems[0].speciesName} slab`} className="h-20 w-24 rounded-lg object-cover" /> : <div className="grid h-20 w-24 place-items-center rounded-lg bg-[#f0ece1] text-xs text-[#778074]">Sample</div>}<div><p className="font-semibold text-[#405448]">{values.inventoryItems[0].speciesName}</p><p className="mt-1 text-xs text-[#778074]">{values.inventoryItems[0].finishName} · {values.inventoryItems[0].lengthIn} × {values.inventoryItems[0].widthIn} in</p></div></div></div>}
            <div className="flex flex-wrap gap-2"><Button kind={reviewConfirmed ? "primary" : "quiet"} onClick={() => setReviewConfirmed(true)} aria-pressed={reviewConfirmed}>Looks right</Button><Button kind="quiet" onClick={() => { setReviewConfirmed(false); void goBack(); }}>Fix something</Button></div>
          <div className="rounded-2xl border border-[#d9d1c3] bg-[#fffdf9] p-4 text-xs leading-5 text-[#5f6b60]"><strong className="block text-sm text-[#405448]">Why we’re methodical</strong><p className="mt-1">SlabWare data leakage is why consent, careful counts, and a clear record matter. “The more scientific you are about something, the more likely it is to work.”</p><p className="mt-2"><strong>Own your data.</strong> I care about data integrity, and I know you do too. The QBR string helps etch connect its features; it does not give etch ownership of your data. You own it.</p></div>
           {showImport ? <div id="review-inventory-table" tabIndex={-1} className="overflow-x-auto rounded-2xl border border-[#ded5c6] bg-[#fffdf9]"><table className="min-w-[620px] w-full text-left text-xs"><thead className="bg-[#f1eee5] text-[#68786d]"><tr>{["Stone", "Finish", "Slabs", "Dimensions", "Supplier"].map((cell) => <th key={cell} className="px-3 py-3 font-semibold">{cell}</th>)}</tr></thead><tbody>{values.inventoryItems?.map((item, i) => <tr key={`${item.speciesName}-${i}`} className="border-t border-[#eee9df]"><td className="px-3 py-3"><strong className="block text-[#31493d]">{item.speciesName}</strong><span className="text-[#8a887c]">{item.stoneClassName}</span></td><td className="px-3 py-3">{item.finishName}</td><td className="px-3 py-3 font-mono">{item.slabCount}</td><td className="px-3 py-3">{item.lengthIn} × {item.widthIn} in</td><td className="px-3 py-3">{item.supplierName || "—"}</td></tr>)}</tbody></table></div> : <div className="rounded-2xl border border-[#d9d1c3] bg-[#fffdf9] p-5 text-sm text-[#6b7468]">No inventory rows were found in this source. You can skip import and continue setup.</div>}
          {showImport && <div className="space-y-2"><p className="text-xs font-semibold text-[#526256]">Choose the starting site for each inventory group</p>{values.inventoryItems?.map((item, index) => {
            const sampleImage = item.slabDetails?.find((slab) => slab.imageUrl)?.imageUrl ?? item.imageUrls?.[0];
            return <div key={`${item.speciesName}-${item.bundleCode ?? ""}-${index}`} className="flex flex-wrap items-center gap-3 rounded-xl border border-[#ded5c6] bg-[#fffdf9] p-3">
              {sampleImage ? <img src={sampleImage} alt={`Sample ${item.speciesName} slab`} loading="lazy" referrerPolicy="no-referrer" className="h-12 w-16 rounded-lg object-cover" /> : <span className="grid h-12 w-16 place-items-center rounded-lg bg-[#f0ece1] text-[10px] text-[#8a887c]">No photo</span>}
              <span className="min-w-0 flex-1"><strong className="block truncate text-sm text-[#31493d]">{item.speciesName}{item.bundleCode ? ` · ${item.bundleCode}` : ""}</strong><span className="text-xs text-[#818275]">{item.slabCount} slabs · {item.finishName}</span></span>
              <select value={item.facilityWhId ?? 1} onChange={(event) => setInventorySite(index, Number(event.target.value) === 2 ? 2 : 1)} aria-label={`Site for ${item.speciesName}`} className="rounded-lg border border-[#d9d1c3] bg-[#fffdf9] px-2 py-2 text-xs" data-testid={`select-inventory-site-${index}`}><option value={1}>{warehouseName}</option><option value={2}>{storefrontName}</option></select>
            </div>;
          })}</div>}
           <div className="vanessa-step-actions flex flex-wrap justify-between gap-3"><Button kind="quiet" onClick={() => void goBack()}><ArrowLeft className="h-4 w-4" /> Back</Button><div className="flex gap-2"><Button kind="quiet" onClick={skipCurrent}>Continue without import</Button>{showImport && <Button disabled={!reviewConfirmed || Boolean(now)} onClick={() => void approveAndImport()}>{now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <PackageCheck className="h-4 w-4" />}{now || "Approve & import"}</Button>}</div></div></div>;
      case "warehouse":
        return <form onSubmit={saveFacility} className="vanessa-step-form space-y-5"><div className="rounded-2xl border border-[#ded5c6] bg-[#f3f0e7] p-4"><p className="flex items-center gap-2 text-sm font-semibold text-[#3d5547]"><Warehouse className="h-4 w-4" /> One interactive warehouse, connected end to end</p><p className="mt-2 text-xs leading-5 text-[#738071]">Procurement, operations, warehouse, sales, marketing, and finance work from one shared view. etch connects Accounts Payable and Accounts Receivable to detailed line-item reporting. Site 1 is your private warehouse; Site 2 is your public showroom.</p></div>
          <fieldset onKeyDown={(event) => handleChoiceKeyboard(event, continueCurrent)} className="space-y-2"><legend className="text-xs font-semibold text-[#526256]">Choose your setup</legend><div role="radiogroup" aria-label="Business setup" className="grid grid-cols-1 gap-3 md:grid-cols-2">{[{ value: "showroom", title: "Showroom only", description: "A customer-facing showroom.", Icon: Store }, { value: "both", title: "Showroom and warehouse", description: "A public showroom plus a private worksite.", Icon: Warehouse }, { value: "own", title: "I import my own stone", description: "Start with the stone you already source.", Icon: Package }].map(({ value, title, description, Icon }) => <AnswerCard key={value} title={title} description={description} Icon={Icon} selected={businessTypeChoice === value} onClick={() => setBusinessTypeChoice(value)} testId={`card-business-type-${value}`} />)}</div></fieldset>
          <div className="grid gap-3 md:grid-cols-[1fr_auto]"><Input label="Primary warehouse" value={warehouseName} onChange={(e) => setWarehouseName(e.target.value)} data-testid="input-warehouse-name" /><div className="self-end rounded-xl bg-[#eee9df] px-4 py-3 text-xs text-[#677367]">Site 1<br /><span className="font-mono text-[#31493d]">Warehouse</span></div></div><div className="grid gap-3 md:grid-cols-[1fr_auto]"><Input label="Showroom / customer-facing location" value={storefrontName} onChange={(e) => setStorefrontName(e.target.value)} data-testid="input-facility-showroom" /><div className="self-end rounded-xl bg-[#eee9df] px-4 py-3 text-xs text-[#677367]">Site 2<br /><span className="font-mono text-[#31493d]">Showroom</span></div></div>
          <div className="rounded-2xl border border-[#ded5c6] bg-[#fffdf9] p-4"><p className="text-xs font-semibold text-[#405448]">Here's how your yard works</p><div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">{lifecycleRows.map(([name, description], index) => <div key={name} className="rounded-lg bg-[#f6f3ec] p-2"><p className="text-[9px] font-mono text-[#899184]">0{index + 1}</p><strong className="text-[11px] text-[#405448]">{name}</strong><p className="mt-1 text-[10px] leading-4 text-[#778074]">{description}</p></div>)}</div></div>
          <div className="rounded-2xl border border-[#ded5c6] bg-[#f3f0e7] p-4"><p className="flex items-center gap-2 text-sm font-semibold text-[#3d5547]"><Warehouse className="h-4 w-4" /> A place for each slab</p><p className="mt-2 text-xs leading-5 text-[#738071]">Location names are the language your team will see. etch keeps the underlying identifiers out of the walkthrough.</p></div>
          <div className="vanessa-step-actions flex justify-between"><Button kind="quiet" onClick={() => void goBack()}><ArrowLeft className="h-4 w-4" /> Back</Button><Button type="submit" disabled={!businessTypeChoice || !warehouseName.trim() || !storefrontName.trim() || Boolean(now)}>Continue <ArrowRight className="h-4 w-4" /></Button></div></form>;
      case "distribution":
        return <div className="space-y-5"><div className="rounded-2xl border border-[#d9d1c3] bg-[#fffdf9] p-5"><p className="font-serif text-2xl text-[#2b4438]">One lifecycle at every site</p><p className="mt-1 text-xs leading-5 text-[#7a8074]">Stone comes in, gets checked, waits, gets a home, gets claimed, leaves, and moves on—at every site, every time.</p><div className="mt-4 grid gap-2 md:grid-cols-2">{lifecycleRows.map(([name, description], index) => <div key={name} className="rounded-xl border border-[#ece7dd] bg-[#fbfaf7] p-3"><p className="text-[10px] font-mono text-[#899184]">{String(index + 1).padStart(2, "0")}</p><strong className="text-xs text-[#405448]">{name}</strong><p className="mt-1 text-xs leading-5 text-[#778074]">{description}</p></div>)}</div></div>
          <p className="text-sm leading-6 text-[#647166]">Site 1 is your nonpublic warehouse. Site 2 is your public-facing showroom. Imported inventory starts in that site’s Hold-in stage; this step places each reviewed slab in an available den slot. You can rename zones and bays later.</p>
          {values.autoDistributionSummary && <div className="rounded-xl border border-[#d9d1c3] bg-[#edf2e9] p-4 text-sm text-[#465a4a]"><strong>Inventory placed</strong><p className="mt-1 text-xs">{values.autoDistributionSummary.distributedSlabs.toLocaleString()} slabs across {values.autoDistributionSummary.distributedBundles.toLocaleString()} bundles.</p><p className="mt-1 text-xs">{values.autoDistributionSummary.bySite.map((site) => `${site.whId === 1 ? warehouseName : storefrontName}: ${site.slabs} slabs in ${site.denCount} dens`).join(" · ")}</p></div>}
          <div className="rounded-xl border border-[#dfd3bf] bg-[#f4efe4] p-4 text-xs leading-5 text-[#6e705f]"><strong className="font-semibold text-[#495b4c]">Financial staging is separate from physical sites.</strong> In the 1-3-7 Double Play, 0.0.0 and 3.0.0 are financial staging dens; 0.0.1 is Accounts Payable and 3.0.1 is Accounts Receivable. They are not additional warehouses or steps in the physical inventory flow.</div>
           <div className="vanessa-step-actions flex justify-between"><Button kind="quiet" onClick={() => void goBack()}><ArrowLeft className="h-4 w-4" /> Back</Button><Button disabled={!distributionMode || Boolean(now)} onClick={() => void saveDistribution()}>{now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}{values.inventorySeededAt || data.inventorySeededAt ? "Continue" : "Continue without import"} <ArrowRight className="h-4 w-4" /></Button></div></div>;
      case "showroom":
        return <form onSubmit={saveShowroom} className="vanessa-step-form space-y-5"><div className="rounded-2xl border border-[#d8cebc] bg-[#fffdf9] p-5"><div className="flex items-start gap-3"><Store className="mt-1 h-5 w-5 text-[#71836f]" /><div className="min-w-0 flex-1"><p className="text-xs font-semibold text-[#68766b]">Your private workspace link</p><p className="mt-1 break-all font-mono text-sm text-[#31493d]">{values.showroomUrl || (values.organizationSlug ? `${window.location.origin}/showroom/${values.organizationSlug}` : "Your link will appear once the workspace is ready.")}</p></div></div><div className="mt-4 flex justify-end"><Button kind="quiet" onClick={copyShowroom}><Clipboard className="h-4 w-4" />{showroomLinkCopied ? "Copied" : "Copy showroom link"}</Button></div><p className="mt-3 text-[11px] leading-5 text-[#8a887c]">The link is shown only here. Vanessa never sends it to anyone for you.</p></div>
          <fieldset onKeyDown={(event) => handleChoiceKeyboard(event, continueCurrent)} className="space-y-2"><legend className="text-xs font-semibold text-[#526256]">Choose your price display</legend><div role="radiogroup" aria-label="Showroom price display" className="grid gap-3 md:grid-cols-2">{[{ value: "public", title: "Show prices", description: "Display prices on your public showroom.", Icon: Globe2 }, { value: "hidden", title: "Hide prices", description: "Keep prices out of the public showroom.", Icon: EyeOff }, { value: "quote_only", title: "Request a quote", description: "Invite customers to request pricing.", Icon: MessageCircle }].map(({ value, title, description, Icon }) => <AnswerCard key={value} title={title} description={description} Icon={Icon} selected={(values.showroomPriceVisibility ?? "quote_only") === value} onClick={() => updateData("showroomPriceVisibility", value as "public" | "hidden" | "quote_only")} />)}</div></fieldset>
          <div className="vanessa-step-actions flex justify-between"><Button kind="quiet" onClick={() => void goBack()}><ArrowLeft className="h-4 w-4" /> Back</Button><Button type="submit" disabled={Boolean(now)}>{now || "Save showroom"}<ArrowRight className="h-4 w-4" /></Button></div></form>;
      case "payments":
        return <div className="space-y-5"><div className="rounded-2xl border border-[#d9d1c3] bg-[#f2efe5] p-4"><div className="flex items-start gap-3"><ShieldCheck className="mt-0.5 h-4 w-4 text-[#557262]" /><p className="text-xs leading-5 text-[#677268]">Vanessa will never ask for or store payment credentials in conversation. Connection happens only in the secure payment flow; you can manage it later in Settings.</p></div></div>
          <fieldset onKeyDown={(event) => handleChoiceKeyboard(event, continueCurrent)} className="space-y-2"><legend className="text-xs font-semibold text-[#526256]">How do your customers usually pay?</legend><div role="group" aria-label="Payment methods" className="grid grid-cols-1 gap-3 md:grid-cols-2">{paymentOptions.map(({ title, description, Icon }) => { const selected = paymentMethods.includes(title); return <AnswerCard key={title} title={title} description={description} Icon={Icon} choiceType="checkbox" selected={selected} onClick={() => setPaymentMethods((selectedMethods) => selected ? selectedMethods.filter((item) => item !== title) : title === notYetPayment ? [notYetPayment] : [...selectedMethods.filter((item) => item !== notYetPayment), title])} />; })}</div></fieldset>
          {paymentMethods.includes("Card online") && <div className="space-y-3 rounded-2xl border border-[#ded5c6] bg-[#fffdf9] p-4"><p className="text-sm font-semibold text-[#405448]">Connect your processor</p>
          {paymentStatusQuery.isLoading && <div className="grid gap-3 md:grid-cols-2" aria-label="Checking processor availability"><div className="h-32 animate-pulse rounded-2xl bg-[#e9e3d7]" /><div className="h-32 animate-pulse rounded-2xl bg-[#e9e3d7]" /></div>}
          {processorConnected ? <div className="flex items-center gap-3 rounded-xl border border-[#cddacb] bg-[#edf3e9] p-4"><CheckCircle2 className="h-5 w-5 text-[#587c61]" /><p className="text-sm text-[#435c49]">{connectedProcessor} is connected to this workspace.</p></div> : paymentStatusQuery.data && <div className="grid gap-3 md:grid-cols-2">
            {(["stripe", "square"] as const).map((processor) => {
              const status = paymentStatusQuery.data?.[processor];
              const title = processor === "stripe" ? "Stripe" : "Square";
              const canConnect = Boolean(status?.configured && status.canManage);
              return <button type="button" key={processor} disabled={!canConnect} onClick={() => startProcessor(processor)} className="rounded-2xl border border-[#d9d1c3] bg-[#fffdf9] p-5 text-left disabled:cursor-not-allowed disabled:opacity-55">
                <span className="font-mono text-xs uppercase tracking-wider text-[#a16b4f]">{canConnect ? "Connect securely" : status?.canManage ? "Not available yet" : "Workspace admin only"}</span><strong className="mt-2 block font-serif text-2xl text-[#30473b]">{title}</strong><span className="mt-2 block text-xs leading-5 text-[#7c8175]">{canConnect ? "Continue to secure authorization. Credentials stay outside Vanessa." : status?.canManage ? `${title} Connect is not configured by etch yet. You can set it up later in Settings.` : "A workspace admin can connect this processor."}</span>
              </button>;
            })}
          </div>}
          </div>}
          <label className="flex items-start gap-3 rounded-xl border border-[#ded5c6] bg-[#fffdf9] p-4 text-sm text-[#59675b]"><input type="checkbox" checked={humanHelp} onChange={(e) => setHumanHelp(e.target.checked)} className="mt-0.5 accent-[#25483e]" />I’d like a person to help me with payment setup.</label>
          <p className="text-xs leading-5 text-[#7c8175]">Online invoice checkout can make funds available sooner, but settlement timing depends on your processor and account.</p>
            <div className="vanessa-step-actions flex justify-between"><Button kind="quiet" onClick={() => void goBack()}><ArrowLeft className="h-4 w-4" /> Back</Button><Button onClick={continueCurrent} disabled={!canContinue() || Boolean(now)}>Continue <ArrowRight className="h-4 w-4" /></Button></div></div>;
      case "terms":
        return <div className="space-y-5"><div className="rounded-2xl border border-[#d9d1c3] bg-[#f2efe5] p-4"><p className="font-serif text-2xl text-[#30473b]">Your data, your call.</p><p className="mt-2 text-sm leading-6 text-[#68766b]">You retain ownership of your company’s inventory and operational data. etch processes it to provide your workspace; review each policy before continuing.</p></div>
           <div className="space-y-2"><label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#ded5c6] bg-[#fffdf9] p-4 text-sm leading-6 text-[#415448]"><input type="checkbox" checked={accepted.length === policyRows.length} onChange={(e) => setAccepted(e.target.checked ? policyRows.map(([key]) => key) : [])} className="mt-1 accent-[#25483e]" data-testid="checkbox-policy-consent" /><span>I accept the Terms of Use, Privacy Policy, GDPR data notice, CCPA notice, and Own Your Data policy.</span></label><div className="flex gap-4 pl-7 text-xs"><a href="/tou" target="_blank" rel="noreferrer" className="font-semibold text-[#71836f] underline underline-offset-2">Terms</a><a href="/own-your-data" target="_blank" rel="noreferrer" className="font-semibold text-[#71836f] underline underline-offset-2">Privacy</a></div></div>
          <label className="flex items-start gap-3 rounded-xl bg-[#f0ece1] p-4 text-xs leading-5 text-[#647064]"><input type="checkbox" checked={humanHelp} onChange={(e) => setHumanHelp(e.target.checked)} className="mt-0.5 accent-[#25483e]" />I’d like a human to follow up about onboarding. <span className="sr-only">Optional</span></label>
          <div className="vanessa-step-actions flex justify-between"><Button kind="quiet" onClick={() => void goBack()}><ArrowLeft className="h-4 w-4" /> Back</Button><Button onClick={() => void finish()} disabled={accepted.length < 4 || Boolean(now)}>{now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}{now || "Create my workspace"}</Button></div></div>;
    }
  };

  return <main className="vanessa-shell min-h-[100dvh] px-4 pb-28 pt-5 sm:px-7 sm:pb-10">
    <div className="mx-auto max-w-[880px]">
      <header className="flex items-center justify-between gap-4 border-b border-[#d8dfd7] pb-4">
        <div className="flex items-center gap-4"><span className="font-display text-xl font-bold tracking-[-.06em] text-[#29483c]"><span className="text-[#b66d4d]">e</span>tch</span><span className="h-6 w-px bg-[#cfd8cf]" /><h1 className="text-sm font-semibold text-[#354a3d] sm:text-base">Vanessa Guided Setup</h1></div>
        <div className="flex items-center gap-3">
          <button type="button" aria-label={soundMode === "sound" ? "Mute Vanessa" : "Turn Vanessa sound on"} aria-pressed={soundMode === "sound"} onClick={() => setSoundModeAndPersist(soundMode === "sound" ? "captions" : "sound")} className="grid h-10 w-10 place-items-center rounded-full text-[#43564a] hover:bg-white/70" data-testid="button-vanessa-mute">{soundMode === "sound" ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}</button>
          <button type="button" onClick={() => void saveAndExit()} className="text-xs font-semibold text-[#60755f] underline underline-offset-4 sm:text-sm" data-testid="button-save-exit">Save &amp; exit</button>
        </div>
      </header>
      <div className="mt-6">
        <div className="mb-2 flex items-center justify-between gap-4"><p className="text-sm font-medium text-[#43564a]">Step {isComplete ? 8 : activeIndex + 1} of 8 · {isComplete ? "Policies" : stepLabels[current]}</p><span className="font-mono text-xs text-[#748176]">{progress}%</span></div>
        <div className="h-1.5 overflow-hidden rounded-full bg-[#dce2da]" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><div className="h-full rounded-full bg-[#66816e] transition-[width] duration-300" style={{ width: `${progress}%` }} /></div>
      </div>
      <section className="vanessa-in mt-8 min-w-0">
        <div className="flex flex-col items-center gap-3 md:flex-row md:items-start md:gap-4" aria-live="polite">
          <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[#c8d4c6] bg-[#dce5d7] text-[#4e6e56]"><Headphones className="h-5 w-5" /></span>
          <div className="w-full rounded-2xl border border-[#d9e0d7] bg-[#fffdf9] p-5 shadow-[0_14px_38px_rgba(50,70,54,.06)]">
            <h2 ref={questionRef} tabIndex={-1} aria-live="polite" aria-atomic="true" className="text-[22px] font-bold leading-7 text-[#263f34] outline-none">{welcome ? welcomeSpeech : isComplete ? finishSpeech : currentPrompt}</h2>
            <p className="mt-2 text-[15px] leading-6 text-[#657368]">{welcome ? "Your progress is saved as you go, and you can stop whenever you need." : isComplete ? "Here’s a quick look at what is waiting for you inside etch." : speechHelpers[current]}</p>
            <button type="button" onClick={() => void playPrompt()} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-full border border-[#d9d1c3] bg-[#f5f3ed] px-4 text-sm font-semibold text-[#43564a] hover:bg-[#ecefe8]" data-testid="button-voice-prompt" aria-pressed={voiceOn}>{voiceOn ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}{voiceOn ? "Pause" : "Play"}</button>
            {error && <div role="alert" className="mt-4 rounded-xl border border-[#d7bd7e] bg-[#f8f0dc] px-4 py-3 text-sm leading-6 text-[#6b5628]"><span className="font-semibold">Vanessa</span><p>{error}</p>{emailConflict && <a href={`/login?returnTo=${encodeURIComponent("/onboarding")}`} className="mt-1 inline-block font-semibold underline underline-offset-2">Sign in instead</a>}</div>}
          </div>
        </div>
        {now && <div role="status" className="my-4 flex items-center gap-2 text-xs text-[#647366]"><LoaderCircle className="h-3.5 w-3.5 animate-spin" />{now}…</div>}
        <div key={welcome ? "welcome" : isComplete ? "complete" : current} className="mt-7 vanessa-screen-enter">
          {welcome ? <div className="space-y-5 rounded-2xl border border-[#d9e0d7] bg-white p-5 sm:p-6">
            <h3 className="text-xs font-semibold tracking-[.12em] text-[#526256]">YOUR SETUP IN 3 PARTS</h3>
            <div className="space-y-4">{setupRows.map(({ title, description, Icon }) => <div key={title} className="flex items-center gap-3"><span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#f0f3ed] text-[#486353]"><Icon className="h-5 w-5" /></span><p className="text-sm leading-5 text-[#506153]"><strong className="font-semibold text-[#354a3d]">{title}:</strong> {description}</p></div>)}</div>
            <div className="vanessa-welcome-inline flex justify-end"><Button onClick={() => { if (soundMode === "sound") void playPrompt(true); setWelcome(false); setTimeout(() => questionRef.current?.focus(), 0); }}>Let's get started <ArrowRight className="h-4 w-4" /></Button></div>
            <fieldset onKeyDown={(event) => handleChoiceKeyboard(event, continueCurrent)} className="border-t border-[#e5e7eb] pt-4"><legend className="sr-only">Vanessa audio preference</legend><div role="radiogroup" aria-label="Vanessa audio preference" className="grid gap-2 md:grid-cols-2"><AnswerCard title="Talk with Vanessa (sound on)" description="Hear her spoken prompts." Icon={Volume2} selected={soundMode === "sound"} onClick={() => setSoundModeAndPersist("sound")} /><AnswerCard title="Read only (sound off)" description="Keep the captions visible without audio." Icon={VolumeX} selected={soundMode === "captions"} onClick={() => setSoundModeAndPersist("captions")} /></div></fieldset>
          </div>
          : isComplete ? <div className="space-y-6 rounded-2xl border border-[#d9e0d7] bg-[#fffdf9]/80 p-5 sm:p-7">
            <h3 className="font-serif text-2xl text-[#30473b]">What you'll see next</h3>
            <div className="grid gap-3 md:grid-cols-3">{["Your warehouse grid", "Your public showroom", "Your first quote"].map((item) => <p key={item} className="flex items-center gap-3 rounded-xl bg-[#edf2e9] p-4 text-sm font-medium text-[#506950]"><CheckCircle2 className="h-5 w-5 shrink-0" />{item}</p>)}</div>
            <div className="rounded-xl border border-[#d9e0d7] bg-[#f5f3ed] p-4"><div className="flex items-center justify-between gap-3"><div><p className="font-semibold text-[#405448]">Take a 3-minute tour of etch</p><p className="mt-1 text-xs text-[#778074]">A quick overview of your inventory and workspace.</p></div><button type="button" onClick={() => setTourOpen((open) => !open)} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#25483e] text-white" aria-label={tourOpen ? "Pause the tour" : "Play the 3-minute tour"}>{tourOpen ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}</button></div>{tourOpen && <p className="mt-3 text-sm leading-6 text-[#627064]">Your warehouse grid tracks where each slab waits, lives, and moves. Your public showroom shares the stone you choose with customers, and your first quote is ready to build when you are.</p>}</div>
            <Button onClick={() => setLocation("/warehouse")}><ArrowRight className="h-4 w-4" /> Go to my warehouse</Button>
          </div>
          : <>{current === "inventory" && <fieldset onKeyDown={(event) => handleChoiceKeyboard(event, continueCurrent)} className="mb-5 space-y-2"><legend className="mb-2 text-xs font-semibold text-[#526256]">Choose an inventory source</legend><div role="radiogroup" aria-label="Inventory source" className="grid grid-cols-1 gap-3 md:grid-cols-2">{[{ value: "website", title: "A website I can link", description: "Share a public inventory page.", Icon: Globe2 }, { value: "spreadsheet", title: "A spreadsheet", description: "Upload or paste an inventory export.", Icon: FileSpreadsheet }, { value: "system", title: "Another system", description: "Share a link or paste an export.", Icon: Package }, { value: "fresh", title: "Start fresh", description: "Enter a small starting set by hand.", Icon: Gem }].map(({ value, title, description, Icon }) => <AnswerCard key={value} title={title} description={description} Icon={Icon} selected={inventorySourceChoice === value} onClick={() => { setInventorySourceChoice(value); if (value === "fresh") setManualEntry(true); }} />)}</div></fieldset>}{current === "distribution" && <fieldset onKeyDown={(event) => handleChoiceKeyboard(event, continueCurrent)} className="mb-5 space-y-2"><legend className="mb-2 text-xs font-semibold text-[#526256]">Starting inventory placement</legend><div role="radiogroup" aria-label="Inventory placement" className="grid gap-3 md:grid-cols-2">{[{ value: "automatic", title: "Auto-distribute", description: "Place inventory into available den slots now.", Icon: Warehouse }, { value: "manual", title: "I'll place them myself", description: "Keep the inventory ready and arrange locations yourself.", Icon: Package }].map(({ value, title, description, Icon }) => <AnswerCard key={value} title={title} description={description} Icon={Icon} selected={distributionMode === value} onClick={() => setDistributionMode(value as "automatic" | "manual")} />)}</div></fieldset>}{renderStep()}</>}
        </div>
        {!welcome && optionalSteps.has(current) && !isComplete && <button type="button" onClick={skipCurrent} className="vanessa-skip-inline mt-5 text-sm font-medium text-[#68776a] underline underline-offset-4">Skip for now</button>}
      </section>
    </div>
    {!isComplete && <div className="fixed inset-x-0 bottom-0 z-30 flex flex-col gap-2 border-t border-[#d9d0c1] bg-[#faf8f2]/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur md:hidden">
      <div className="flex min-h-8 items-center gap-4">
        {!welcome && activeIndex > 0 && <button type="button" onClick={() => void goBack()} className="text-sm font-semibold text-[#60755f]">Back</button>}
        {!welcome && optionalSteps.has(current) && <button type="button" onClick={skipCurrent} className="text-sm text-[#7a8074]">Skip for now</button>}
      </div>
      <Button className="min-h-12 w-full" onClick={continueCurrent} disabled={Boolean(now) || !canContinue()}>{welcome ? "Let's get started" : current === "terms" ? "Create my workspace" : "Continue"} <ArrowRight className="h-4 w-4" /></Button>
    </div>}
    {pendingSkip && <div role="dialog" aria-modal="true" aria-labelledby="skip-title" className="fixed inset-0 z-50 grid place-items-center bg-[#17251f]/35 p-4"><section className="w-full max-w-sm rounded-3xl border border-[#d9d0c1] bg-[#faf8f2] p-6 shadow-2xl"><p className="font-mono text-[10px] uppercase tracking-[.18em] text-[#a36a4e]">One quick check</p><h2 id="skip-title" className="mt-2 font-serif text-3xl text-[#263f34]">Skip {stepLabels[pendingSkip]}?</h2><p className="mt-2 text-sm leading-6 text-[#6b776b]">I’ll save that you skipped this step. You can return to it later in setup.</p><div className="mt-5 flex justify-end gap-2"><Button kind="quiet" onClick={() => setPendingSkip(null)}>Keep this step</Button><Button onClick={() => void confirmSkip()}>Skip once <ArrowRight className="h-4 w-4" /></Button></div></section></div>}
    <VanessaAssistant />
  </main>;
}
