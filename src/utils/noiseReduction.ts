/**
 * Noise reduction on the received audio this browser plays. Like the notch it sits after the
 * analyser, so the waterfall, recordings, the WSJT-X feed and the CW/FT8 decoders are unaffected.
 * The processing is `NoiseReductionProcessor` in public/audio-processor.js, on this computer only.
 */
export interface NoiseReductionSettings {
  enabled: boolean;
  /** The most any frequency is turned down, dB. This is the weak to strong slider. */
  cutDb: number;
}

export const NR_MIN_DB = 5;
export const NR_MAX_DB = 25;

const KEY = "local-audio-noise-reduction";
const DEFAULTS: NoiseReductionSettings = { enabled: false, cutDb: 10 };

const clampCut = (db: number) => Math.round(Math.min(NR_MAX_DB, Math.max(NR_MIN_DB, db)));

function load(): NoiseReductionSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      enabled: saved.enabled === true,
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
}

/**
 * Connects `from` to `to`, through the noise reduction worklet while it is on and directly while
 * it is off (so nothing extra is processed). public/audio-processor.js must be loaded in `ctx`.
 */
export function createNoiseReductionRoute(ctx: BaseAudioContext, from: AudioNode, to: AudioNode) {
  let node: AudioWorkletNode | null = null;
  from.connect(to);

  return {
    update({ enabled, cutDb }: NoiseReductionSettings) {
      // The app closes the context when audio stops, and no worklet can be made in it after that.
      if (ctx.state === "closed") return;
      if (enabled && !node) {
        node = new AudioWorkletNode(ctx, "noise-reduction-processor", {
          channelCount: 1,
          channelCountMode: "explicit",
          processorOptions: { cutDb },
        });
        node.connect(to);
        from.connect(node);
        from.disconnect(to);
      } else if (!enabled && node) {
        from.connect(to);
        from.disconnect(node);
        node.disconnect();
        node.port.postMessage({ type: "stop" });
        node = null;
      } else {
        node?.port.postMessage({ type: "cut", cutDb });
      }
    },
  };
}
