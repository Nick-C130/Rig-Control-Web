// processor.js
// AudioWorkletProcessor that sends audio to worker.js, where the AI noise reduction runs, and
// plays what comes back. Loaded only when an AI choice is made (src/utils/noiseModels.ts).

const CHUNK = 960; // 20 ms at 48 kHz
/** Audio held back so that a slow frame in the worker is not heard: 60 ms. */
const HOLD = 2880;

class NoiseModelProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.running = true;
    this.chunk = new Float32Array(CHUNK);
    this.filled = 0;
    this.out = new Float32Array(HOLD * 4);
    this.ready = HOLD;
    /** Samples already played as silence because the worker was late; skipped when they arrive. */
    this.owed = 0;
    this.gaps = 0;

    /** The worker's end of the audio, which arrives just after the processor starts. */
    this.audio = null;
    this.port.onmessage = ({ data }) => {
      if (data.type === 'audio') {
        this.audio = data.port;
        this.audio.onmessage = (e) => this.receive(e.data);
      }
      // Without this the processor would keep running after it is taken out of the path.
      if (data.type === 'stop') this.running = false;
    };
  }

  receive(audio) {
    const skip = Math.min(this.owed, audio.length);
    this.owed -= skip;
    this.out.set(audio.subarray(skip), this.ready);
    this.ready += audio.length - skip;
  }

  process(inputs, outputs) {
    if (!this.audio) return this.running;
    const out = outputs[0][0];
    const input = inputs[0][0];
    for (let at = 0; at < out.length;) {
      const n = Math.min(out.length - at, CHUNK - this.filled);
      // A new chunk starts out silent, which is what an unconnected input means.
      if (input) this.chunk.set(input.subarray(at, at + n), this.filled);
      this.filled += n;
      at += n;
      if (this.filled === CHUNK) {
        this.audio.postMessage(this.chunk, [this.chunk.buffer]);
        this.chunk = new Float32Array(CHUNK);
        this.filled = 0;
      }
    }
    const n = Math.min(out.length, this.ready);
    out.set(this.out.subarray(0, n));
    if (n < out.length) {
      if (!this.owed) this.port.postMessage({ type: 'gaps', count: ++this.gaps });
      this.owed += out.length - n;
    }
    this.out.copyWithin(0, n, this.ready);
    this.ready -= n;
    return this.running;
  }
}

registerProcessor('noise-model-processor', NoiseModelProcessor);
