// Records receive audio by itself while the S meter is at or above a chosen level. Each clip starts
// with a few seconds from before the signal and ends a few seconds after it drops. Nothing is
// recorded while transmitting. Clips are streamed to the server (server/rxClips.ts) as they are
// made; a copy is kept here until the server confirms the file, so a failed save can be downloaded.

import { encodeWav, recordingFileName, RX_SAMPLE_RATE, MAX_RX_SECONDS } from "./rxRecorder";

export const PRE_ROLL_SECONDS = 2;
export const HANG_SECONDS = 5;
/**
 * Audio is held back this long before it is written, because keying from the radio's own mic is
 * only noticed at the next status poll (2 s by default); it is thrown away if that happens.
 */
export const HOLD_SECONDS = 3;
/** Dropped when this app does the keying, which it knows about at once. */
const LOCAL_TX_TRIM_SECONDS = 0.25;
/** Ignored after unkeying, while the meter still shows the transmission. */
const AFTER_TX_SECONDS = 1;

/** dB relative to S9, the app's S meter scale. */
export const AUTO_LEVELS = [
  ...Array.from({ length: 9 }, (_, i) => ({ label: `S${i + 1}`, db: (i + 1) * 6 - 54 })),
  ...[10, 20, 30, 40].map(db => ({ label: `S9+${db}`, db })),
];

export interface AutoRecordSettings { enabled: boolean; level: number }
export interface UnsavedClip { name: string; blob: Blob }
export interface AutoRecordState {
  settings: AutoRecordSettings;
  /** Seconds in the clip being recorded, or null between clips. */
  seconds: number | null;
  unsaved: UnsavedClip[];
  error: string | null;
}

/** Where a clip goes. `done` resolves with null once the file is confirmed, or with what went wrong. */
export interface ClipWriter {
  write(pcm: Int16Array): void;
  done(): Promise<string | null>;
}
export type ClipSink = () => ClipWriter;

const KEY = "rx-auto-record";
const DEFAULTS: AutoRecordSettings = { enabled: false, level: -24 }; // S5

function load(): AutoRecordSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      enabled: saved.enabled === true,
      level: AUTO_LEVELS.some(l => l.db === saved.level) ? saved.level : DEFAULTS.level,
    };
  } catch {
    return DEFAULTS;
  }
}

const samplesIn = (seconds: number) => Math.round(seconds * RX_SAMPLE_RATE);
const lengthOf = (parts: Int16Array[]) => parts.reduce((n, p) => n + p.length, 0);

const listeners = new Set<() => void>();
let state: AutoRecordState | null = null;
let sink: ClipSink | null = null;
let conditions = { smeter: -54, tx: false, connected: false };
let localKey = false;
/** Audio not yet written: the pre-roll between clips, the holdback during one. */
let held: Int16Array[] = [];
let clip: { writer: ClipWriter; parts: Int16Array[]; written: number; quiet: number; startedAt: Date } | null = null;
let ignore = 0;

export function getAutoRecord(): AutoRecordState {
  return (state ??= { settings: load(), seconds: null, unsaved: [], error: null });
}

export function subscribeAutoRecord(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish(change: Partial<AutoRecordState>): void {
  state = { ...getAutoRecord(), ...change };
  listeners.forEach(l => l());
}

export function setAutoRecord(change: Partial<AutoRecordSettings>): void {
  const settings = { ...getAutoRecord().settings, ...change };
  localStorage.setItem(KEY, JSON.stringify(settings));
  publish({ settings, error: null });
  if (!settings.enabled) finishAutoClip();
}

export function setClipSink(next: ClipSink | null): void {
  sink = next;
}

/** This app is keying the radio, so no held audio from before now can be its own transmission. */
export function noteLocalTx(): void {
  localKey = true;
}

export function setAutoRecordConditions(next: { smeter: number; tx: boolean; connected: boolean }): void {
  if (next.tx && !conditions.tx) {
    dropTail(localKey ? samplesIn(LOCAL_TX_TRIM_SECONDS) : Infinity);
  }
  if (next.tx) ignore = samplesIn(AFTER_TX_SECONDS);
  localKey = false;
  conditions = next;
}

function dropTail(count: number): void {
  while (count > 0 && held.length) {
    const last = held[held.length - 1];
    if (last.length <= count) { held.pop(); count -= last.length; }
    else { held[held.length - 1] = last.subarray(0, last.length - count); count = 0; }
  }
}

/** Writes held audio until no more than `keep` samples are left. */
function writeHeld(keep: number): void {
  if (!clip) return;
  let extra = lengthOf(held) - keep;
  while (held.length && held[0].length <= extra) {
    const part = held.shift()!;
    extra -= part.length;
    clip.parts.push(part);
    clip.written += part.length;
    clip.writer.write(part);
  }
}

export function pushAutoRxAudio(pcm: Float32Array): void {
  const { settings, seconds } = getAutoRecord();
  if (!settings.enabled) return;
  const { smeter, tx, connected } = conditions;
  if (tx) return;
  if (ignore > 0) { ignore -= pcm.length; return; }

  const part = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) part[i] = Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767);
  held.push(part);
  const above = connected && smeter >= settings.level;

  if (!clip) {
    if (above && sink) {
      clip = { writer: sink(), parts: [], written: 0, quiet: 0, startedAt: new Date() };
      publish({ seconds: 0 });
    } else {
      let extra = lengthOf(held) - samplesIn(PRE_ROLL_SECONDS);
      while (held.length && held[0].length <= extra) extra -= held.shift()!.length;
      return;
    }
  }
  clip.quiet = above ? 0 : clip.quiet + part.length;
  writeHeld(samplesIn(HOLD_SECONDS));
  const total = clip.written + lengthOf(held);
  if (clip.quiet >= samplesIn(HANG_SECONDS) || total >= samplesIn(MAX_RX_SECONDS)) finishAutoClip();
  else if (Math.floor(total / RX_SAMPLE_RATE) !== seconds) publish({ seconds: Math.floor(total / RX_SAMPLE_RATE) });
}

/** Ends the current clip, if any, and forgets the pre-roll. */
export function finishAutoClip(): void {
  const done = clip;
  if (done) writeHeld(0);
  held = [];
  clip = null;
  if (!done) return;
  publish({ seconds: null });
  const lost = (why: string) => {
    if (!done.parts.length) return;
    const blob = new Blob([encodeWav(done.parts, RX_SAMPLE_RATE)], { type: "audio/wav" });
    publish({ error: why, unsaved: [...getAutoRecord().unsaved, { name: recordingFileName(done.startedAt), blob }] });
  };
  done.writer.done().then(
    error => { if (error) lost(error); },
    e => lost(String((e as Error)?.message ?? e)),
  );
}

export function downloadClip(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function downloadUnsaved(): void {
  const { unsaved } = getAutoRecord();
  unsaved.forEach(c => downloadClip(c.name, c.blob));
  publish({ unsaved: [], error: null });
}

export function resetAutoRecordForTests(): void {
  state = null;
  sink = null;
  held = [];
  clip = null;
  ignore = 0;
  localKey = false;
  conditions = { smeter: -54, tx: false, connected: false };
  listeners.clear();
}
