import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useGetOnboardingAssistantState, useSendOnboardingAssistantMessage, useUpdateOnboardingAssistantState, getGetOnboardingAssistantStateQueryKey } from "@workspace/api-client-react";
import { Headphones, MessageCircle, Mic, MicOff, Pause, Play, Send, Volume2, VolumeX, X } from "lucide-react";
import { fetchReplyVoiceAudio, savedSoundEnabled, savedVoiceId, saveSoundEnabled, saveVoiceId, VANESSA_PREFERENCE_EVENT, type VanessaVoiceId } from "@/lib/vanessa-voice";

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

const stageText = "In, Delta, Hold-in, Location available, Hold-out, Out, Onward.";
const railsText = "The 1-3-7 Double Play financial rails are separate: 0.0.0 and 0.0.1, plus 3.0.0 and 3.0.1. 0.0.1 is Accounts Payable and 3.0.1 is Accounts Receivable. These are financial rails, not physical locations.";
const checklistSteps = [
  ["intro", "Your company"],
  ["payments", "Payments"],
  ["warehouse", "Warehouse"],
  ["inventory", "Inventory"],
  ["review", "Review"],
  ["distribution", "Placement"],
  ["showroom", "Showroom"],
  ["terms", "Policies"],
] as const;

type AssistantMessage = { id: string; role: "assistant" | "user"; content: string; createdAt: string };

function ChecklistBadge({ status }: { status: string }) {
  const tone =
    status === "Complete"
      ? "text-[#52745d]"
      : status === "Skipped"
        ? "text-[#9a7758]"
        : status === "Current"
          ? "font-semibold text-[#31493d]"
          : "text-[#9a9a8e]";
  return <span className={tone}>{status}</span>;
}

function buildChecklist(
  assistantState: { completedSteps: string[]; skippedSteps: string[]; currentStep: string } | undefined,
) {
  return checklistSteps.map(([step, label]) => {
    let status = "Remaining";
    if (assistantState?.completedSteps.includes(step)) status = "Complete";
    else if (assistantState?.skippedSteps.includes(step)) status = "Skipped";
    else if (assistantState?.currentStep === step) status = "Current";
    return { label, status };
  });
}

function VanessaMessageList({
  isLoading,
  isError,
  onRetry,
  messages,
  isPending,
  silencePrompt,
  pauseOffer,
  paused,
  onPause,
  audioError,
  error,
}: {
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  messages: AssistantMessage[];
  isPending: boolean;
  silencePrompt: boolean;
  pauseOffer: boolean;
  paused: boolean;
  onPause: () => void;
  audioError: string;
  error: string;
}) {
  return (
    <div className="flex-1 space-y-4 overflow-y-auto px-4 py-5" aria-live="polite">
      {isLoading && <div className="space-y-3" aria-label="Loading conversation"><div className="h-14 w-4/5 animate-pulse rounded-2xl bg-[#e8e1d4]" /><div className="h-20 w-3/5 animate-pulse rounded-2xl bg-[#e8e1d4]" /></div>}
      {isError && <div role="alert" className="rounded-2xl border border-[#d7bd7e] bg-[#f8f0dc] p-4 text-sm text-[#6b5628]">I can’t reach the conversation yet. <button className="ml-1 font-semibold underline" onClick={onRetry}>Try again</button></div>}
      {!isLoading && !messages.length && <div className="rounded-2xl bg-[#efe9dc] p-4 text-sm leading-6 text-[#45584f]">I can help with stone inventory, your showroom, and the next operational step. What would be useful right now?</div>}
      {messages.map((message) => <div key={message.id} className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-6 ${message.role === "assistant" ? "bg-[#eee8dc] text-[#35483f]" : "ml-auto bg-[#dbe5dc] text-[#203b32]"}`}><p>{message.content}</p><time className="mt-1 block text-[10px] opacity-50">{new Date(message.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time></div>)}
      {isPending && <div className="h-12 w-3/5 animate-pulse rounded-2xl bg-[#e8e1d4]" aria-label="Vanessa is responding" />}
      {silencePrompt && !paused && <p className="text-center text-xs text-[#778277]">Still with me? Take your time.</p>}
      {pauseOffer && !paused && <div className="rounded-xl bg-[#efe9dc] p-3 text-center text-xs text-[#667267]">Would you like to pause and resume later? <button type="button" onClick={onPause} className="ml-1 font-semibold text-[#405a48] underline underline-offset-2">Pause here</button></div>}
      {paused && <div className="rounded-xl border border-[#c9d5c8] bg-[#edf1e8] p-3 text-xs text-[#526357]">We’ve paused here. Resume whenever you’re ready.</div>}
      {audioError && <p role="status" className="rounded-xl border border-[#d7bd7e] bg-[#f8f0dc] p-3 text-xs text-[#6b5628]">{audioError}</p>}
      {error && <p role="alert" className="rounded-xl border border-[#d7bd7e] bg-[#f8f0dc] p-3 text-xs text-[#6b5628]">{error}</p>}
    </div>
  );
}

export function VanessaAssistant() {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [paused, setPaused] = useState(false);
  const [silencePrompt, setSilencePrompt] = useState(false);
  const [pauseOffer, setPauseOffer] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [voiceId, setVoiceId] = useState<VanessaVoiceId>(() => savedVoiceId());
  const [transientMessages, setTransientMessages] = useState<AssistantMessage[]>([]);
  const [audioError, setAudioError] = useState("");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");
  const timer = useRef<number | null>(null);
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const queryClient = useQueryClient();
  const stateQuery = useGetOnboardingAssistantState();
  const send = useSendOnboardingAssistantMessage();
  const update = useUpdateOnboardingAssistantState();
  const historicalMessages = useMemo(() => stateQuery.data?.state.messages ?? [], [stateQuery.data?.state.messages]);
  const messages = useMemo(() => {
    const ids = new Set(historicalMessages.map((message) => message.id));
    return [...historicalMessages, ...transientMessages.filter((message) => !ids.has(message.id))];
  }, [historicalMessages, transientMessages]);
  const assistantState = stateQuery.data?.state;
  useEffect(() => {
    if (assistantState?.data.paused !== undefined) setPaused(assistantState.data.paused);
  }, [assistantState?.data.paused]);
  useEffect(() => {
    setVoiceEnabled(savedSoundEnabled());
    setVoiceId(savedVoiceId());
    const syncPreferences = () => {
      setVoiceEnabled(savedSoundEnabled());
      setVoiceId(savedVoiceId());
      if (!savedSoundEnabled()) audioRef.current?.pause();
    };
    window.addEventListener(VANESSA_PREFERENCE_EVENT, syncPreferences);
    return () => window.removeEventListener(VANESSA_PREFERENCE_EVENT, syncPreferences);
  }, []);
  useEffect(() => () => {
    recognition.current?.stop();
    audioRef.current?.pause();
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
  }, []);
  const checklist = buildChecklist(assistantState);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: getGetOnboardingAssistantStateQueryKey() });
  };
  const sendMessage = async (value: string) => {
    const message = value.trim();
    if (!message || send.isPending) return;
    if (/password|secret key|access token|webhook secret|card number|payment credential/i.test(message)) {
      setError("Please keep payment credentials in Settings. Vanessa never collects them here.");
      return;
    }
    setDraft("");
    setError("");
    try {
      const result = await send.mutateAsync({ data: { message } });
      const historicalIds = new Set((stateQuery.data?.state.messages ?? []).map((item) => item.id));
      const exchange = result.state.messages.filter((item) => !historicalIds.has(item.id));
      setTransientMessages((previous) => {
        const known = new Set(previous.map((item) => item.id));
        return [...previous, ...exchange.filter((item) => !known.has(item.id))];
      });
      if (/ask for a person|human help|person to help|human handoff/i.test(message)) {
        const state = result.state;
        const updated = await update.mutateAsync({
          data: {
            action: "save",
            nextStep: state.currentStep,
            data: { ...state.data, contactRequested: true },
          },
        });
        queryClient.setQueryData(getGetOnboardingAssistantStateQueryKey(), (old: typeof stateQuery.data | undefined) =>
          old ? { ...old, state: { ...updated.state, messages: old.state.messages } } : updated
        );
      }
      const reply = [...exchange].reverse().find((item) => item.role === "assistant");
      const soundEnabled = savedSoundEnabled();
      const selectedVoiceId = savedVoiceId();
      setVoiceEnabled(soundEnabled);
      setVoiceId(selectedVoiceId);
      if (reply && soundEnabled) {
        setAudioError("");
        try {
          const url = await fetchReplyVoiceAudio(reply.content, selectedVoiceId);
          if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
          audioUrlRef.current = url;
          const audio = new Audio(url);
          audioRef.current = audio;
          audio.onerror = () => setAudioError("Audio is unavailable. Vanessa’s reply remains visible above.");
          await audio.play();
        } catch {
          setAudioError("Audio is unavailable. Vanessa’s reply remains visible above.");
        }
      }
    } catch {
      setError("I couldn't send that just now. Please try again.");
    }
  };

  useEffect(() => {
    if (!open || paused || send.isPending) return;
    setSilencePrompt(false);
    setPauseOffer(false);
    timer.current = window.setTimeout(() => {
      setSilencePrompt(true);
      timer.current = window.setTimeout(() => setPauseOffer(true), 8000);
    }, 8000);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [open, paused, send.isPending, messages.length, draft]);

  const togglePause = async () => {
    try {
      await update.mutateAsync({
        data: {
          action: paused ? "save" : "pause",
          nextStep: stateQuery.data?.state.currentStep,
          data: paused ? { paused: false } : undefined,
        },
      });
      await refresh();
      setPaused(!paused);
      setSilencePrompt(false);
    } catch {
      setError("I couldn't update the conversation state. Please try again.");
    }
  };
  const toggleListening = () => {
    if (listening) {
      recognition.current?.stop();
      setListening(false);
      return;
    }
    const browserSpeech = window as Window & {
      SpeechRecognition?: SpeechRecognitionConstructor;
      webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };
    const SpeechRecognition = browserSpeech.SpeechRecognition ?? browserSpeech.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setError("Voice input isn’t available in this browser. You can type your message instead.");
      return;
    }
    const instance = new SpeechRecognition();
    instance.lang = "en-US";
    instance.interimResults = false;
    instance.maxAlternatives = 1;
    instance.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim();
      if (transcript) setDraft((currentDraft) => `${currentDraft}${currentDraft ? " " : ""}${transcript}`);
      setListening(false);
    };
    instance.onerror = () => {
      setListening(false);
      setError("I couldn’t hear that. Try again or type your message.");
    };
    instance.onend = () => setListening(false);
    recognition.current = instance;
    setError("");
    setListening(true);
    try {
      instance.start();
    } catch {
      setListening(false);
      setError("Voice input could not start. Try again or type your message.");
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="button-open-vanessa"
        aria-label="Open Vanessa assistant"
        className="fixed bottom-5 right-5 z-40 flex items-center gap-3 rounded-full bg-[#25483e] px-4 py-3 text-[#f5f0e5] shadow-[0_14px_40px_rgba(33,58,50,.24)] transition-transform hover:-translate-y-0.5"
      >
        <span className="grid h-9 w-9 place-items-center rounded-full bg-[#d8bd9b] text-[#25483e]"><MessageCircle className="h-4 w-4" /></span>
        <span className="text-left"><span className="block text-sm font-semibold">Vanessa</span><span className="block text-[10px] text-white/70">Stone-literate help</span></span>
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-end bg-[#14231f]/25 sm:items-end sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
          <section aria-label="Vanessa assistant" className="flex h-[min(700px,92dvh)] w-full max-w-[420px] flex-col overflow-hidden rounded-t-[26px] border border-[#d8cebc] bg-[#f9f6ef] shadow-2xl sm:rounded-[26px]">
            <header className="flex items-center justify-between border-b border-[#ddd4c5] bg-[#25483e] px-5 py-4 text-[#f5f0e5]">
              <div className="flex items-center gap-3"><span className="vanessa-wave grid h-10 w-10 place-items-center rounded-full border border-white/20 bg-[#d8bd9b] text-[#25483e]"><Headphones className="h-4 w-4" /></span><div><h2 className="font-serif text-xl">Vanessa</h2><p className="text-[11px] text-white/70">Your etch operations guide</p></div></div>
              <div className="flex items-center gap-1">
                <button type="button" aria-label={voiceEnabled ? "Turn voice off" : "Turn voice on"} aria-pressed={voiceEnabled} onClick={() => { const enabled = !voiceEnabled; setVoiceEnabled(enabled); saveSoundEnabled(enabled); saveVoiceId(voiceId); if (!enabled) audioRef.current?.pause(); }} className="rounded-full p-2 hover:bg-white/10">{voiceEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}</button>
                <button type="button" aria-label="Close Vanessa" onClick={() => setOpen(false)} className="rounded-full p-2 hover:bg-white/10"><X className="h-4 w-4" /></button>
              </div>
            </header>
            <div className="border-b border-[#ddd4c5] bg-[#f2eee5] px-4 py-3">
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-[.14em] text-[#788176]">Setup checklist</p>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                {checklist.map((item) => <div key={item.label} className="flex items-center justify-between gap-2 text-[10px]">
                  <span className="truncate text-[#59685d]">{item.label}</span>
                  <ChecklistBadge status={item.status} />
                </div>)}
              </div>
            </div>
            <VanessaMessageList
              isLoading={stateQuery.isLoading}
              isError={stateQuery.isError}
              onRetry={() => void stateQuery.refetch()}
              messages={messages}
              isPending={send.isPending}
              silencePrompt={silencePrompt}
              pauseOffer={pauseOffer}
              paused={paused}
              onPause={() => void togglePause()}
              audioError={audioError}
              error={error}
            />
            <div className="border-t border-[#ddd4c5] p-3">
              <div className="mb-2 flex gap-2 overflow-x-auto">
                <button type="button" onClick={() => void sendMessage("Explain the stone lifecycle")} className="shrink-0 rounded-full border border-[#d4c9b5] px-3 py-1.5 text-[11px] text-[#536257] hover:bg-[#eee8dc]">Stone lifecycle</button>
                <button type="button" onClick={() => void sendMessage("Explain the 1-3-7 Double Play rails")} className="shrink-0 rounded-full border border-[#d4c9b5] px-3 py-1.5 text-[11px] text-[#536257] hover:bg-[#eee8dc]">Financial rails</button>
                <button type="button" onClick={() => void sendMessage("I would like a person to help")} className="shrink-0 rounded-full border border-[#d4c9b5] px-3 py-1.5 text-[11px] text-[#536257] hover:bg-[#eee8dc]">Ask for a person</button>
              </div>
              <form className="flex items-center gap-2" onSubmit={(event: FormEvent) => { event.preventDefault(); void sendMessage(draft); }}>
                <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Ask Vanessa…" maxLength={2000} className="min-w-0 flex-1 rounded-xl border border-[#d8cebc] bg-[#fffdf8] px-3 py-3 text-sm outline-none focus:border-[#789187]" aria-label="Message Vanessa" data-testid="input-vanessa-message" />
                <button type="button" onClick={toggleListening} title={listening ? "Stop voice input" : "Speak a message"} aria-label={listening ? "Stop voice input" : "Speak a message"} className="rounded-xl border border-[#d8cebc] p-3 text-[#526357] hover:bg-[#eee8dc]">{listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}</button>
                <button type="button" onClick={togglePause} title={paused ? "Resume conversation" : "Pause conversation"} aria-label={paused ? "Resume conversation" : "Pause conversation"} className="rounded-xl border border-[#d8cebc] p-3 text-[#526357] hover:bg-[#eee8dc]">{paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}</button>
                <button type="submit" disabled={!draft.trim() || send.isPending} aria-label="Send message" className="rounded-xl bg-[#25483e] p-3 text-white disabled:opacity-40"><Send className="h-4 w-4" /></button>
              </form>
              <p className="mt-2 text-[10px] leading-4 text-[#888579]">Never share card numbers, passwords, or payment credentials here. Voice input uses your browser’s speech recognition feature; availability and processing depend on your browser. Manage payment connections in Settings.</p>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

export const VANESSA_OPERATIONAL_LIFECYCLE = stageText;
export const VANESSA_FINANCIAL_RAILS = railsText;
