import type { FormEvent, InputHTMLAttributes, KeyboardEvent, ReactNode, TextareaHTMLAttributes } from "react";
import type { OnboardingAssistantData } from "@workspace/api-client-react";
import {
  ArrowLeft, ArrowRight, Banknote, Building2, Check, CheckCircle2, Clipboard, CreditCard,
  EyeOff, FileSpreadsheet, Gem, Globe2, Landmark, LoaderCircle, Package, PackageCheck,
  MessageCircle, ShieldCheck, Store, Upload, Volume2, VolumeX, Warehouse,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

export const stages = ["intro", "payments", "warehouse", "inventory", "review", "distribution", "showroom", "terms"] as const;
export type Step = (typeof stages)[number];
export const optionalSteps = new Set<Step>(["payments", "inventory", "review", "distribution"]);
export const notYetPayment = "Not yet, set this up later";

export const stepLabels: Record<Step, string> = {
  intro: "Your company", payments: "Payment processing", warehouse: "Interactive warehouse", inventory: "Inventory source", review: "Review import", distribution: "Distribution", showroom: "Showroom", terms: "Ownership & policies",
};
export const prompts: Record<Step, string> = {
  intro: "First, what should we call your company?",
  payments: "How do your customers usually pay you?",
  warehouse: "How is your business set up?",
  inventory: "Where does your inventory live today?",
  review: "Here's what I found. Does this look right?",
  distribution: "Want me to give every waiting slab a home?",
  showroom: "How should prices show on your public showroom?",
  terms: "Last step. Here's how your data works.",
};
export const speechHelpers: Record<Step, string> = {
  intro: "Add your company details and a good address for your workspace.",
  payments: "Select every way customers pay; secure processor setup stays separate.",
  warehouse: "Choose the places and workflow that fit your operation.",
  inventory: "Pick the source that is easiest for you to share.",
  review: "Check the total, material groups, and sample before import.",
  distribution: "You can place slabs yourself now or let etch find available slots.",
  showroom: "Choose how customers will see pricing on your public link.",
  terms: "Your company owns its data; review the terms before you accept.",
};
export const welcomeSpeech = "Welcome to etch. I'm Vanessa. I'll set up your stone operations with you, one step at a time. It takes about 10 minutes, and you can stop anytime.";
export const finishSpeech = "You're all set. Your showroom is live, and I'll be in the navigation bar whenever you need me.";
export const policyRows = [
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

export type InventoryRow = {
  stoneClassName: string; speciesName: string; finishName: string; slabCount: number;
  lengthIn: number; widthIn: number; salesQuotePrice: number | null; supplierName: string; notes: string;
  facilityWhId?: 1 | 2; bundleCode?: string; blockCode?: string; imageUrls?: string[];
  slabDetails?: Array<{ slabNo?: string; blockCode?: string; bundleCode?: string; lengthIn: number; widthIn: number; imageUrl?: string | null }>;
};
export type AuditReply = { summary?: string; items?: InventoryRow[] };
export type PaymentProcessorStatus = {
  configured: boolean;
  canManage: boolean;
  callbackUrl?: string;
  connected?: boolean;
  displayName?: string | null;
};

export function hasIntroRequiredFields(values: OnboardingAssistantData): boolean {
  const required = [
    values.firstName,
    values.lastName,
    values.email,
    values.phoneNumber,
    values.companyName,
    values.companyAddress,
    values.roleCode,
  ];
  return required.every((field) => Boolean(field?.trim()));
}

export function buildInitialOnboardingData(
  stateData: OnboardingAssistantData,
  user: { firstName?: string | null; lastName?: string | null; email?: string | null } | undefined,
  orgName: string | undefined,
): OnboardingAssistantData {
  return {
    ...stateData,
    firstName: stateData.firstName || user?.firstName || undefined,
    lastName: stateData.lastName || user?.lastName || undefined,
    email: stateData.email || user?.email || undefined,
    companyName: stateData.companyName || orgName || undefined,
  };
}

export function canContinueInventoryStep(params: {
  consent: boolean;
  inventorySourceChoice: string;
  inventoryUrl?: string;
  fileName: string;
  inventoryText: string;
  manualStone: string;
  manualSlabCount: string;
  manualLength: string;
  manualWidth: string;
}): boolean {
  if (!params.consent || !params.inventorySourceChoice) return false;
  if (params.inventorySourceChoice === "website") return Boolean(params.inventoryUrl?.trim());
  if (params.inventorySourceChoice === "spreadsheet") return Boolean(params.fileName || params.inventoryText.trim());
  if (params.inventorySourceChoice === "system") return Boolean(params.inventoryUrl?.trim() || params.inventoryText.trim());
  return Boolean(
    params.manualStone.trim() &&
      Number(params.manualSlabCount) > 0 &&
      Number(params.manualLength) > 0 &&
      Number(params.manualWidth) > 0,
  );
}

export function AnswerCard({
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

export function OnboardingButton({
  children,
  onClick,
  disabled,
  kind = "primary",
  type = "button",
  className,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  kind?: "primary" | "quiet";
  type?: "button" | "submit";
  className?: string;
}) {
  return <button type={type} onClick={onClick} disabled={disabled} className={cn("inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold transition-transform disabled:cursor-not-allowed disabled:opacity-45", kind === "primary" ? "bg-[#234a40] text-white hover:-translate-y-0.5 hover:bg-[#1b3a31]" : "border border-[#d8cebc] bg-[#fffdf8] text-[#42574d] hover:bg-[#eee9df]", className)}>{children}</button>;
}

function Input({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return <label className="block space-y-1.5"><span className="text-xs font-semibold text-[#526256]">{label}</span><input {...props} className={cn("h-12 w-full rounded-xl border border-[#d9d1c3] bg-[#fffdf9] px-3.5 text-sm text-[#263c33] outline-none placeholder:text-[#9c9a8d] focus:border-[#718b7c] focus:ring-2 focus:ring-[#718b7c]/15", props.className)} /></label>;
}

function TextArea({ label, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string }) {
  return <label className="block space-y-1.5"><span className="text-xs font-semibold text-[#526256]">{label}</span><textarea {...props} className={cn("w-full rounded-xl border border-[#d9d1c3] bg-[#fffdf9] px-3.5 py-3 text-sm text-[#263c33] outline-none placeholder:text-[#9c9a8d] focus:border-[#718b7c] focus:ring-2 focus:ring-[#718b7c]/15", props.className)} /></label>;
}

export function handleChoiceKeyboard(event: KeyboardEvent<HTMLFieldSetElement>, continueStep: () => void) {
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

export function WelcomeStepCard({
  soundMode,
  setSoundModeAndPersist,
  onStart,
  continueCurrent,
}: {
  soundMode: "sound" | "captions";
  setSoundModeAndPersist: (mode: "sound" | "captions") => void;
  onStart: () => void;
  continueCurrent: () => void;
}) {
  return (
    <div className="space-y-5 rounded-2xl border border-[#d9e0d7] bg-white p-5 sm:p-6">
      <h3 className="text-xs font-semibold tracking-[.12em] text-[#526256]">YOUR SETUP IN 3 PARTS</h3>
      <div className="space-y-4">{setupRows.map(({ title, description, Icon }) => <div key={title} className="flex items-center gap-3"><span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#f0f3ed] text-[#486353]"><Icon className="h-5 w-5" /></span><p className="text-sm leading-5 text-[#506153]"><strong className="font-semibold text-[#354a3d]">{title}:</strong> {description}</p></div>)}</div>
      <div className="vanessa-welcome-inline flex justify-end"><OnboardingButton onClick={onStart}>Let's get started <ArrowRight className="h-4 w-4" /></OnboardingButton></div>
      <fieldset onKeyDown={(event) => handleChoiceKeyboard(event, continueCurrent)} className="border-t border-[#e5e7eb] pt-4"><legend className="sr-only">Vanessa audio preference</legend><div role="radiogroup" aria-label="Vanessa audio preference" className="grid gap-2 md:grid-cols-2"><AnswerCard title="Talk with Vanessa (sound on)" description="Hear her spoken prompts." Icon={Volume2} selected={soundMode === "sound"} onClick={() => setSoundModeAndPersist("sound")} /><AnswerCard title="Read only (sound off)" description="Keep the captions visible without audio." Icon={VolumeX} selected={soundMode === "captions"} onClick={() => setSoundModeAndPersist("captions")} /></div></fieldset>
    </div>
  );
}

export function CompleteStepCard({ onGoWarehouse }: { onGoWarehouse: () => void }) {
  return (
    <div className="space-y-6 rounded-2xl border border-[#d9e0d7] bg-[#fffdf9]/80 p-5 sm:p-7">
      <h3 className="font-serif text-2xl text-[#30473b]">What you'll see next</h3>
      <div className="grid gap-3 md:grid-cols-3">{["Your warehouse grid", "Your public showroom", "Your first quote"].map((item) => <p key={item} className="flex items-center gap-3 rounded-xl bg-[#edf2e9] p-4 text-sm font-medium text-[#506950]"><CheckCircle2 className="h-5 w-5 shrink-0" />{item}</p>)}</div>
      <OnboardingButton onClick={onGoWarehouse}><ArrowRight className="h-4 w-4" /> Go to my warehouse</OnboardingButton>
    </div>
  );
}

function AddressAutocompleteField({
  value,
  addressSuggestionsOpen,
  setAddressSuggestionsOpen,
  debouncedAddress,
  setAddressQuery,
  suggestions,
  isFetchingSuggestions,
  onSelectAddress,
}: {
  value: string;
  addressSuggestionsOpen: boolean;
  setAddressSuggestionsOpen: (open: boolean) => void;
  debouncedAddress: string;
  setAddressQuery: (q: string) => void;
  suggestions: Array<{ latitude: number; longitude: number; displayName: string }>;
  isFetchingSuggestions: boolean;
  onSelectAddress: (val: string) => void;
}) {
  const showSuggestions = addressSuggestionsOpen && debouncedAddress.trim().length >= 3;
  return (
    <div className="relative">
      <Input label="Company address" placeholder="Start typing a street address" autoComplete="street-address" value={value} onFocus={() => setAddressSuggestionsOpen(true)} onChange={(e) => { onSelectAddress(e.target.value); setAddressQuery(e.target.value); setAddressSuggestionsOpen(true); }} data-testid="input-company-address" />
      {showSuggestions && suggestions.length > 0 && <div role="listbox" aria-label="Address suggestions" className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-[#d9d1c3] bg-[#fffdf9] p-1 shadow-xl">{suggestions.map((suggestion) => <button type="button" role="option" aria-selected={false} key={`${suggestion.latitude}-${suggestion.longitude}-${suggestion.displayName}`} onClick={() => { onSelectAddress(suggestion.displayName); setAddressQuery(suggestion.displayName); setAddressSuggestionsOpen(false); }} className="block w-full rounded-lg px-3 py-2.5 text-left text-xs leading-5 text-[#405447] hover:bg-[#edf0e7]" data-testid="button-address-suggestion">{suggestion.displayName}</button>)}</div>}
      {showSuggestions && isFetchingSuggestions && <p role="status" className="absolute z-20 mt-1 w-full rounded-lg bg-[#fffdf9] px-3 py-2 text-xs text-[#778173] shadow">Searching OpenStreetMap…</p>}
    </div>
  );
}

export function IntroStepForm({
  values,
  emailConflict,
  updateData,
  addressSuggestionsOpen,
  setAddressSuggestionsOpen,
  debouncedAddress,
  setAddressQuery,
  suggestions,
  isFetchingSuggestions,
  roles,
  now,
  canContinue,
  onSubmit,
}: {
  values: OnboardingAssistantData;
  emailConflict: boolean;
  updateData: (key: keyof OnboardingAssistantData, value: OnboardingAssistantData[keyof OnboardingAssistantData]) => void;
  addressSuggestionsOpen: boolean;
  setAddressSuggestionsOpen: (open: boolean) => void;
  debouncedAddress: string;
  setAddressQuery: (q: string) => void;
  suggestions: Array<{ latitude: number; longitude: number; displayName: string }>;
  isFetchingSuggestions: boolean;
  roles: Array<{ roleCode: string; name: string; description: string | null; sortOrder: number }>;
  now: string;
  canContinue: boolean;
  onSubmit: (event: FormEvent) => void;
}) {
  const currentRoleCode = values.roleCode ?? "";
  const sortedRoles = roles.slice().sort((a, b) => a.sortOrder - b.sortOrder);
  const selectedRoleDescription = currentRoleCode
    ? roles.find((role) => role.roleCode === currentRoleCode)?.description
    : null;
  const field = (key: "firstName" | "lastName" | "email" | "phoneNumber" | "companyName" | "companyAddress" | "websiteUrl") =>
    values[key] ?? "";
  return (
    <form onSubmit={onSubmit} className="vanessa-step-form space-y-5 rounded-2xl border border-[#e5e7eb] bg-white p-5 sm:p-6">
      <div className="space-y-3"><p className="text-xs font-semibold tracking-[.08em] text-[#526256]">YOUR DETAILS</p><div className="grid gap-4 md:grid-cols-2"><Input label="First name" autoComplete="given-name" value={field("firstName")} onChange={(e) => updateData("firstName", e.target.value)} data-testid="input-first-name" /><Input label="Last name" autoComplete="family-name" value={field("lastName")} onChange={(e) => updateData("lastName", e.target.value)} data-testid="input-last-name" /><Input label="Work email" type="email" autoComplete="email" value={field("email")} onChange={(e) => updateData("email", e.target.value)} className={emailConflict ? "border-amber-700 ring-2 ring-amber-200" : undefined} data-testid="input-email" /><Input label="Phone number" type="tel" autoComplete="tel" value={field("phoneNumber")} onChange={(e) => updateData("phoneNumber", e.target.value)} data-testid="input-phone" /></div></div>
      <div className="space-y-3"><p className="text-xs font-semibold tracking-[.08em] text-[#526256]">COMPANY DETAILS</p><Input label="Company name" autoComplete="organization" value={field("companyName")} onChange={(e) => updateData("companyName", e.target.value)} data-testid="input-company-name" />
        <AddressAutocompleteField value={field("companyAddress")} addressSuggestionsOpen={addressSuggestionsOpen} setAddressSuggestionsOpen={setAddressSuggestionsOpen} debouncedAddress={debouncedAddress} setAddressQuery={setAddressQuery} suggestions={suggestions} isFetchingSuggestions={isFetchingSuggestions} onSelectAddress={(v) => updateData("companyAddress", v)} />
        <p className="-mt-3 text-[11px] leading-4 text-[#858477]">Search suggestions are provided by OpenStreetMap; your address query is sent to that service. You can also enter the full address manually.</p>
        <div className="grid gap-4 md:grid-cols-2"><Input label="Company website (optional)" type="url" placeholder="https://" autoComplete="url" value={field("websiteUrl")} onChange={(e) => updateData("websiteUrl", e.target.value)} data-testid="input-website" />
          <label className="block space-y-1.5"><span className="text-xs font-semibold text-[#526256]">Your role</span><select value={currentRoleCode} onChange={(e) => updateData("roleCode", e.target.value)} className="h-12 w-full rounded-xl border border-[#d9d1c3] bg-[#fffdf9] px-3 text-sm outline-none focus:border-[#718b7c]" data-testid="select-role"><option value="">Choose a role</option>{sortedRoles.map((role) => <option value={role.roleCode} key={role.roleCode}>{role.name}</option>)}</select></label></div>
      </div>
      {selectedRoleDescription && <p className="text-xs leading-5 text-[#7a8074]">{selectedRoleDescription}</p>}
      <div className="rounded-2xl border border-[#e0d7c7] bg-[#f1eee5] p-4"><div className="flex items-start gap-3"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#567262]" /><p className="text-xs leading-5 text-[#5c695d]">Your company owns the data you bring to etch. We use it to organize your operations; you remain in control of your inventory and showroom information.</p></div></div>
      <div className="vanessa-step-actions flex justify-end"><OnboardingButton type="submit" disabled={Boolean(now) || !roles.length || !canContinue}>{now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}{now || "Continue"}<ArrowRight className="h-4 w-4" /></OnboardingButton></div>
    </form>
  );
}

export function InventoryStepView(props: {
  inventorySourceChoice: string;
  setInventorySourceChoice: (v: string) => void;
  consent: boolean;
  setConsent: (v: boolean) => void;
  values: OnboardingAssistantData;
  updateData: (key: keyof OnboardingAssistantData, value: OnboardingAssistantData[keyof OnboardingAssistantData]) => void;
  fileName: string;
  readInventoryFile: (file?: File) => void;
  inventoryText: string;
  setInventoryText: (v: string) => void;
  manualEntry: boolean;
  setManualEntry: (updater: boolean | ((v: boolean) => boolean)) => void;
  manualStone: string; setManualStone: (v: string) => void;
  manualClass: string; setManualClass: (v: string) => void;
  manualFinish: string; setManualFinish: (v: string) => void;
  manualLotCode: string; setManualLotCode: (v: string) => void;
  manualSlabCount: string; setManualSlabCount: (v: string) => void;
  manualLength: string; setManualLength: (v: string) => void;
  manualWidth: string; setManualWidth: (v: string) => void;
  manualPhotoUrl: string; setManualPhotoUrl: (v: string) => void;
  now: string;
  canContinue: boolean;
  onReviewManual: () => void;
  onBack: () => void;
  continueCurrent: () => void;
}) {
  return (
    <>
      <fieldset onKeyDown={(event) => handleChoiceKeyboard(event, props.continueCurrent)} className="mb-5 space-y-2"><legend className="mb-2 text-xs font-semibold text-[#526256]">Choose an inventory source</legend><div role="radiogroup" aria-label="Inventory source" className="grid grid-cols-1 gap-3 md:grid-cols-2">{[{ value: "website", title: "A website I can link", description: "Share a public inventory page.", Icon: Globe2 }, { value: "spreadsheet", title: "A spreadsheet", description: "Upload or paste an inventory export.", Icon: FileSpreadsheet }, { value: "system", title: "Another system", description: "Share a link or paste an export.", Icon: Package }, { value: "fresh", title: "Start fresh", description: "Enter a small starting set by hand.", Icon: Gem }].map(({ value, title, description, Icon }) => <AnswerCard key={value} title={title} description={description} Icon={Icon} selected={props.inventorySourceChoice === value} onClick={() => { props.setInventorySourceChoice(value); if (value === "fresh") props.setManualEntry(true); }} />)}</div></fieldset>
      <div className="space-y-5">
        <div className="rounded-2xl border border-[#cfd9cf] bg-[#edf2e9] p-4 text-sm leading-6 text-[#4e6555]">Before we collect inventory data, please confirm you’re authorized to share it. The source is reviewed first; nothing is imported until you approve the rows.</div>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#d9d1c3] bg-[#fffdf9] p-4 text-sm leading-5 text-[#47584e]"><input type="checkbox" checked={props.consent} onChange={(e) => props.setConsent(e.target.checked)} className="mt-0.5 accent-[#25483e]" data-testid="checkbox-inventory-consent" /><span>I have permission to share this inventory source with etch for review.</span></label>
        {props.values.websiteUrl && <div className="rounded-xl border border-[#ded5c6] bg-[#fffdf9] p-3"><p className="text-xs text-[#667267]">Is your inventory listed on your company website?</p><button type="button" onClick={() => props.updateData("inventoryUrl", props.values.websiteUrl)} className="mt-2 text-xs font-semibold text-[#45634e] underline underline-offset-2">Use {props.values.websiteUrl}</button></div>}
        <Input label="Public inventory URL (optional)" type="url" placeholder="https://…" value={props.values.inventoryUrl ?? ""} onChange={(e) => props.updateData("inventoryUrl", e.target.value)} data-testid="input-inventory-url" />
        <Input label="Approximate number of slabs (optional)" type="number" min="0" max="1000000" value={props.values.expectedSlabCount ?? ""} onChange={(e) => props.updateData("expectedSlabCount", e.target.value ? Number(e.target.value) : null)} data-testid="input-expected-slab-count" />
        <p className="text-xs leading-5 text-[#7a8074]">If a page requires login, don’t share credentials. Use a CSV export or enter a small starting set instead.</p>
        <div className="relative rounded-2xl border border-dashed border-[#c8bda9] bg-[#f5f1e7] p-5"><input type="file" accept=".csv,text/csv,text/plain" onChange={(e) => props.readInventoryFile(e.target.files?.[0])} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Choose a CSV inventory file" data-testid="input-inventory-file" /><div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-[#e8dfce] text-[#5d715f]"><Upload className="h-5 w-5" /></span><span><strong className="block text-sm text-[#354a3d]">{props.fileName || "Choose a CSV inventory file"}</strong><span className="text-xs text-[#818275]">CSV or plain text, up to 100 MB</span></span></div></div>
        <TextArea label="Or paste an inventory export" rows={4} placeholder="Paste a CSV or inventory text here…" value={props.inventoryText} onChange={(e) => props.setInventoryText(e.target.value)} data-testid="input-inventory-text" />
        <button type="button" onClick={() => props.setManualEntry((value) => !value)} className="text-xs font-semibold text-[#45634e] underline underline-offset-2">{props.manualEntry ? "Hide manual entry" : "Start with a few slabs"}</button>
        {props.manualEntry && <div className="space-y-3 rounded-2xl border border-[#ded5c6] bg-[#fffdf9] p-4"><p className="text-xs leading-5 text-[#667267]">Add a small starting set. You can review and correct it before anything is imported.</p><div className="grid gap-3 md:grid-cols-2"><Input label="Stone name" value={props.manualStone} onChange={(e) => props.setManualStone(e.target.value)} /><Input label="Stone class" value={props.manualClass} onChange={(e) => props.setManualClass(e.target.value)} /><Input label="Finish" value={props.manualFinish} onChange={(e) => props.setManualFinish(e.target.value)} /><Input label="Lot / bundle code (optional)" value={props.manualLotCode} onChange={(e) => props.setManualLotCode(e.target.value)} /><Input label="Number of slabs" type="number" min="1" max="5000" value={props.manualSlabCount} onChange={(e) => props.setManualSlabCount(e.target.value)} /><Input label="Length in inches" type="number" min="1" value={props.manualLength} onChange={(e) => props.setManualLength(e.target.value)} /><Input label="Width in inches" type="number" min="1" value={props.manualWidth} onChange={(e) => props.setManualWidth(e.target.value)} /><Input label="Photo URL (optional)" type="url" placeholder="https://" value={props.manualPhotoUrl} onChange={(e) => props.setManualPhotoUrl(e.target.value)} /></div><OnboardingButton disabled={!props.consent || Boolean(props.now)} onClick={props.onReviewManual}>{props.now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}{props.now || "Review manual entry"}</OnboardingButton></div>}
        <div className="vanessa-step-actions flex justify-between"><OnboardingButton kind="quiet" onClick={props.onBack}><ArrowLeft className="h-4 w-4" /> Back</OnboardingButton><OnboardingButton disabled={!props.canContinue || Boolean(props.now)} onClick={props.continueCurrent}>{props.now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}{props.now || "Continue"}</OnboardingButton></div>
      </div>
    </>
  );
}

function SampleSlabCard({ item }: { item: InventoryRow }) {
  const sampleImage = item.slabDetails?.find((slab) => slab.imageUrl)?.imageUrl ?? item.imageUrls?.[0];
  return (
    <div className="rounded-xl border border-[#ded5c6] bg-[#fffdf9] p-4">
      <p className="mb-3 text-xs font-semibold text-[#526256]">One sample slab</p>
      <div className="flex items-center gap-3">
        {sampleImage ? <img src={sampleImage} alt={`Sample ${item.speciesName} slab`} loading="lazy" decoding="async" className="h-20 w-24 rounded-lg object-cover" /> : <div className="grid h-20 w-24 place-items-center rounded-lg bg-[#f0ece1] text-xs text-[#778074]">Sample</div>}
        <div>
          <p className="font-semibold text-[#405448]">{item.speciesName}</p>
          <p className="mt-1 text-xs text-[#778074]">{item.finishName} · {item.lengthIn} × {item.widthIn} in</p>
        </div>
      </div>
    </div>
  );
}

export function ReviewStepView({
  values,
  totalSlabs,
  materialGroups,
  showImport,
  reviewConfirmed,
  setReviewConfirmed,
  warehouseName,
  storefrontName,
  setInventorySite,
  now,
  onBack,
  onSkip,
  onApprove,
}: {
  values: OnboardingAssistantData;
  totalSlabs: number;
  materialGroups: Array<{ name: string; slabs: number }>;
  showImport: boolean;
  reviewConfirmed: boolean;
  setReviewConfirmed: (v: boolean) => void;
  warehouseName: string;
  storefrontName: string;
  setInventorySite: (index: number, whId: 1 | 2) => void;
  now: string;
  onBack: () => void;
  onSkip: () => void;
  onApprove: () => void;
}) {
  const items = (values.inventoryItems ?? []) as InventoryRow[];
  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-[#f0ece1] p-4"><p className="text-sm leading-6 text-[#566456]">{values.inventorySummary ?? "Here’s the inventory review. Check the material and quantities before import."}</p><p className="mt-2 font-mono text-xs text-[#738071]">{values.inventorySourceName || values.inventoryUrl || "Shared inventory source"} · {items.length} inventory groups · {totalSlabs.toLocaleString()} slabs</p></div>
      <div className="grid gap-3 md:grid-cols-2"><div className="rounded-xl border border-[#ded5c6] bg-[#fffdf9] p-4"><p className="text-xs font-semibold text-[#526256]">Total slabs</p><p className="mt-1 font-serif text-3xl text-[#30473b]">{totalSlabs.toLocaleString()}</p></div><div className="rounded-xl border border-[#ded5c6] bg-[#fffdf9] p-4"><p className="text-xs font-semibold text-[#526256]">Top material groups</p>{materialGroups.length ? <ul className="mt-2 space-y-1 text-sm text-[#405448]">{materialGroups.map((group) => <li key={group.name} className="flex justify-between gap-2"><span>{group.name}</span><span className="font-mono">{group.slabs.toLocaleString()}</span></li>)}</ul> : <p className="mt-2 text-sm text-[#778074]">No material groups found yet.</p>}</div></div>
      {items[0] && <SampleSlabCard item={items[0]} />}
      <div className="flex flex-wrap gap-2"><OnboardingButton kind={reviewConfirmed ? "primary" : "quiet"} onClick={() => setReviewConfirmed(true)}>Looks right</OnboardingButton><OnboardingButton kind="quiet" onClick={() => { setReviewConfirmed(false); onBack(); }}>Fix something</OnboardingButton></div>
      <div className="rounded-2xl border border-[#d9d1c3] bg-[#fffdf9] p-4 text-xs leading-5 text-[#5f6b60]"><strong className="block text-sm text-[#405448]">Why we’re methodical</strong><p className="mt-1">SlabWare data leakage is why consent, careful counts, and a clear record matter. “The more scientific you are about something, the more likely it is to work.”</p><p className="mt-2"><strong>Own your data.</strong> I care about data integrity, and I know you do too. The QBR string helps etch connect its features; it does not give etch ownership of your data. You own it.</p></div>
      {showImport ? <div id="review-inventory-table" tabIndex={-1} className="overflow-x-auto rounded-2xl border border-[#ded5c6] bg-[#fffdf9]"><table className="min-w-[620px] w-full text-left text-xs"><thead className="bg-[#f1eee5] text-[#68786d]"><tr>{["Stone", "Finish", "Slabs", "Dimensions", "Supplier"].map((cell) => <th key={cell} className="px-3 py-3 font-semibold">{cell}</th>)}</tr></thead><tbody>{items.map((item, i) => <tr key={`${item.speciesName}-${i}`} className="border-t border-[#eee9df]"><td className="px-3 py-3"><strong className="block text-[#31493d]">{item.speciesName}</strong><span className="text-[#8a887c]">{item.stoneClassName}</span></td><td className="px-3 py-3">{item.finishName}</td><td className="px-3 py-3 font-mono">{item.slabCount}</td><td className="px-3 py-3">{item.lengthIn} × {item.widthIn} in</td><td className="px-3 py-3">{item.supplierName || "—"}</td></tr>)}</tbody></table></div> : <div className="rounded-2xl border border-[#d9d1c3] bg-[#fffdf9] p-5 text-sm text-[#6b7468]">No inventory rows were found in this source. You can skip import and continue setup.</div>}
      {showImport && <div className="space-y-2"><p className="text-xs font-semibold text-[#526256]">Choose the starting site for each inventory group</p>{items.map((item, index) => {
        const sampleImage = item.slabDetails?.find((slab) => slab.imageUrl)?.imageUrl ?? item.imageUrls?.[0];
        return <div key={`${item.speciesName}-${item.bundleCode ?? ""}-${index}`} className="flex flex-wrap items-center gap-3 rounded-xl border border-[#ded5c6] bg-[#fffdf9] p-3">
          {sampleImage ? <img src={sampleImage} alt={`Sample ${item.speciesName} slab`} loading="lazy" referrerPolicy="no-referrer" className="h-12 w-16 rounded-lg object-cover" /> : <span className="grid h-12 w-16 place-items-center rounded-lg bg-[#f0ece1] text-[10px] text-[#8a887c]">No photo</span>}
          <span className="min-w-0 flex-1"><strong className="block truncate text-sm text-[#31493d]">{item.speciesName}{item.bundleCode ? ` · ${item.bundleCode}` : ""}</strong><span className="text-xs text-[#818275]">{item.slabCount} slabs · {item.finishName}</span></span>
          <select value={item.facilityWhId ?? 1} onChange={(event) => setInventorySite(index, Number(event.target.value) === 2 ? 2 : 1)} aria-label={`Site for ${item.speciesName}`} className="rounded-lg border border-[#d9d1c3] bg-[#fffdf9] px-2 py-2 text-xs" data-testid={`select-inventory-site-${index}`}><option value={1}>{warehouseName}</option><option value={2}>{storefrontName}</option></select>
        </div>;
      })}</div>}
      <div className="vanessa-step-actions flex flex-wrap justify-between gap-3"><OnboardingButton kind="quiet" onClick={onBack}><ArrowLeft className="h-4 w-4" /> Back</OnboardingButton><div className="flex gap-2"><OnboardingButton kind="quiet" onClick={onSkip}>Continue without import</OnboardingButton>{showImport && <OnboardingButton disabled={!reviewConfirmed || Boolean(now)} onClick={onApprove}>{now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <PackageCheck className="h-4 w-4" />}{now || "Approve & import"}</OnboardingButton>}</div></div>
    </div>
  );
}

export function WarehouseStepForm({
  businessTypeChoice,
  setBusinessTypeChoice,
  warehouseName,
  setWarehouseName,
  storefrontName,
  setStorefrontName,
  now,
  onSubmit,
  onBack,
  continueCurrent,
}: {
  businessTypeChoice: string;
  setBusinessTypeChoice: (v: string) => void;
  warehouseName: string;
  setWarehouseName: (v: string) => void;
  storefrontName: string;
  setStorefrontName: (v: string) => void;
  now: string;
  onSubmit: (event: FormEvent) => void;
  onBack: () => void;
  continueCurrent: () => void;
}) {
  return (
    <form onSubmit={onSubmit} className="vanessa-step-form space-y-5">
      <div className="rounded-2xl border border-[#ded5c6] bg-[#f3f0e7] p-4"><p className="flex items-center gap-2 text-sm font-semibold text-[#3d5547]"><Warehouse className="h-4 w-4" /> One interactive warehouse, connected end to end</p><p className="mt-2 text-xs leading-5 text-[#738071]">Procurement, operations, warehouse, sales, marketing, and finance work from one shared view. etch connects Accounts Payable and Accounts Receivable to detailed line-item reporting. Site 1 is your private warehouse; Site 2 is your public showroom.</p></div>
      <fieldset onKeyDown={(event) => handleChoiceKeyboard(event, continueCurrent)} className="space-y-2"><legend className="text-xs font-semibold text-[#526256]">Choose your setup</legend><div role="radiogroup" aria-label="Business setup" className="grid grid-cols-1 gap-3 md:grid-cols-2">{[{ value: "showroom", title: "Showroom only", description: "A customer-facing showroom.", Icon: Store }, { value: "both", title: "Showroom and warehouse", description: "A public showroom plus a private worksite.", Icon: Warehouse }, { value: "own", title: "I import my own stone", description: "Start with the stone you already source.", Icon: Package }].map(({ value, title, description, Icon }) => <AnswerCard key={value} title={title} description={description} Icon={Icon} selected={businessTypeChoice === value} onClick={() => setBusinessTypeChoice(value)} testId={`card-business-type-${value}`} />)}</div></fieldset>
      <div className="grid gap-3 md:grid-cols-[1fr_auto]"><Input label="Primary warehouse" value={warehouseName} onChange={(e) => setWarehouseName(e.target.value)} data-testid="input-warehouse-name" /><div className="self-end rounded-xl bg-[#eee9df] px-4 py-3 text-xs text-[#677367]">Site 1<br /><span className="font-mono text-[#31493d]">Warehouse</span></div></div>
      <div className="grid gap-3 md:grid-cols-[1fr_auto]"><Input label="Showroom / customer-facing location" value={storefrontName} onChange={(e) => setStorefrontName(e.target.value)} data-testid="input-facility-showroom" /><div className="self-end rounded-xl bg-[#eee9df] px-4 py-3 text-xs text-[#677367]">Site 2<br /><span className="font-mono text-[#31493d]">Showroom</span></div></div>
      <div className="rounded-2xl border border-[#ded5c6] bg-[#fffdf9] p-4"><p className="text-xs font-semibold text-[#405448]">Here's how your yard works</p><div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">{lifecycleRows.map(([name, description], index) => <div key={name} className="rounded-lg bg-[#f6f3ec] p-2"><p className="text-[9px] font-mono text-[#899184]">0{index + 1}</p><strong className="text-[11px] text-[#405448]">{name}</strong><p className="mt-1 text-[10px] leading-4 text-[#778074]">{description}</p></div>)}</div></div>
      <div className="rounded-2xl border border-[#ded5c6] bg-[#f3f0e7] p-4"><p className="flex items-center gap-2 text-sm font-semibold text-[#3d5547]"><Warehouse className="h-4 w-4" /> A place for each slab</p><p className="mt-2 text-xs leading-5 text-[#738071]">Location names are the language your team will see. etch keeps the underlying identifiers out of the walkthrough.</p></div>
      <div className="vanessa-step-actions flex justify-between"><OnboardingButton kind="quiet" onClick={onBack}><ArrowLeft className="h-4 w-4" /> Back</OnboardingButton><OnboardingButton type="submit" disabled={!businessTypeChoice || !warehouseName.trim() || !storefrontName.trim() || Boolean(now)}>Continue <ArrowRight className="h-4 w-4" /></OnboardingButton></div>
    </form>
  );
}

export function DistributionStepView({
  distributionMode,
  setDistributionMode,
  values,
  hasSeededInventory,
  warehouseName,
  storefrontName,
  now,
  onBack,
  onSave,
  continueCurrent,
}: {
  distributionMode: "" | "automatic" | "manual";
  setDistributionMode: (v: "automatic" | "manual") => void;
  values: OnboardingAssistantData;
  hasSeededInventory: boolean;
  warehouseName: string;
  storefrontName: string;
  now: string;
  onBack: () => void;
  onSave: () => void;
  continueCurrent: () => void;
}) {
  return (
    <>
      <fieldset onKeyDown={(event) => handleChoiceKeyboard(event, continueCurrent)} className="mb-5 space-y-2"><legend className="mb-2 text-xs font-semibold text-[#526256]">Starting inventory placement</legend><div role="radiogroup" aria-label="Inventory placement" className="grid gap-3 md:grid-cols-2">{[{ value: "automatic", title: "Auto-distribute", description: "Place inventory into available den slots now.", Icon: Warehouse }, { value: "manual", title: "I'll place them myself", description: "Keep the inventory ready and arrange locations yourself.", Icon: Package }].map(({ value, title, description, Icon }) => <AnswerCard key={value} title={title} description={description} Icon={Icon} selected={distributionMode === value} onClick={() => setDistributionMode(value as "automatic" | "manual")} />)}</div></fieldset>
      <div className="space-y-5">
        <div className="rounded-2xl border border-[#d9d1c3] bg-[#fffdf9] p-5"><p className="font-serif text-2xl text-[#2b4438]">One lifecycle at every site</p><p className="mt-1 text-xs leading-5 text-[#7a8074]">Stone comes in, gets checked, waits, gets a home, gets claimed, leaves, and moves on—at every site, every time.</p><div className="mt-4 grid gap-2 md:grid-cols-2">{lifecycleRows.map(([name, description], index) => <div key={name} className="rounded-xl border border-[#ece7dd] bg-[#fbfaf7] p-3"><p className="text-[10px] font-mono text-[#899184]">{String(index + 1).padStart(2, "0")}</p><strong className="text-xs text-[#405448]">{name}</strong><p className="mt-1 text-xs leading-5 text-[#778074]">{description}</p></div>)}</div></div>
        <p className="text-sm leading-6 text-[#647166]">Site 1 is your nonpublic warehouse. Site 2 is your public-facing showroom. Imported inventory starts in that site’s Hold-in stage; this step places each reviewed slab in an available den slot. You can rename zones and bays later.</p>
        {values.autoDistributionSummary && <div className="rounded-xl border border-[#d9d1c3] bg-[#edf2e9] p-4 text-sm text-[#465a4a]"><strong>Inventory placed</strong><p className="mt-1 text-xs">{values.autoDistributionSummary.distributedSlabs.toLocaleString()} slabs across {values.autoDistributionSummary.distributedBundles.toLocaleString()} bundles.</p><p className="mt-1 text-xs">{values.autoDistributionSummary.bySite.map((site) => `${site.whId === 1 ? warehouseName : storefrontName}: ${site.slabs} slabs in ${site.denCount} dens`).join(" · ")}</p></div>}
        <div className="rounded-xl border border-[#dfd3bf] bg-[#f4efe4] p-4 text-xs leading-5 text-[#6e705f]"><strong className="font-semibold text-[#495b4c]">Financial staging is separate from physical sites.</strong> In the 1-3-7 Double Play, 0.0.0 and 3.0.0 are financial staging dens; 0.0.1 is Accounts Payable and 3.0.1 is Accounts Receivable. They are not additional warehouses or steps in the physical inventory flow.</div>
        <div className="vanessa-step-actions flex justify-between"><OnboardingButton kind="quiet" onClick={onBack}><ArrowLeft className="h-4 w-4" /> Back</OnboardingButton><OnboardingButton disabled={!distributionMode || Boolean(now)} onClick={onSave}>{now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}{hasSeededInventory ? "Continue" : "Continue without import"} <ArrowRight className="h-4 w-4" /></OnboardingButton></div>
      </div>
    </>
  );
}

export function ShowroomStepForm({
  values,
  showroomLinkCopied,
  onCopy,
  updateData,
  now,
  onBack,
  onSubmit,
  continueCurrent,
}: {
  values: OnboardingAssistantData;
  showroomLinkCopied: boolean;
  onCopy: () => void;
  updateData: (key: keyof OnboardingAssistantData, value: OnboardingAssistantData[keyof OnboardingAssistantData]) => void;
  now: string;
  onBack: () => void;
  onSubmit: (event: FormEvent) => void;
  continueCurrent: () => void;
}) {
  const linkDisplay = values.showroomUrl || (values.organizationSlug ? `${window.location.origin}/showroom/${values.organizationSlug}` : "Your link will appear once the workspace is ready.");
  return (
    <form onSubmit={onSubmit} className="vanessa-step-form space-y-5">
      <div className="rounded-2xl border border-[#d8cebc] bg-[#fffdf9] p-5"><div className="flex items-start gap-3"><Store className="mt-1 h-5 w-5 text-[#71836f]" /><div className="min-w-0 flex-1"><p className="text-xs font-semibold text-[#68766b]">Your private workspace link</p><p className="mt-1 break-all font-mono text-sm text-[#31493d]">{linkDisplay}</p></div></div><div className="mt-4 flex justify-end"><OnboardingButton kind="quiet" onClick={onCopy}><Clipboard className="h-4 w-4" />{showroomLinkCopied ? "Copied" : "Copy showroom link"}</OnboardingButton></div><p className="mt-3 text-[11px] leading-5 text-[#8a887c]">The link is shown only here. Vanessa never sends it to anyone for you.</p></div>
      <fieldset onKeyDown={(event) => handleChoiceKeyboard(event, continueCurrent)} className="space-y-2"><legend className="text-xs font-semibold text-[#526256]">Choose your price display</legend><div role="radiogroup" aria-label="Showroom price display" className="grid gap-3 md:grid-cols-2">{[{ value: "public", title: "Show prices", description: "Display prices on your public showroom.", Icon: Globe2 }, { value: "hidden", title: "Hide prices", description: "Keep prices out of the public showroom.", Icon: EyeOff }, { value: "quote_only", title: "Request a quote", description: "Invite customers to request pricing.", Icon: MessageCircle }].map(({ value, title, description, Icon }) => <AnswerCard key={value} title={title} description={description} Icon={Icon} selected={(values.showroomPriceVisibility ?? "quote_only") === value} onClick={() => updateData("showroomPriceVisibility", value as "public" | "hidden" | "quote_only")} />)}</div></fieldset>
      <div className="vanessa-step-actions flex justify-between"><OnboardingButton kind="quiet" onClick={onBack}><ArrowLeft className="h-4 w-4" /> Back</OnboardingButton><OnboardingButton type="submit" disabled={Boolean(now)}>{now || "Save showroom"}<ArrowRight className="h-4 w-4" /></OnboardingButton></div>
    </form>
  );
}

function ProcessorConnectCard({
  processor,
  status,
  onStart,
}: {
  processor: "stripe" | "square";
  status: PaymentProcessorStatus | undefined;
  onStart: (p: "stripe" | "square") => void;
}) {
  const title = processor === "stripe" ? "Stripe" : "Square";
  const canConnect = Boolean(status?.configured && status.canManage);
  const badge = canConnect ? "Connect securely" : status?.canManage ? "Not available yet" : "Workspace admin only";
  const body = canConnect
    ? "Continue to secure authorization. Credentials stay outside Vanessa."
    : status?.canManage
      ? `${title} Connect is not configured by etch yet. You can set it up later in Settings.`
      : "A workspace admin can connect this processor.";
  return (
    <button type="button" disabled={!canConnect} onClick={() => onStart(processor)} className="rounded-2xl border border-[#d9d1c3] bg-[#fffdf9] p-5 text-left disabled:cursor-not-allowed disabled:opacity-55">
      <span className="font-mono text-xs uppercase tracking-wider text-[#a16b4f]">{badge}</span>
      <strong className="mt-2 block font-serif text-2xl text-[#30473b]">{title}</strong>
      <span className="mt-2 block text-xs leading-5 text-[#7c8175]">{body}</span>
    </button>
  );
}

export function PaymentsStepView({
  paymentMethods,
  setPaymentMethods,
  isLoadingStatus,
  connectedProcessor,
  paymentStatus,
  startProcessor,
  humanHelp,
  setHumanHelp,
  canContinue,
  now,
  onBack,
  continueCurrent,
}: {
  paymentMethods: string[];
  setPaymentMethods: (updater: (prev: string[]) => string[]) => void;
  isLoadingStatus: boolean;
  connectedProcessor: string;
  paymentStatus: { stripe: PaymentProcessorStatus; square: PaymentProcessorStatus } | undefined;
  startProcessor: (processor: "stripe" | "square") => void;
  humanHelp: boolean;
  setHumanHelp: (v: boolean) => void;
  canContinue: boolean;
  now: string;
  onBack: () => void;
  continueCurrent: () => void;
}) {
  const toggleMethod = (title: string, selected: boolean) => {
    setPaymentMethods((selectedMethods) => {
      if (selected) return selectedMethods.filter((item) => item !== title);
      if (title === notYetPayment) return [notYetPayment];
      return [...selectedMethods.filter((item) => item !== notYetPayment), title];
    });
  };
  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-[#d9d1c3] bg-[#f2efe5] p-4"><div className="flex items-start gap-3"><ShieldCheck className="mt-0.5 h-4 w-4 text-[#557262]" /><p className="text-xs leading-5 text-[#677268]">Vanessa will never ask for or store payment credentials in conversation. Connection happens only in the secure payment flow; you can manage it later in Settings.</p></div></div>
      <fieldset onKeyDown={(event) => handleChoiceKeyboard(event, continueCurrent)} className="space-y-2"><legend className="text-xs font-semibold text-[#526256]">How do your customers usually pay?</legend><div role="group" aria-label="Payment methods" className="grid grid-cols-1 gap-3 md:grid-cols-2">{paymentOptions.map(({ title, description, Icon }) => { const selected = paymentMethods.includes(title); return <AnswerCard key={title} title={title} description={description} Icon={Icon} choiceType="checkbox" selected={selected} onClick={() => toggleMethod(title, selected)} />; })}</div></fieldset>
      {paymentMethods.includes("Card online") && (
        <div className="space-y-3 rounded-2xl border border-[#ded5c6] bg-[#fffdf9] p-4">
          <p className="text-sm font-semibold text-[#405448]">Connect your processor</p>
          {isLoadingStatus && <div className="grid gap-3 md:grid-cols-2" aria-label="Checking processor availability"><div className="h-32 animate-pulse rounded-2xl bg-[#e9e3d7]" /><div className="h-32 animate-pulse rounded-2xl bg-[#e9e3d7]" /></div>}
          {connectedProcessor ? <div className="flex items-center gap-3 rounded-xl border border-[#cddacb] bg-[#edf3e9] p-4"><CheckCircle2 className="h-5 w-5 text-[#587c61]" /><p className="text-sm text-[#435c49]">{connectedProcessor} is connected to this workspace.</p></div> : paymentStatus && <div className="grid gap-3 md:grid-cols-2"><ProcessorConnectCard processor="stripe" status={paymentStatus.stripe} onStart={startProcessor} /><ProcessorConnectCard processor="square" status={paymentStatus.square} onStart={startProcessor} /></div>}
        </div>
      )}
      <label className="flex items-start gap-3 rounded-xl border border-[#ded5c6] bg-[#fffdf9] p-4 text-sm text-[#59675b]"><input type="checkbox" checked={humanHelp} onChange={(e) => setHumanHelp(e.target.checked)} className="mt-0.5 accent-[#25483e]" />I’d like a person to help me with payment setup.</label>
      <p className="text-xs leading-5 text-[#7c8175]">Online invoice checkout can make funds available sooner, but settlement timing depends on your processor and account.</p>
      <div className="vanessa-step-actions flex justify-between"><OnboardingButton kind="quiet" onClick={onBack}><ArrowLeft className="h-4 w-4" /> Back</OnboardingButton><OnboardingButton onClick={continueCurrent} disabled={!canContinue || Boolean(now)}>Continue <ArrowRight className="h-4 w-4" /></OnboardingButton></div>
    </div>
  );
}

export function TermsStepView({
  accepted,
  setAccepted,
  humanHelp,
  setHumanHelp,
  now,
  onBack,
  onFinish,
}: {
  accepted: string[];
  setAccepted: (v: string[]) => void;
  humanHelp: boolean;
  setHumanHelp: (v: boolean) => void;
  now: string;
  onBack: () => void;
  onFinish: () => void;
}) {
  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-[#d9d1c3] bg-[#f2efe5] p-4"><p className="font-serif text-2xl text-[#30473b]">Your data, your call.</p><p className="mt-2 text-sm leading-6 text-[#68766b]">You retain ownership of your company’s inventory and operational data. etch processes it to provide your workspace; review each policy before continuing.</p></div>
      <div className="space-y-2"><label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#ded5c6] bg-[#fffdf9] p-4 text-sm leading-6 text-[#415448]"><input type="checkbox" checked={accepted.length === policyRows.length} onChange={(e) => setAccepted(e.target.checked ? policyRows.map(([key]) => key) : [])} className="mt-1 accent-[#25483e]" data-testid="checkbox-policy-consent" /><span>I accept the Terms of Use, Privacy Policy, GDPR data notice, CCPA notice, and Own Your Data policy.</span></label><div className="flex gap-4 pl-7 text-xs"><a href="/tou" target="_blank" rel="noreferrer" className="font-semibold text-[#71836f] underline underline-offset-2">Terms</a><a href="/own-your-data" target="_blank" rel="noreferrer" className="font-semibold text-[#71836f] underline underline-offset-2">Privacy</a></div></div>
      <label className="flex items-start gap-3 rounded-xl bg-[#f0ece1] p-4 text-xs leading-5 text-[#647064]"><input type="checkbox" checked={humanHelp} onChange={(e) => setHumanHelp(e.target.checked)} className="mt-0.5 accent-[#25483e]" />I’d like a human to follow up about onboarding. <span className="sr-only">Optional</span></label>
      <div className="vanessa-step-actions flex justify-between"><OnboardingButton kind="quiet" onClick={onBack}><ArrowLeft className="h-4 w-4" /> Back</OnboardingButton><OnboardingButton onClick={onFinish} disabled={accepted.length < 4 || Boolean(now)}>{now ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}{now || "Create my workspace"}</OnboardingButton></div>
    </div>
  );
}

export function MobileContinueBar({
  welcome,
  activeIndex,
  current,
  now,
  canContinue,
  onBack,
  onSkip,
  onContinue,
}: {
  welcome: boolean;
  activeIndex: number;
  current: Step;
  now: string;
  canContinue: boolean;
  onBack: () => void;
  onSkip: () => void;
  onContinue: () => void;
}) {
  const ctaLabel = welcome ? "Let's get started" : current === "terms" ? "Create my workspace" : "Continue";
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 flex flex-col gap-2 border-t border-[#d9d0c1] bg-[#faf8f2]/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur md:hidden">
      <div className="flex min-h-8 items-center gap-4">
        {!welcome && activeIndex > 0 && <button type="button" onClick={onBack} className="text-sm font-semibold text-[#60755f]">Back</button>}
        {!welcome && optionalSteps.has(current) && <button type="button" onClick={onSkip} className="text-sm text-[#7a8074]">Skip for now</button>}
      </div>
      <OnboardingButton className="min-h-12 w-full" onClick={onContinue} disabled={Boolean(now) || !canContinue}>{ctaLabel} <ArrowRight className="h-4 w-4" /></OnboardingButton>
    </div>
  );
}

export function SkipStepDialog({
  pendingSkip,
  onKeep,
  onConfirm,
}: {
  pendingSkip: Step;
  onKeep: () => void;
  onConfirm: () => void;
}) {
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="skip-title" className="fixed inset-0 z-50 grid place-items-center bg-[#17251f]/35 p-4">
      <section className="w-full max-w-sm rounded-3xl border border-[#d9d0c1] bg-[#faf8f2] p-6 shadow-2xl">
        <p className="font-mono text-[10px] uppercase tracking-[.18em] text-[#a36a4e]">One quick check</p>
        <h2 id="skip-title" className="mt-2 font-serif text-3xl text-[#263f34]">Skip {stepLabels[pendingSkip]}?</h2>
        <p className="mt-2 text-sm leading-6 text-[#6b776b]">I’ll save that you skipped this step. You can return to it later in setup.</p>
        <div className="mt-5 flex justify-end gap-2"><OnboardingButton kind="quiet" onClick={onKeep}>Keep this step</OnboardingButton><OnboardingButton onClick={onConfirm}>Skip once <ArrowRight className="h-4 w-4" /></OnboardingButton></div>
      </section>
    </div>
  );
}
