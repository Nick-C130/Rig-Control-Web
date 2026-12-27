/**
 * Software notch on the received audio this browser plays. It sits after the analyser, so the
 * audio waterfall, the WSJT-X feed and the CW/FT8 decoders still get the unfiltered signal.
 */
export interface NotchSettings {
  enabled: boolean;
  /** Centre frequency of the audio tone, Hz. */
  freq: number;
  /** Width of the cut, Hz. */
  width: number;
}

export const NOTCH_MIN_HZ = 100;
export const NOTCH_MAX_HZ = 4000;
export const NOTCH_WIDTHS = [
  { label: "Narrow", hz: 30 },
  { label: "Medium", hz: 80 },
  { label: "Wide", hz: 200 },
];

const KEY = "local-audio-notch";
const DEFAULTS: NotchSettings = { enabled: false, freq: 1500, width: 80 };

export const clampNotchHz = (hz: number) => Math.round(Math.min(NOTCH_MAX_HZ, Math.max(NOTCH_MIN_HZ, hz)));

function load(): NotchSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      enabled: saved.enabled === true,
      freq: Number.isFinite(saved.freq) ? clampNotchHz(saved.freq) : DEFAULTS.freq,
      width: NOTCH_WIDTHS.some(w => w.hz === saved.width) ? saved.width : DEFAULTS.width,
    };
  } catch {
    return DEFAULTS;
  }
}

// A tiny store, so the header button, the settings and the audio pipeline share one value.
let current: NotchSettings | null = null;
const listeners = new Set<() => void>();

export function getNotch(): NotchSettings {
  return (current ??= load());
}

export function setNotch(change: Partial<NotchSettings>): void {
  const next = { ...getNotch(), ...change };
  next.freq = clampNotchHz(next.freq);
  current = next;
  localStorage.setItem(KEY, JSON.stringify(next));
  listeners.forEach(l => l());
}

export function subscribeNotch(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Forgets the cached value, so tests start from localStorage again. */
export function resetNotchForTests(): void {
  current = null;
}

/**
 * Connects `from` to `to`, through two cascaded notch biquads while the notch is on and
 * directly while it is off (so nothing extra is processed). `from`'s other outputs are left alone.
 */
export function createNotchRoute(ctx: BaseAudioContext, from: AudioNode, to: AudioNode) {
  let stages: BiquadFilterNode[] | null = null;
  from.connect(to);

  return {
    update({ enabled, freq, width }: NotchSettings) {
      if (enabled && !stages) {
        const a = ctx.createBiquadFilter();
        const b = ctx.createBiquadFilter();
        a.type = b.type = "notch";
        a.connect(b);
        b.connect(to);
        from.connect(a);
        from.disconnect(to);
        stages = [a, b];
      } else if (!enabled && stages) {
        from.connect(to);
        from.disconnect(stages[0]);
        stages.forEach(s => s.disconnect());
        stages = null;
      }
      stages?.forEach(s => {
        s.frequency.value = freq;
        s.Q.value = freq / width;
      });
    },
  };
}

/**
 * The strongest steady tone in an averaged spectrum (dB per bin, as AnalyserNode gives it),
 * or null if nothing stands clearly above the noise.
 */
export function findTone(db: ArrayLike<number>, sampleRate: number): number | null {
  const binHz = sampleRate / 2 / db.length;
  const first = Math.max(1, Math.ceil(NOTCH_MIN_HZ / binHz));
  const last = Math.min(db.length - 2, Math.floor(NOTCH_MAX_HZ / binHz));
  let peak = -1;
  const levels: number[] = [];
  for (let i = first; i <= last; i++) {
    if (!Number.isFinite(db[i])) continue;
    levels.push(db[i]);
    if (peak < 0 || db[i] > db[peak]) peak = i;
  }
  if (peak < 0) return null;
  levels.sort((a, b) => a - b);
  if (db[peak] - levels[Math.floor(levels.length / 2)] < 15) return null;

  // Parabola through the peak and its neighbours, for better than one-bin accuracy.
  const l = db[peak - 1], c = db[peak], r = db[peak + 1];
  const curve = l - 2 * c + r;
  const offset = Number.isFinite(curve) && curve < 0 ? (0.5 * (l - r)) / curve : 0;
  return clampNotchHz((peak + offset) * binHz);
}

/** Averages about a second of the analyser's spectrum and returns the steady tone in it. */
export async function listenForTone(analyser: AnalyserNode, frames = 12, gapMs = 100): Promise<number | null> {
  const bins = analyser.frequencyBinCount;
  const frame = new Float32Array(bins);
  const power = new Float64Array(bins);
  for (let n = 0; n < frames; n++) {
    await new Promise(resolve => setTimeout(resolve, gapMs));
    // The waterfall may have changed the FFT size under us.
    if (analyser.frequencyBinCount !== bins) return null;
    analyser.getFloatFrequencyData(frame);
    for (let i = 0; i < bins; i++) power[i] += 10 ** (frame[i] / 10);
  }
  const db = Float64Array.from(power, p => 10 * Math.log10(p / frames));
  return findTone(db, analyser.context.sampleRate);
}
