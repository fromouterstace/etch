import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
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
import { ArrowRight, Headphones, LoaderCircle, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useOperator } from "@/lib/operator";
import { VanessaAssistant } from "@/components/vanessa-assistant";
import {
  buildInitialOnboardingData,
  canContinueInventoryStep,
  CompleteStepCard,
  DistributionStepView,
  finishSpeech,
  hasIntroRequiredFields,
  IntroStepForm,
  InventoryStepView,
  MobileContinueBar,
  notYetPayment,
  OnboardingButton,
  optionalSteps,
  PaymentsStepView,
  policyRows,
  prompts,
  ReviewStepView,
  ShowroomStepForm,
  SkipStepDialog,
  speechHelpers,
  stages,
  stepLabels,
  TermsStepView,
  WarehouseStepForm,
  welcomeSpeech,
  WelcomeStepCard,
  type AuditReply,
  type InventoryRow,
  type PaymentProcessorStatus,
  type Step,
} from "@/components/vanessa-onboarding-steps";
import { DEFAULT_VANESSA_VOICE, fixedVoiceAudioUrl, savedSoundEnabled, savedVoiceId, saveSoundEnabled, saveVoiceId, type VanessaVoiceId } from "@/lib/vanessa-voice";
import "@/styles/vanessa-onboarding.css";

const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const apiUrl = (path: string) => `${API_BASE}${path}`;

function isEmailConflictError(status: number, message: string | undefined): boolean {
  return status === 409 || /already (registered|exists)|email.+(used|exists|taken)|duplicate/i.test(message ?? "");
}

function buildReviewNextData(
  values: OnboardingAssistantData,
  result: AuditReply,
  fileName: string,
): OnboardingAssistantData {
  const items = (result.items ?? []).map((item) => ({
    ...item,
    facilityWhId: item.facilityWhId ?? 1,
    salesQuotePrice: item.salesQuotePrice ?? null,
  }));
  return {
    ...values,
    inventoryConsent: true,
    inventoryReviewed: true,
    reviewApproved: false,
    inventorySourceName: fileName || values.inventorySourceName,
    inventorySummary: result.summary ?? "Inventory review is ready.",
    inventoryItems: items,
    expectedSlabCount: items.reduce((count, item) => count + item.slabCount, 0),
  };
}

function summarizeMaterialGroups(items: OnboardingAssistantData["inventoryItems"]) {
  const counts = (items ?? []).reduce<Record<string, number>>((groups, item) => {
    groups[item.speciesName] = (groups[item.speciesName] ?? 0) + item.slabCount;
    return groups;
  }, {});
  return Object.entries(counts)
    .sort((first, second) => second[1] - first[1])
    .slice(0, 3)
    .map(([name, slabs]) => ({ name, slabs }));
}

function resolveConnectedProcessor(
  data: { stripe: PaymentProcessorStatus; square: PaymentProcessorStatus } | undefined,
): string {
  if (data?.stripe.connected) return data.stripe.displayName || "Stripe";
  if (data?.square.connected) return data.square.displayName || "Square";
  return "";
}

function resolvePromptTexts(welcome: boolean, isComplete: boolean, current: Step) {
  if (welcome) {
    return {
      heading: welcomeSpeech,
      helper: "Your progress is saved as you go, and you can stop whenever you need.",
      screenKey: "welcome",
    };
  }
  if (isComplete) {
    return {
      heading: finishSpeech,
      helper: "Here’s a quick look at what is waiting for you inside etch.",
      screenKey: "complete",
    };
  }
  return {
    heading: prompts[current],
    helper: speechHelpers[current],
    screenKey: current,
  };
}

function VanessaOnboardingHeader({
  soundMode,
  onToggleSound,
  onSaveExit,
  isComplete,
  activeIndex,
  current,
  progress,
}: {
  soundMode: "sound" | "captions";
  onToggleSound: () => void;
  onSaveExit: () => void;
  isComplete: boolean;
  activeIndex: number;
  current: Step;
  progress: number;
}) {
  const isSound = soundMode === "sound";
  return (
    <>
      <header className="flex items-center justify-between gap-4 border-b border-[#d8dfd7] pb-4">
        <div className="flex items-center gap-4"><span className="font-display text-xl font-bold tracking-[-.06em] text-[#29483c]"><span className="text-[#b66d4d]">e</span>tch</span><span className="h-6 w-px bg-[#cfd8cf]" /><h1 className="text-sm font-semibold text-[#354a3d] sm:text-base">Vanessa Guided Setup</h1></div>
        <div className="flex items-center gap-3">
          <button type="button" aria-label={isSound ? "Mute Vanessa" : "Turn Vanessa sound on"} aria-pressed={isSound} onClick={onToggleSound} className="grid h-10 w-10 place-items-center rounded-full text-[#43564a] hover:bg-white/70" data-testid="button-vanessa-mute">{isSound ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}</button>
          <button type="button" onClick={onSaveExit} className="text-xs font-semibold text-[#60755f] underline underline-offset-4 sm:text-sm" data-testid="button-save-exit">Save &amp; exit</button>
        </div>
      </header>
      <div className="mt-6">
        <div className="mb-2 flex items-center justify-between gap-4"><p className="text-sm font-medium text-[#43564a]">Step {isComplete ? 8 : activeIndex + 1} of 8 · {isComplete ? "Policies" : stepLabels[current]}</p><span className="font-mono text-xs text-[#748176]">{progress}%</span></div>
        <div className="h-1.5 overflow-hidden rounded-full bg-[#dce2da]" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><div className="h-full rounded-full bg-[#66816e] transition-[width] duration-300" style={{ width: `${progress}%` }} /></div>
      </div>
    </>
  );
}

function VanessaPromptBanner({
  questionRef,
  heading,
  helper,
  voiceOn,
  onPlayPrompt,
  error,
  emailConflict,
}: {
  questionRef: React.RefObject<HTMLHeadingElement | null>;
  heading: string;
  helper: string;
  voiceOn: boolean;
  onPlayPrompt: () => void;
  error: string;
  emailConflict: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-3 md:flex-row md:items-start md:gap-4" aria-live="polite">
      <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[#c8d4c6] bg-[#dce5d7] text-[#4e6e56]"><Headphones className="h-5 w-5" /></span>
      <div className="w-full rounded-2xl border border-[#d9e0d7] bg-[#fffdf9] p-5 shadow-[0_14px_38px_rgba(50,70,54,.06)]">
        <h2 ref={questionRef} tabIndex={-1} aria-live="polite" aria-atomic="true" className="text-[22px] font-bold leading-7 text-[#263f34] outline-none">{heading}</h2>
        <p className="mt-2 text-[15px] leading-6 text-[#657368]">{helper}</p>
        <button type="button" onClick={onPlayPrompt} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-full border border-[#d9d1c3] bg-[#f5f3ed] px-4 text-sm font-semibold text-[#43564a] hover:bg-[#ecefe8]" data-testid="button-voice-prompt" aria-pressed={voiceOn}>{voiceOn ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}{voiceOn ? "Pause" : "Play"}</button>
        {error && <div role="alert" className="mt-4 rounded-xl border border-[#d7bd7e] bg-[#f8f0dc] px-4 py-3 text-sm leading-6 text-[#6b5628]"><span className="font-semibold">Vanessa</span><p>{error}</p>{emailConflict && <a href={`/login?returnTo=${encodeURIComponent("/onboarding")}`} className="mt-1 inline-block font-semibold underline underline-offset-2">Sign in instead</a>}</div>}
      </div>
    </div>
  );
}

function OnboardingLoadingShell() {
  return <main className="vanessa-shell grid min-h-[100dvh] place-items-center p-6"><div className="w-full max-w-3xl space-y-4 rounded-[28px] border border-[#ded5c6] bg-[#faf8f2] p-8"><div className="h-4 w-28 animate-pulse rounded bg-[#e6dfd1]" /><div className="h-10 w-2/3 animate-pulse rounded bg-[#e6dfd1]" /><div className="h-40 animate-pulse rounded-2xl bg-[#eee8dc]" /></div></main>;
}

function OnboardingErrorShell({ onRetry }: { onRetry: () => void }) {
  return <main className="vanessa-shell grid min-h-[100dvh] place-items-center p-6"><section role="alert" className="max-w-lg rounded-3xl border border-[#d7bd7e] bg-[#f8f0dc] p-8 text-[#6b5628]"><p className="font-mono text-xs uppercase tracking-[.18em]">Vanessa</p><h1 className="mt-3 font-serif text-4xl">We couldn’t open setup.</h1><p className="mt-3 text-sm leading-6">Your details are safe. Try loading the onboarding state again.</p><OnboardingButton onClick={onRetry}><ArrowRight className="h-4 w-4" /> Retry</OnboardingButton></section></main>;
}

function resolveCurrentStep(assistantStep: string | undefined): { current: Step; isComplete: boolean; activeIndex: number; progress: number } {
  const step = assistantStep ?? "intro";
  const current = stages.includes(step as Step) ? (step as Step) : "intro";
  const isComplete = step === "complete";
  const activeIndex = Math.max(0, stages.indexOf(current));
  const progress = isComplete ? 100 : Math.round((activeIndex / (stages.length - 1)) * 100);
  return { current, isComplete, activeIndex, progress };
}

function getShellGuard(
  isLoading: boolean,
  isError: boolean,
  onRetry: () => void,
): ReactNode | null {
  if (isLoading) return <OnboardingLoadingShell />;
  if (isError) return <OnboardingErrorShell onRetry={onRetry} />;
  return null;
}

function deriveOnboardingViewState(params: {
  values: OnboardingAssistantData;
  data: OnboardingAssistantData;
  current: Step;
  welcome: boolean;
  isComplete: boolean;
  busyLabel: string;
  isUpdatePending: boolean;
  stateLoading: boolean;
  rolesLoading: boolean;
  initialized: boolean;
  stateError: boolean;
  rolesError: boolean;
}) {
  const items = params.values.inventoryItems ?? [];
  const showImport = params.current === "review" && items.length > 0;
  const totalSlabs = items.reduce((sum, item) => sum + item.slabCount, 0);
  const materialGroups = summarizeMaterialGroups(items);
  const now = params.busyLabel || (params.isUpdatePending ? "Saving this step" : "");
  const promptTexts = resolvePromptTexts(params.welcome, params.isComplete, params.current);
  const canSkipStep = !params.welcome && optionalSteps.has(params.current) && !params.isComplete;
  const isLoading = params.stateLoading || params.rolesLoading || !params.initialized;
  const isError = params.stateError || params.rolesError;
  const hasSeededInventory = Boolean(params.values.inventorySeededAt || params.data.inventorySeededAt);
  return { showImport, totalSlabs, materialGroups, now, promptTexts, canSkipStep, isLoading, isError, hasSeededInventory };
}

function renderOnboardingBody(params: {
  welcome: boolean;
  isComplete: boolean;
  current: Step;
  soundMode: "sound" | "captions";
  setSoundModeAndPersist: (m: "sound" | "captions") => void;
  onStartWelcome: () => void;
  continueCurrent: () => void;
  onGoWarehouse: () => void;
  stepViews: Record<Step, () => ReactNode>;
}): ReactNode {
  if (params.welcome) {
    return (
      <WelcomeStepCard
        soundMode={params.soundMode}
        setSoundModeAndPersist={params.setSoundModeAndPersist}
        onStart={params.onStartWelcome}
        continueCurrent={params.continueCurrent}
      />
    );
  }
  if (params.isComplete) return <CompleteStepCard onGoWarehouse={params.onGoWarehouse} />;
  return params.stepViews[params.current]();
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
  const { current, isComplete, activeIndex, progress } = resolveCurrentStep(state?.currentStep);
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
        stripe: await stripeResponse.json() as PaymentProcessorStatus,
        square: await squareResponse.json() as PaymentProcessorStatus,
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
    const initialData = buildInitialOnboardingData(state.data, stateQuery.data?.user, organization?.name);
    setValues(initialData);
    setConsent(Boolean(initialData.inventoryConsent));
    setReviewConfirmed(Boolean(initialData.reviewApproved));
    setAccepted(initialData.acceptedPolicies ?? []);
    setWarehouseName(initialData.facilitySiteKeys?.[0] ?? "Main Stone Warehouse");
    setStorefrontName(initialData.facilitySiteKeys?.[1] ?? "Main Showroom");
    setWelcome(state.currentStep === "intro" && !state.completedSteps.includes("intro"));
    setVoiceId(savedVoiceId());
    setSoundMode(savedSoundEnabled() ? "sound" : "captions");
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

  const connectedProcessor = resolveConnectedProcessor(paymentStatusQuery.data);
  const processorConnected = Boolean(connectedProcessor);
  const playPrompt = async (force = false) => {
    setError("");
    try {
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
        if (!force) {
          setVoiceOn(false);
          return;
        }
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
    if (!enabled) audioRef.current?.pause();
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
    await saveAssistant("back", stages[activeIndex - 1], values);
  };
  const submitIntro = async (event: FormEvent) => {
    event.preventDefault();
    if (!hasIntroRequiredFields(values)) {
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
          firstName: values.firstName!.trim(),
          lastName: values.lastName!.trim(),
          contactEmail: values.email!.trim(),
          roleCode: values.roleCode,
          companyName: values.companyName!.trim(),
          companyAddress: values.companyAddress!.trim(),
          phoneNumber: values.phoneNumber!.trim(),
          websiteUrl: values.websiteUrl?.trim() || undefined,
          facilities: [
            { name: warehouseName.trim(), code: "WH1", zoneCount: 10, type: "warehouse" },
            { name: storefrontName.trim(), code: "SHW", zoneCount: 10, type: "storefront" },
          ],
        }),
      });
      const result = await response.json() as { error?: string; organization?: { slug?: string } };
      if (!response.ok) {
        if (isEmailConflictError(response.status, result.error)) {
          setEmailConflict(true);
          throw new Error("That email already belongs to an etch workspace. Try another email, or sign in to that workspace instead.");
        }
        throw new Error("We couldn’t create your workspace. Please check your details and try again.");
      }
      setEmailConflict(false);
      setValues({ ...values, organizationSlug: result.organization?.slug ?? values.organizationSlug });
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
        body: JSON.stringify({
          consent: true,
          url: values.inventoryUrl?.trim() || undefined,
          content: inventoryText.trim() || undefined,
          sourceName: fileName || values.inventorySourceName || undefined,
        }),
      });
      const result = await response.json() as AuditReply & { error?: string };
      if (!response.ok) throw new Error(result.error || `Inventory review failed (HTTP ${response.status}).`);
      const nextData = buildReviewNextData(values, result, fileName);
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
    const validNums = Number.isInteger(slabCount) && slabCount >= 1 && slabCount <= 5000 && Number.isFinite(lengthIn) && lengthIn >= 1 && Number.isFinite(widthIn) && widthIn >= 1;
    if (!manualStone.trim() || !validNums) {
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
    const nextData: OnboardingAssistantData = {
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
      const result = await response.json() as { error?: string; seededSlabs?: number; batchOrderIds?: unknown };
      if (!response.ok) throw new Error(result.error || `Inventory import failed (HTTP ${response.status}).`);
      const nextData = {
        ...approvedData,
        inventorySeededAt: new Date().toISOString(),
        inventoryBatchOrderIds: Array.isArray(result.batchOrderIds) ? (result.batchOrderIds as number[]) : approvedData.inventoryBatchOrderIds,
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
    if (!businessTypeChoice) { setError("Choose the setup that best matches your business."); return; }
    if (!warehouseName.trim() || !storefrontName.trim()) { setError("Add a name for both working locations."); return; }
    const nextData = { ...values, facilitySiteKeys: [warehouseName.trim(), storefrontName.trim()].filter(Boolean) };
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
      if (distributionMode === "manual" || (!values.inventorySeededAt && !data.inventorySeededAt)) {
        await goNext("showroom", nextData);
        return;
      }
      setBusyLabel("Assigning inventory to available dens");
      const summary = await autoDistribute.mutateAsync();
      await invalidateState();
      await goNext("showroom", { ...nextData, autoDistributionSummary: summary });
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
    window.location.href = apiUrl(`/api/oauth/${processor}/start?mode=sandbox&returnTo=onboarding`);
  };
  const skipPayments = async () => {
    const nextData = { ...values, processorConnected: false, contactRequested: humanHelp };
    setValues(nextData);
    try { await saveAssistant("skip", "warehouse", nextData); } catch (caught) { setErrorMessage(caught); }
  };
  const finish = async () => {
    if (!policyRows.every(([key]) => accepted.includes(key))) {
      setError("Please accept each of the four policies to finish.");
      return;
    }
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
    if (optionalSteps.has(current)) setPendingSkip(current);
  };
  const confirmSkip = async () => {
    if (!pendingSkip) return;
    const target = stages[stages.indexOf(pendingSkip) + 1];
    setPendingSkip(null);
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

  const view = deriveOnboardingViewState({
    values,
    data,
    current,
    welcome,
    isComplete,
    busyLabel,
    isUpdatePending: update.isPending,
    stateLoading: stateQuery.isLoading,
    rolesLoading: rolesQuery.isLoading,
    initialized,
    stateError: stateQuery.isError,
    rolesError: rolesQuery.isError,
  });
  const stepContinueHandlers: Record<Step, () => void> = {
    intro: () => document.querySelector<HTMLFormElement>(".vanessa-step-form")?.requestSubmit(),
    warehouse: () => document.querySelector<HTMLFormElement>(".vanessa-step-form")?.requestSubmit(),
    showroom: () => document.querySelector<HTMLFormElement>(".vanessa-step-form")?.requestSubmit(),
    inventory: () => {
      if (inventorySourceChoice === "fresh") { setManualEntry(true); void reviewManualInventory(); }
      else void reviewInventory();
    },
    review: () => { if (view.showImport) void approveAndImport(); else skipCurrent(); },
    payments: () => {
      if (paymentMethods.includes(notYetPayment)) void skipPayments();
      else if (paymentMethods.length > 0) void goNext("warehouse", { ...values, processorConnected, contactRequested: humanHelp });
    },
    distribution: () => void saveDistribution(),
    terms: () => void finish(),
  };
  const continueCurrent = () => {
    if (welcome) {
      if (soundMode === "sound") void playPrompt(true);
      setWelcome(false);
      return;
    }
    stepContinueHandlers[current]();
  };

  const canContinue = () => {
    if (welcome) return true;
    const checks: Record<Step, boolean> = {
      intro: hasIntroRequiredFields(values),
      payments: paymentMethods.length > 0,
      warehouse: Boolean(businessTypeChoice && warehouseName.trim() && storefrontName.trim()),
      inventory: canContinueInventoryStep({ consent, inventorySourceChoice, inventoryUrl: values.inventoryUrl, fileName, inventoryText, manualStone, manualSlabCount, manualLength, manualWidth }),
      review: !view.showImport || reviewConfirmed,
      distribution: Boolean(distributionMode),
      showroom: true,
      terms: accepted.length === policyRows.length,
    };
    return checks[current];
  };

  const shellGuard = getShellGuard(
    view.isLoading,
    view.isError,
    () => { void stateQuery.refetch(); void rolesQuery.refetch(); },
  );
  if (shellGuard) return shellGuard;

  const canProceed = canContinue();
  const { showImport, totalSlabs, materialGroups, now, promptTexts, canSkipStep, hasSeededInventory } = view;

  const stepViews: Record<Step, () => ReactNode> = {
    intro: () => <IntroStepForm values={values} emailConflict={emailConflict} updateData={updateData} addressSuggestionsOpen={addressSuggestionsOpen} setAddressSuggestionsOpen={setAddressSuggestionsOpen} debouncedAddress={debouncedAddress} setAddressQuery={setAddressQuery} suggestions={addressQueryResult.data?.suggestions ?? []} isFetchingSuggestions={addressQueryResult.isFetching} roles={rolesQuery.data?.roles ?? []} now={now} canContinue={canProceed} onSubmit={submitIntro} />,
    inventory: () => <InventoryStepView inventorySourceChoice={inventorySourceChoice} setInventorySourceChoice={setInventorySourceChoice} consent={consent} setConsent={setConsent} values={values} updateData={updateData} fileName={fileName} readInventoryFile={(f) => void readInventoryFile(f)} inventoryText={inventoryText} setInventoryText={setInventoryText} manualEntry={manualEntry} setManualEntry={setManualEntry} manualStone={manualStone} setManualStone={setManualStone} manualClass={manualClass} setManualClass={setManualClass} manualFinish={manualFinish} setManualFinish={setManualFinish} manualLotCode={manualLotCode} setManualLotCode={setManualLotCode} manualSlabCount={manualSlabCount} setManualSlabCount={setManualSlabCount} manualLength={manualLength} setManualLength={setManualLength} manualWidth={manualWidth} setManualWidth={setManualWidth} manualPhotoUrl={manualPhotoUrl} setManualPhotoUrl={setManualPhotoUrl} now={now} canContinue={canProceed} onReviewManual={() => void reviewManualInventory()} onBack={() => void goBack()} continueCurrent={continueCurrent} />,
    review: () => <ReviewStepView values={values} totalSlabs={totalSlabs} materialGroups={materialGroups} showImport={showImport} reviewConfirmed={reviewConfirmed} setReviewConfirmed={setReviewConfirmed} warehouseName={warehouseName} storefrontName={storefrontName} setInventorySite={setInventorySite} now={now} onBack={() => void goBack()} onSkip={skipCurrent} onApprove={() => void approveAndImport()} />,
    warehouse: () => <WarehouseStepForm businessTypeChoice={businessTypeChoice} setBusinessTypeChoice={setBusinessTypeChoice} warehouseName={warehouseName} setWarehouseName={setWarehouseName} storefrontName={storefrontName} setStorefrontName={setStorefrontName} now={now} onSubmit={saveFacility} onBack={() => void goBack()} continueCurrent={continueCurrent} />,
    distribution: () => <DistributionStepView distributionMode={distributionMode} setDistributionMode={setDistributionMode} values={values} hasSeededInventory={hasSeededInventory} warehouseName={warehouseName} storefrontName={storefrontName} now={now} onBack={() => void goBack()} onSave={() => void saveDistribution()} continueCurrent={continueCurrent} />,
    showroom: () => <ShowroomStepForm values={values} showroomLinkCopied={showroomLinkCopied} onCopy={() => void copyShowroom()} updateData={updateData} now={now} onBack={() => void goBack()} onSubmit={saveShowroom} continueCurrent={continueCurrent} />,
    payments: () => <PaymentsStepView paymentMethods={paymentMethods} setPaymentMethods={setPaymentMethods} isLoadingStatus={paymentStatusQuery.isLoading} connectedProcessor={connectedProcessor} paymentStatus={paymentStatusQuery.data} startProcessor={startProcessor} humanHelp={humanHelp} setHumanHelp={setHumanHelp} canContinue={canProceed} now={now} onBack={() => void goBack()} continueCurrent={continueCurrent} />,
    terms: () => <TermsStepView accepted={accepted} setAccepted={setAccepted} humanHelp={humanHelp} setHumanHelp={setHumanHelp} now={now} onBack={() => void goBack()} onFinish={() => void finish()} />,
  };

  const mainBody = renderOnboardingBody({
    welcome,
    isComplete,
    current,
    soundMode,
    setSoundModeAndPersist,
    onStartWelcome: () => {
      if (soundMode === "sound") void playPrompt(true);
      setWelcome(false);
      setTimeout(() => questionRef.current?.focus(), 0);
    },
    continueCurrent,
    onGoWarehouse: () => setLocation("/warehouse"),
    stepViews,
  });

  return <main className="vanessa-shell min-h-[100dvh] px-4 pb-28 pt-5 sm:px-7 sm:pb-10">
    <div className="mx-auto max-w-[880px]">
      <VanessaOnboardingHeader
        soundMode={soundMode}
        onToggleSound={() => setSoundModeAndPersist(soundMode === "sound" ? "captions" : "sound")}
        onSaveExit={() => void saveAndExit()}
        isComplete={isComplete}
        activeIndex={activeIndex}
        current={current}
        progress={progress}
      />
      <section className="vanessa-in mt-8 min-w-0">
        <VanessaPromptBanner
          questionRef={questionRef}
          heading={promptTexts.heading}
          helper={promptTexts.helper}
          voiceOn={voiceOn}
          onPlayPrompt={() => void playPrompt()}
          error={error}
          emailConflict={emailConflict}
        />
        {now && <div role="status" className="my-4 flex items-center gap-2 text-xs text-[#647366]"><LoaderCircle className="h-3.5 w-3.5 animate-spin" />{now}…</div>}
        <div key={promptTexts.screenKey} className="mt-7 vanessa-screen-enter">{mainBody}</div>
        {canSkipStep && <button type="button" onClick={skipCurrent} className="vanessa-skip-inline mt-5 text-sm font-medium text-[#68776a] underline underline-offset-4">Skip for now</button>}
      </section>
    </div>
    {!isComplete && <MobileContinueBar welcome={welcome} activeIndex={activeIndex} current={current} now={now} canContinue={canProceed} onBack={() => void goBack()} onSkip={skipCurrent} onContinue={continueCurrent} />}
    {pendingSkip && <SkipStepDialog pendingSkip={pendingSkip} onKeep={() => setPendingSkip(null)} onConfirm={() => void confirmSkip()} />}
    <VanessaAssistant />
  </main>;
}
