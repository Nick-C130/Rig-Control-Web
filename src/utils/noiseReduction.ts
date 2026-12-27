/**
 * Noise reduction on the received audio this browser plays. Like the notch it sits after the
 * analyser, so the waterfall, recordings, the WSJT-X feed and the CW/FT8 decoders are unaffected.
 * All of it runs on this computer: the standard method is `NoiseReductionProcessor` in
 * public/audio-processor.js, the AI ones are in public/noise-models.
 */
import { startNoiseModel, type NoiseModel, type NoiseStage } from "./noiseModels";

export type NoiseMethod = "standard" | NoiseModel;

export interface NoiseReductionSettings {
  enabled: boolean;
  method: NoiseMethod;
  /** The most any frequency is turned down, dB. This is the weak to strong slider. */
  cutDb: number;
}

export const NR_MIN_DB = 5;
export const NR_MAX_DB = 25;
export const NOISE_METHODS: { id: NoiseMethod; label: string }[] = [
  { id: "standard", label: "Standard" },
  { id: "rnnoise", label: "RNNoise (AI)" },
  { id: "deepfilternet", label: "DeepFilterNet (AI)" },
];

const KEY = "local-audio-noise-reduction";
const DEFAULTS: NoiseReductionSettings = { enabled: false, method: "standard", cutDb: 10 };

const clampCut = (db: number) => Math.round(Math.min(NR_MAX_DB, Math.max(NR_MIN_DB, db)));

function load(): NoiseReductionSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      enabled: saved.enabled === true,
      method: NOISE_METHODS.some(m => m.id === saved.method) ? saved.method : DEFAULTS.method,
      cutDb: Number.isFinite(saved.cutDb) ? clampCut(saved.cutDb) : DEFAULTS.cutDb,
    };
  } catch {
    return DEFAULTS;
  }
}

let current: NoiseReductionSettings | null = null;
const listeners = new Set<() => void>();

export function getNoiseReduction(): NoiseReductionSettings {
  return (current ??= load());
}

export function setNoiseReduction(change: Partial<NoiseReductionSettings>): void {
  const next = { ...getNoiseReduction(), ...change };
  next.cutDb = clampCut(next.cutDb);
  current = next;
  localStorage.setItem(KEY, JSON.stringify(next));
  listeners.forEach(l => l());
}

export function subscribeNoiseReduction(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Forgets the cached value, so tests start from localStorage again. */
export function resetNoiseReductionForTests(): void {
  current = null;
  status = "";
}

// One line on the chosen AI model: loading, failed, or how much of the processor it uses.
let status = "";
const statusListeners = new Set<() => void>();

export function getNoiseStatus(): string {
  return status;
}

export function subscribeNoiseStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => { statusListeners.delete(listener); };
}

function setStatus(next: string): void {
  if (next === status) return;
  status = next;
  statusListeners.forEach(l => l());
}

function startStandard(ctx: BaseAudioContext, cutDb: number): NoiseStage {
  const node = new AudioWorkletNode(ctx, "noise-reduction-processor", {
    channelCount: 1,
    channelCountMode: "explicit",
    processorOptions: { cutDb },
  });
  return {
    node,
    setCut: db => node.port.postMessage({ type: "cut", cutDb: db }),
    stop: () => node.port.postMessage({ type: "stop" }),
  };
}

/**
 * Connects `from` to `to`, through the chosen noise reduction while it is on and directly while it
 * is off (so nothing extra is processed). public/audio-processor.js must be loaded in `ctx`; an AI
 * model is loaded when first chosen, and what was playing carries on until it is ready.
 */
export function createNoiseReductionRoute(
  ctx: BaseAudioContext, from: AudioNode, to: AudioNode, startModel: typeof startNoiseModel = startNoiseModel,
) {
  let stage: NoiseStage | null = null;
  let playing: NoiseMethod | null = null;
  let wanted: NoiseReductionSettings | null = null;
  let loading: NoiseMethod | null = null;
  from.connect(to);

  /** Puts `next` in the path in place of what is there; null connects straight through. */
  const swap = (next: NoiseStage | null, method: NoiseMethod | null) => {
    next?.node.connect(to);
    from.connect(next?.node ?? to);
    from.disconnect(stage?.node ?? to);
    stage?.node.disconnect();
    stage?.stop();
    stage = next;
    playing = method;
  };

  const useModel = async (method: NoiseModel) => {
    if (loading === method) return;
    loading = method;
    const name = NOISE_METHODS.find(m => m.id === method)!.label;
    const stillWanted = () => ctx.state !== "closed" && wanted?.enabled && wanted.method === method;
    let next: NoiseStage | null = null;
    let load = "";
    let gaps = "";
    setStatus(`Loading ${name}…`);
    try {
      next = await startModel(ctx, method, wanted!.cutDb, report => {
        if (!stage || stage !== next) return;
        if (report.error !== undefined) {
          swap(null, null);
          setStatus(`${name} stopped working, so you are hearing the original audio. ${report.error}`);
          return;
        }
        if (report.load !== undefined) load = ` and using about ${Math.round(report.load)}% of one processor core`;
        if (report.gaps !== undefined) gaps = ` It has been too slow ${report.gaps} time${report.gaps === 1 ? "" : "s"}, leaving short gaps.`;
        setStatus(`${name} is on${load}.${gaps}`);
      });
      if (!stillWanted() || playing === method) {
        next.stop();
        return;
      }
      next.setCut(wanted!.cutDb);
      swap(next, method);
      setStatus(`${name} is on.`);
    } catch (e) {
      if (stillWanted()) setStatus(`${name} could not start: ${e instanceof Error ? e.message : e}`);
    } finally {
      if (loading === method) loading = null;
    }
  };

  return {
    update(settings: NoiseReductionSettings) {
      wanted = settings;
      // The app closes the context when audio stops, and no worklet can be made in it after that.
      if (ctx.state === "closed") return;
      const { enabled, method, cutDb } = settings;
      if (!enabled || method === "standard") setStatus("");
      // Also while a newly chosen model loads: the slider works on the old one until then.
      stage?.setCut(cutDb);
      if (!enabled) {
        if (stage) swap(null, null);
      } else if (method === "standard") {
        if (playing !== method) swap(startStandard(ctx, cutDb), method);
      } else if (method !== playing) {
        void useModel(method);
      }
    },
  };
}
