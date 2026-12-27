// Records the receive audio this browser is sent (before volume, mute and the notch filter) to a WAV file.
export const RX_SAMPLE_RATE = 48000;
/** 48 kHz 16-bit mono is about 5.8 MB a minute, so a forgotten recording saves itself. */
export const MAX_RX_SECONDS = 30 * 60;

/** Audio from before Rec is pressed, so the start of an over is not missed. */
export const PRE_ROLL_SECONDS = 2;
/** A longer silence than this between packets means the old audio no longer leads up to now. */
const GAP_MS = 500;

export interface RxRecording { recording: boolean; seconds: number }

const IDLE: RxRecording = { recording: false, seconds: 0 };
const listeners = new Set<() => void>();
let state = IDLE;
let chunks: Int16Array[] = [];
let samples = 0;
let recent: Int16Array[] = [];
let recentAt = 0;

function dropStale(): void {
  if (Date.now() - recentAt > GAP_MS) recent = [];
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
  dropStale();
  chunks = recent;
  recent = [];
  samples = chunks.reduce((n, p) => n + p.length, 0);
  startedAt = new Date(Date.now() - (samples / RX_SAMPLE_RATE) * 1000);
  publish({ recording: true, seconds: Math.floor(samples / RX_SAMPLE_RATE) });
}

/** Takes all decoded audio: it is saved while recording, otherwise only the last seconds are kept. */
export function pushRxAudio(pcm: Float32Array): void {
  const part = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) part[i] = Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767);
  if (!state.recording) {
    dropStale();
    recentAt = Date.now();
    recent.push(part);
    let extra = recent.reduce((n, p) => n + p.length, 0) - PRE_ROLL_SECONDS * RX_SAMPLE_RATE;
    while (recent.length && recent[0].length <= extra) extra -= recent.shift()!.length;
    return;
  }
  chunks.push(part);
  samples += part.length;
  const seconds = Math.floor(samples / RX_SAMPLE_RATE);
  if (seconds >= MAX_RX_SECONDS) stopRxRecording();
  else if (seconds !== state.seconds) publish({ recording: true, seconds });
}

/** Ends the recording and downloads it. Nothing is saved if no audio arrived. */
export function stopRxRecording(): void {
  if (!state.recording) return;
  const parts = chunks;
  chunks = [];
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
