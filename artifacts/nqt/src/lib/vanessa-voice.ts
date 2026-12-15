export const VANESSA_VOICES = [
  {
    name: "Sarah",
    id: "EXAVITQu4vr4xnSDxMaL",
    previewUrl: "https://storage.googleapis.com/eleven-public-prod/premade/voices/EXAVITQu4vr4xnSDxMaL/01a3e33c-6e99-4ee7-8543-ff2216a32186.mp3",
  },
  {
    name: "Bella",
    id: "hpp4J3VqNfWAUOO0d1Us",
    previewUrl: "https://storage.googleapis.com/eleven-public-prod/premade/voices/hpp4J3VqNfWAUOO0d1Us/dab0f5ba-3aa4-48a8-9fad-f138fea1126d.mp3",
  },
  {
    name: "Matilda",
    id: "XrExE9yKIg1WjnnlVkGX",
    previewUrl: "https://storage.googleapis.com/eleven-public-prod/premade/voices/XrExE9yKIg1WjnnlVkGX/b930e18d-6b4d-466e-bab2-0ae97c6d8535.mp3",
  },
] as const;

export type VanessaVoiceId = (typeof VANESSA_VOICES)[number]["id"];
export const DEFAULT_VANESSA_VOICE: VanessaVoiceId = "hpp4J3VqNfWAUOO0d1Us";
export const VANESSA_SOUND_KEY = "etch-vanessa-sound-enabled";
export const VANESSA_VOICE_KEY = "etch-vanessa-voice-id";
export const VANESSA_PREFERENCE_EVENT = "etch:vanessa-preferences-changed";

function publishPreferenceChange() {
  window.dispatchEvent(new Event(VANESSA_PREFERENCE_EVENT));
}

export function savedVoiceId(): VanessaVoiceId {
  if (typeof window === "undefined") return DEFAULT_VANESSA_VOICE;
  const value = window.localStorage.getItem(VANESSA_VOICE_KEY);
  return VANESSA_VOICES.some((voice) => voice.id === value)
    ? (value as VanessaVoiceId)
    : DEFAULT_VANESSA_VOICE;
}

export function savedSoundEnabled(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(VANESSA_SOUND_KEY) === "true";
}

export function saveVoiceId(voiceId: VanessaVoiceId): void {
  window.localStorage.setItem(VANESSA_VOICE_KEY, voiceId);
  publishPreferenceChange();
}

export function saveSoundEnabled(enabled: boolean): void {
  window.localStorage.setItem(VANESSA_SOUND_KEY, String(enabled));
  publishPreferenceChange();
}

export function fixedVoiceAudioUrl(step: string, voiceId: VanessaVoiceId): string {
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  return `${base}/api/onboarding/assistant/voice/audio/${encodeURIComponent(step)}/${encodeURIComponent(voiceId)}`;
}

function appendAudioChunk(sourceBuffer: SourceBuffer, chunk: Uint8Array): Promise<void> {
  return new Promise((resolve, reject) => {
    const onUpdate = () => {
      sourceBuffer.removeEventListener("error", onError);
      resolve();
    };
    const onError = () => {
      sourceBuffer.removeEventListener("updateend", onUpdate);
      reject(new Error("The speech stream could not be decoded."));
    };
    sourceBuffer.addEventListener("updateend", onUpdate, { once: true });
    sourceBuffer.addEventListener("error", onError, { once: true });
    try {
      const safeChunk = new Uint8Array(chunk.byteLength);
      safeChunk.set(chunk);
      sourceBuffer.appendBuffer(safeChunk.buffer);
    } catch (error) {
      sourceBuffer.removeEventListener("updateend", onUpdate);
      sourceBuffer.removeEventListener("error", onError);
      reject(error instanceof Error ? error : new Error("The speech stream could not be decoded."));
    }
  });
}

async function appendAudioStreamChunks(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  sourceBuffer: SourceBuffer,
  firstChunkReady: () => void,
): Promise<boolean> {
  let hasAppendedChunk = false;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return hasAppendedChunk;
    await appendAudioChunk(sourceBuffer, value);
    if (!hasAppendedChunk) {
      hasAppendedChunk = true;
      firstChunkReady();
    }
  }
}

async function pumpAudioStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  sourceBuffer: SourceBuffer,
  mediaSource: MediaSource,
  firstChunkReady: () => void,
  firstChunkFailed: (error: Error) => void,
): Promise<void> {
  try {
    const hasAppendedChunk = await appendAudioStreamChunks(reader, sourceBuffer, firstChunkReady);
    if (mediaSource.readyState === "open") mediaSource.endOfStream();
    if (!hasAppendedChunk) firstChunkFailed(new Error("The speech stream was empty."));
  } catch (error) {
    firstChunkFailed(error instanceof Error ? error : new Error("The speech stream failed."));
    if (mediaSource.readyState === "open") mediaSource.endOfStream("decode");
  }
}

async function streamMediaSource(response: Response): Promise<string> {
  const mediaSource = new MediaSource();
  const audioUrl = URL.createObjectURL(mediaSource);
  const reader = response.body!.getReader();
  let firstChunkReady: () => void = () => {};
  let firstChunkFailed: (error: Error) => void = () => {};
  const firstChunk = new Promise<void>((resolve, reject) => {
    firstChunkReady = resolve;
    firstChunkFailed = reject;
  });
  try {
    await new Promise<void>((resolve) => {
      mediaSource.addEventListener("sourceopen", () => resolve(), { once: true });
    });
    const sourceBuffer = mediaSource.addSourceBuffer("audio/mpeg");
    void pumpAudioStream(reader, sourceBuffer, mediaSource, firstChunkReady, firstChunkFailed);
    await firstChunk;
    return audioUrl;
  } catch (error) {
    URL.revokeObjectURL(audioUrl);
    throw error;
  }
}

export async function fetchReplyVoiceAudio(text: string, voiceId: VanessaVoiceId): Promise<string> {
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  const response = await fetch(`${base}/api/onboarding/assistant/voice/speak`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, voiceId }),
  });
  if (!response.ok) throw new Error("Vanessa’s audio is unavailable right now.");
  const canStream = response.body && typeof MediaSource !== "undefined" && MediaSource.isTypeSupported("audio/mpeg");
  if (canStream) return streamMediaSource(response);
  return URL.createObjectURL(await response.blob());
}
