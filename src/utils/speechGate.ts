// Finds the spoken phrases in a live microphone stream, so only those reach the speech model.

const PRE_ROLL_S = 0.25;
const END_SILENCE_S = 0.8;
const MIN_SPEECH_S = 0.3;
const MAX_PHRASE_S = 10;
/** Quietest level (RMS) ever taken for speech. */
const MIN_LEVEL = 0.012;
/** How far above the room noise speech has to be. */
const ABOVE_NOISE = 3;

function rms(frame: Float32Array): number {
  let sum = 0;
  for (const s of frame) sum += s * s;
  return Math.sqrt(sum / (frame.length || 1));
}

export class SpeechGate {
  private noise = 0;
  private before: Float32Array[] = [];
  private phrase: Float32Array[] | null = null;
  private length = 0;
  private voiced = 0;
  private quiet = 0;
  private quietest = Infinity;

  private readonly sampleRate: number;
  private readonly onStart: () => void;

  constructor(sampleRate: number, onStart: () => void = () => {}) {
    this.sampleRate = sampleRate;
    this.onStart = onStart;
  }

  /** Takes the next block of samples; returns a phrase when one has just ended. */
  push(frame: Float32Array): Float32Array | null {
    const level = rms(frame);
    const seconds = frame.length / this.sampleRate;
    const loud = level > Math.max(MIN_LEVEL, this.noise * ABOVE_NOISE);

    if (!this.phrase) {
      if (!loud) {
        this.noise = this.noise * 0.9 + level * 0.1;
        this.before.push(frame);
        while (this.before.length * seconds > PRE_ROLL_S) this.before.shift();
        return null;
      }
      this.phrase = this.before;
      this.before = [];
      this.length = this.phrase.reduce((n, f) => n + f.length, 0);
      this.voiced = this.quiet = 0;
      this.quietest = Infinity;
      this.onStart();
    }

    this.phrase.push(frame);
    this.length += frame.length;
    this.quietest = Math.min(this.quietest, level);
    if (loud) {
      this.voiced += seconds;
      this.quiet = 0;
    } else {
      this.quiet += seconds;
    }

    const full = this.length >= MAX_PHRASE_S * this.sampleRate;
    if (!full && this.quiet < END_SILENCE_S) return null;
    // Sound that never paused is steady noise (a fan, a signal left on): learn it as the floor.
    if (full) this.noise = Math.max(this.noise, this.quietest);
    const parts = this.phrase;
    this.phrase = null;
    if (this.voiced < MIN_SPEECH_S) return null;
    const out = new Float32Array(this.length);
    let at = 0;
    for (const part of parts) {
      out.set(part, at);
      at += part.length;
    }
    return out.subarray(0, MAX_PHRASE_S * this.sampleRate);
  }
}
