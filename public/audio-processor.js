// audio-processor.js
// AudioWorkletProcessor for Opus PCM playback and capture

class PlaybackProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(0);
    this.isPlaying = false;
    
    // Jitter Buffer Settings (at 48kHz)
    // 1 frame = 20ms = 960 samples
    this.MIN_BUFFER_SAMPLES = 960 * 3; // 60ms (Start playing when we have 3 frames)
    this.MAX_BUFFER_SAMPLES = 960 * 12; // 240ms (Drop audio if we exceed 12 frames to prevent latency buildup)

    this.port.onmessage = (e) => {
      if (e.data.type === 'pcm') {
        const newData = e.data.pcm;
        const newBuffer = new Float32Array(this.buffer.length + newData.length);
        newBuffer.set(this.buffer, 0);
        newBuffer.set(newData, this.buffer.length);
        
        // Overflow protection: If the buffer gets too large (e.g. OS sent a huge burst),
        // drop the oldest data to catch up to real-time.
        if (newBuffer.length > this.MAX_BUFFER_SAMPLES) {
          this.buffer = newBuffer.subarray(newBuffer.length - this.MAX_BUFFER_SAMPLES);
        } else {
          this.buffer = newBuffer;
        }

        // Start playing once we have enough buffered
        if (!this.isPlaying && this.buffer.length >= this.MIN_BUFFER_SAMPLES) {
          this.isPlaying = true;
        }
      }
    };
  }

  process(inputs, outputs, parameters) {
    const output = outputs[0];
    const channel = output[0];

    if (this.isPlaying && this.buffer.length >= channel.length) {
      channel.set(this.buffer.subarray(0, channel.length));
      this.buffer = this.buffer.subarray(channel.length);
    } else {
      // Underflow: pause playback and wait for buffer to fill again
      this.isPlaying = false;
      channel.fill(0);
    }

    return true;
  }
}

class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    // One 20 ms Opus frame at 48 kHz. Posting each 128-sample render quantum instead would
    // wake the main thread 375 times a second rather than 50.
    this.frame = new Float32Array(960);
    this.filled = 0;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    if (input && input.length > 0) {
      const channel = input[0];
      let offset = 0;
      while (offset < channel.length) {
        const n = Math.min(channel.length - offset, this.frame.length - this.filled);
        this.frame.set(channel.subarray(offset, offset + n), this.filled);
        this.filled += n;
        offset += n;
        if (this.filled === this.frame.length) {
          // Send a copy: the frame buffer is reused.
          this.port.postMessage({ type: 'pcm', pcm: this.frame.slice() });
          this.filled = 0;
        }
      }
    }
    return true;
  }
}

/**
 * Noise reduction on what this browser plays (src/utils/noiseReduction.ts puts it in the path).
 * Log-MMSE spectral gain (Ephraim-Malah) with the noise level of every frequency tracked during
 * pauses (MCRA). No frequency is ever cut by more than `cutDb`, which is the slider: a small cut
 * leaves some hiss but keeps weak syllables. Adds NR_SIZE samples (43 ms) of delay.
 */
const NR_SIZE = 2048;
const NR_HOP = NR_SIZE / 4;
const NR_BINS = NR_SIZE / 2 + 1;
/** Hops between restarts of the noise floor search, about 0.8 s. */
const NR_FLOOR_HOPS = 75;
/** Below about -90 dBFS there is no radio audio (muted, stopped or transmitting). */
const NR_SILENCE = 1e-9;

/** exp(E1(v) / 2) for v = 2^((i - 224) / 16): the log-MMSE factor, too slow to work out per bin. */
const NR_LSA = Float32Array.from({ length: 304 }, (_, i) => {
  const v = 2 ** ((i - 224) / 16);
  let e1;
  if (v < 1) {
    e1 = -0.5772156649 - Math.log(v);
    for (let k = 1, term = -1; k < 20; k++) { term *= -v / k; e1 += term / k; }
  } else {
    let f = 0;
    for (let k = 40; k > 0; k--) f = k / (1 + k / (v + f));
    e1 = Math.exp(-v) / (v + f);
  }
  return Math.exp(e1 / 2);
});

class NoiseReductionProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.setCut(options.processorOptions.cutDb);
    this.running = true;
    this.port.onmessage = (e) => {
      if (e.data.type === 'cut') this.setCut(e.data.cutDb);
      // Without this the processor would keep running after it is taken out of the path.
      if (e.data.type === 'stop') this.running = false;
    };

    this.input = new Float32Array(NR_SIZE);
    this.output = new Float32Array(NR_SIZE);
    this.filled = 0;
    // Square-root Hann twice, four frames deep, adds up to 2.
    this.window = Float32Array.from({ length: NR_SIZE }, (_, i) => Math.sin((Math.PI * i) / NR_SIZE));
    this.cos = Float64Array.from({ length: NR_SIZE / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / NR_SIZE));
    this.sin = Float64Array.from({ length: NR_SIZE / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / NR_SIZE));
    this.re = new Float64Array(NR_SIZE);
    this.im = new Float64Array(NR_SIZE);

    this.hops = 0;
    this.power = new Float64Array(NR_BINS);
    this.noise = new Float64Array(NR_BINS);
    this.smooth = new Float64Array(NR_BINS);
    this.floor = new Float64Array(NR_BINS);
    this.nextFloor = new Float64Array(NR_BINS);
    this.speech = new Float64Array(NR_BINS);
    this.clean = new Float64Array(NR_BINS).fill(1);
  }

  setCut(cutDb) {
    this.minGain = 10 ** (-cutDb / 20);
  }

  /** In-place radix-2 FFT of this.re/this.im. Forward and inverse differ only by conjugation. */
  fft() {
    const { re, im, cos, sin } = this;
    for (let i = 1, j = 0; i < NR_SIZE; i++) {
      let bit = NR_SIZE >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        const r = re[i]; re[i] = re[j]; re[j] = r;
        const m = im[i]; im[i] = im[j]; im[j] = m;
      }
    }
    for (let size = 2; size <= NR_SIZE; size *= 2) {
      const half = size / 2;
      const step = NR_SIZE / size;
      for (let k = 0; k < half; k++) {
        const c = cos[k * step], s = sin[k * step];
        for (let a = k; a < NR_SIZE; a += size) {
          const b = a + half;
          const r = re[b] * c + im[b] * s;
          const m = im[b] * c - re[b] * s;
          re[b] = re[a] - r; im[b] = im[a] - m;
          re[a] += r; im[a] += m;
        }
      }
    }
  }

  /** The gain for bin k, after updating its noise estimate. */
  gain(k) {
    const { power, noise, smooth, floor, nextFloor, speech, clean, hops } = this;
    const p = power[k];
    const near = 0.5 * p + 0.25 * (power[k ? k - 1 : 0] + power[k < NR_BINS - 1 ? k + 1 : k]);
    if (hops === 0) {
      noise[k] = p;
      smooth[k] = floor[k] = nextFloor[k] = near;
    }
    smooth[k] = 0.74 * smooth[k] + 0.26 * near;
    if (hops % NR_FLOOR_HOPS === 0) {
      floor[k] = Math.min(nextFloor[k], smooth[k]);
      nextFloor[k] = smooth[k];
    } else {
      if (smooth[k] < floor[k]) floor[k] = smooth[k];
      if (smooth[k] < nextFloor[k]) nextFloor[k] = smooth[k];
    }
    // Well above the recent floor is a voice, so leave the noise estimate alone.
    speech[k] = 0.12 * speech[k] + (smooth[k] > 4 * floor[k] ? 0.88 : 0);
    const keep = hops > 9 ? 0.934 + 0.066 * speech[k] : 0.75;
    noise[k] = keep * noise[k] + (1 - keep) * p;

    const post = Math.min(p / (noise[k] + 1e-20), 1000);
    const prior = Math.max(0.973 * clean[k] + 0.027 * Math.max(post - 1, 0), 0.00316);
    const wiener = prior / (1 + prior);
    const v = wiener * post;
    const at = Math.max(0, Math.min(303, Math.round(16 * Math.log2(v + 1e-12)) + 224));
    const g = Math.min(1, wiener * NR_LSA[at]);
    clean[k] = g * g * post;
    return Math.max(g, this.minGain);
  }

  /** Processes the last NR_SIZE input samples and adds the result to the output. */
  frame() {
    const { re, im, input, window } = this;
    let energy = 0;
    for (let i = 0; i < NR_SIZE; i++) {
      energy += input[i] * input[i];
      re[i] = input[i] * window[i];
    }
    // Leave the noise estimate as it was, ready for when the audio comes back.
    if (energy < NR_SILENCE * NR_SIZE) return;
    im.fill(0);
    this.fft();
    for (let k = 0; k < NR_BINS; k++) this.power[k] = re[k] * re[k] + im[k] * im[k];
    for (let k = 0; k < NR_BINS; k++) {
      const g = this.gain(k);
      // Conjugated, so that the same forward FFT turns it back into sound.
      re[k] *= g; im[k] *= -g;
      if (k > 0 && k < NR_SIZE / 2) { re[NR_SIZE - k] = re[k]; im[NR_SIZE - k] = -im[k]; }
    }
    this.hops++;
    this.fft();
    for (let i = 0; i < NR_SIZE; i++) this.output[i] += (re[i] * window[i]) / (2 * NR_SIZE);
  }

  process(inputs, outputs) {
    const out = outputs[0][0];
    const inp = inputs[0][0];
    const at = NR_SIZE - NR_HOP + this.filled;
    if (inp) this.input.set(inp, at);
    else this.input.fill(0, at, at + out.length);
    out.set(this.output.subarray(this.filled, this.filled + out.length));
    this.filled += out.length;
    if (this.filled === NR_HOP) {
      this.filled = 0;
      this.output.copyWithin(0, NR_HOP);
      this.output.fill(0, NR_SIZE - NR_HOP);
      this.frame();
      this.input.copyWithin(0, NR_HOP);
    }
    return this.running;
  }
}

registerProcessor('playback-processor', PlaybackProcessor);
registerProcessor('noise-reduction-processor', NoiseReductionProcessor);
registerProcessor('capture-processor', CaptureProcessor);
