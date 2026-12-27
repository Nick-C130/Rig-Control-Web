// Records the receive audio this browser is sent (before volume, mute and the notch filter) to a WAV file.
export const RX_SAMPLE_RATE = 48000;
/** 48 kHz 16-bit mono is about 5.8 MB a minute, so a forgotten recording saves itself. */
export const MAX_RX_SECONDS = 30 * 60;

/** Kept after Stop is pressed, so the end of an over is not clipped. */
export const POST_ROLL_SECONDS = 2;

/** `ending`: Stop was pressed and the last seconds are still being taken. */
export interface RxRecording { recording: boolean; seconds: number; ending?: boolean }

const IDLE: RxRecording = { recording: false, seconds: 0 };
const listeners = new Set<() => void>();
let state = IDLE;
let chunks: Int16Array[] = [];
let samples = 0;
let tailLeft = 0;
let tailTimer: ReturnType<typeof setTimeout> | undefined;

function clearTail(): void {
  tailLeft = 0;
  clearTimeout(tailTimer);
}

function publish(next: RxRecording): void {
  state = next;
  listeners.forEach(l => l());
}

export function getRxRecording(): RxRecording {
  return state;
}

export function subscribeRxRecording(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function encodeWav(parts: Int16Array[], sampleRate: number): ArrayBuffer {
  const count = parts.reduce((n, p) => n + p.length, 0);
  const buffer = new ArrayBuffer(44 + count * 2);
  const view = new DataView(buffer);
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
  text(0, "RIFF");
  view.setUint32(4, 36 + count * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, count * 2, true);
  let at = 44;
  for (const part of parts) {
    for (let i = 0; i < part.length; i++, at += 2) view.setInt16(at, part[i], true);
  }
  return buffer;
}

export function recordingFileName(when: Date): string {
  return `rx-${when.toISOString().slice(0, 19).replace("T", "_").replace(/:/g, "-")}Z.wav`;
}

let startedAt = new Date();

export function startRxRecording(): void {
  if (state.recording) return;
  chunks = [];
  samples = 0;
  clearTail();
  startedAt = new Date();
  publish({ recording: true, seconds: 0 });
}

export function pushRxAudio(pcm: Float32Array): void {
  if (!state.recording) return;
  const part = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) part[i] = Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767);
  chunks.push(part);
  samples += part.length;
  const seconds = Math.floor(samples / RX_SAMPLE_RATE);
  if (tailLeft > 0) tailLeft -= part.length;
  if (seconds >= MAX_RX_SECONDS || (state.ending && tailLeft <= 0)) stopRxRecording();
  else if (seconds !== state.seconds) publish({ ...state, seconds });
}

/** The Stop button: saves after POST_ROLL_SECONDS more audio. Pressed again, saves at once. */
export function finishRxRecording(): void {
  if (!state.recording) return;
  if (state.ending) return stopRxRecording();
  tailLeft = POST_ROLL_SECONDS * RX_SAMPLE_RATE;
  // In case the audio stops arriving.
  tailTimer = setTimeout(stopRxRecording, (POST_ROLL_SECONDS + 2) * 1000);
  publish({ ...state, ending: true });
}

/** Ends the recording now and downloads it. Nothing is saved if no audio arrived. */
export function stopRxRecording(): void {
  if (!state.recording) return;
  const parts = chunks;
  chunks = [];
  clearTail();
  publish(IDLE);
  if (parts.length === 0) return;
  const url = URL.createObjectURL(new Blob([encodeWav(parts, RX_SAMPLE_RATE)], { type: "audio/wav" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = recordingFileName(startedAt);
  a.click();
  // Revoking at once can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
