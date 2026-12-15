import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useGetOnboardingAssistantState, useSendOnboardingAssistantMessage, useUpdateOnboardingAssistantState, getGetOnboardingAssistantStateQueryKey } from "@workspace/api-client-react";
import { Headphones, MessageCircle, Pause, Send, X } from "lucide-react";

const stageText = "In, Delta, Hold-in, Location, Hold-out, Out, Onward.";
const railsText = "The 1-3-7 Double Play financial rails are separate: 0.0.0 and 0.0.1, plus 3.0.0 and 3.0.1. 0.0.1 is Accounts Payable and 3.0.1 is Accounts Receivable. These are financial rails, not physical locations.";
const spokenUrls = new Set<string>();

function speak(text: string) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const speechText = text.replace(/https?:\/\/[^\s]+/gi, (url) => {
    if (spokenUrls.has(url)) return "the link";
    spokenUrls.add(url);
    return `the link, ${url.replace(/^https?:\/\//i, "").split("").join(" ")}`;
  });
  const utterance = new SpeechSynthesisUtterance(speechText);
  utterance.rate = 0.94;
  utterance.pitch = 1;
  const voices = window.speechSynthesis.getVoices();
  const warmVoice = voices.find((voice) => /en-US|en-CA|en-GB/i.test(voice.lang) && /female|samantha|ava|serena/i.test(voice.name));
  if (warmVoice) utterance.voice = warmVoice;
  window.speechSynthesis.speak(utterance);
}

export function VanessaAssistant() {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [paused, setPaused] = useState(false);
  const [silencePrompt, setSilencePrompt] = useState(false);
  const [error, setError] = useState("");
  const timer = useRef<number | null>(null);
  const queryClient = useQueryClient();
  const stateQuery = useGetOnboardingAssistantState();
  const send = useSendOnboardingAssistantMessage();
  const update = useUpdateOnboardingAssistantState();
  const messages = useMemo(() => stateQuery.data?.state.messages ?? [], [stateQuery.data?.state.messages]);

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
      await refresh();
      if (/ask for a person|human help|person to help|human handoff/i.test(message)) {
        const state = result.state;
        await update.mutateAsync({
          data: {
            action: "save",
            nextStep: state.currentStep,
            data: { ...state.data, contactRequested: true },
          },
        });
        await refresh();
      }
      const reply = result.state.messages[result.state.messages.length - 1];
      if (reply?.role === "assistant") speak(reply.content);
    } catch {
      setError("I couldn't send that just now. Please try again.");
    }
  };

  useEffect(() => {
    if (!open || paused) return;
    setSilencePrompt(false);
    timer.current = window.setTimeout(() => setSilencePrompt(true), 8000);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [open, paused, messages.length]);

  const togglePause = async () => {
    try {
      await update.mutateAsync({ data: { action: paused ? "save" : "pause", nextStep: stateQuery.data?.state.currentStep } });
      await refresh();
      setPaused(!paused);
      setSilencePrompt(false);
    } catch {
      setError("I couldn't update the conversation state. Please try again.");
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
              <button type="button" aria-label="Close Vanessa" onClick={() => setOpen(false)} className="rounded-full p-2 hover:bg-white/10"><X className="h-4 w-4" /></button>
            </header>
            <div className="flex-1 space-y-4 overflow-y-auto px-4 py-5" aria-live="polite">
              {stateQuery.isLoading && <div className="space-y-3" aria-label="Loading conversation"><div className="h-14 w-4/5 animate-pulse rounded-2xl bg-[#e8e1d4]" /><div className="h-20 w-3/5 animate-pulse rounded-2xl bg-[#e8e1d4]" /></div>}
              {stateQuery.isError && <div className="rounded-2xl border border-[#d9b8a6] bg-[#f5e8df] p-4 text-sm">I can’t reach the conversation yet. <button className="ml-1 font-semibold underline" onClick={() => void stateQuery.refetch()}>Try again</button></div>}
              {!stateQuery.isLoading && !messages.length && <div className="rounded-2xl bg-[#efe9dc] p-4 text-sm leading-6 text-[#45584f]">I can help with stone inventory, your showroom, and the next operational step. What would be useful right now?</div>}
              {messages.map((message) => <div key={message.id} className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-6 ${message.role === "assistant" ? "bg-[#eee8dc] text-[#35483f]" : "ml-auto bg-[#dbe5dc] text-[#203b32]"}`}><p>{message.content}</p><time className="mt-1 block text-[10px] opacity-50">{new Date(message.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time></div>)}
              {send.isPending && <div className="h-12 w-3/5 animate-pulse rounded-2xl bg-[#e8e1d4]" aria-label="Vanessa is responding" />}
              {silencePrompt && !paused && <p className="text-center text-xs text-[#778277]">Take your time. I’m here when you’re ready.</p>}
              {paused && <div className="rounded-xl border border-[#c9d5c8] bg-[#edf1e8] p-3 text-xs text-[#526357]">We’ve paused here. Resume whenever you’re ready.</div>}
              {error && <p role="alert" className="text-xs text-[#a04e35]">{error}</p>}
            </div>
            <div className="border-t border-[#ddd4c5] p-3">
              <div className="mb-2 flex gap-2 overflow-x-auto">
                <button type="button" onClick={() => void sendMessage("Explain the stone lifecycle")} className="shrink-0 rounded-full border border-[#d4c9b5] px-3 py-1.5 text-[11px] text-[#536257] hover:bg-[#eee8dc]">Stone lifecycle</button>
                <button type="button" onClick={() => void sendMessage("Explain the 1-3-7 Double Play rails")} className="shrink-0 rounded-full border border-[#d4c9b5] px-3 py-1.5 text-[11px] text-[#536257] hover:bg-[#eee8dc]">Financial rails</button>
                <button type="button" onClick={() => void sendMessage("I would like a person to help")} className="shrink-0 rounded-full border border-[#d4c9b5] px-3 py-1.5 text-[11px] text-[#536257] hover:bg-[#eee8dc]">Ask for a person</button>
              </div>
              <form className="flex items-center gap-2" onSubmit={(event: FormEvent) => { event.preventDefault(); void sendMessage(draft); }}>
                <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Ask Vanessa…" maxLength={2000} className="min-w-0 flex-1 rounded-xl border border-[#d8cebc] bg-[#fffdf8] px-3 py-3 text-sm outline-none focus:border-[#789187]" aria-label="Message Vanessa" data-testid="input-vanessa-message" />
                <button type="button" onClick={togglePause} title={paused ? "Resume conversation" : "Pause conversation"} className="rounded-xl border border-[#d8cebc] p-3 text-[#526357] hover:bg-[#eee8dc]"><Pause className="h-4 w-4" /></button>
                <button type="submit" disabled={!draft.trim() || send.isPending} aria-label="Send message" className="rounded-xl bg-[#25483e] p-3 text-white disabled:opacity-40"><Send className="h-4 w-4" /></button>
              </form>
              <p className="mt-2 text-[10px] leading-4 text-[#888579]">Never share card numbers, passwords, or payment credentials here. Manage payment connections in Settings.</p>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

export const VANESSA_OPERATIONAL_LIFECYCLE = stageText;
export const VANESSA_FINANCIAL_RAILS = railsText;
