// processor.js
// AudioWorkletProcessor for the AI noise reduction choices, RNNoise and DeepFilterNet3.
// Loaded only when one of them is chosen (src/utils/noiseModels.ts). Everything runs on this
// computer: the models are the files beside this one, and the glue below gives them no access to
// the network, the page or anything else.

const FRAME = 480; // both models work on 10 ms at 48 kHz
const REPORT_FRAMES = 500; // 5 s

/** RNNoise expects 16-bit sample values. */
function createRnnoise({ module }) {
  let memory;
  const { exports } = new WebAssembly.Instance(module, {
    wasi_snapshot_preview1: { fd_write: () => 0 },
    env: {
      __assert_fail: () => { throw new Error('RNNoise failed'); },
      emscripten_resize_heap: (size) => {
        memory.grow(Math.ceil((size - memory.buffer.byteLength) / 65536));
        return 1;
      },
    },
  });
  memory = exports.memory;
  exports.__wasm_call_ctors();
  const state = exports.rnnoise_create(0);
  const input = exports.malloc(FRAME * 4);
  const output = exports.malloc(FRAME * 4);
  const result = new Float32Array(FRAME);
  return {
    // Measured from input to output.
    delay: 960,
    // It cuts less of the voice when fed quietly.
    level: 0.01,
    run(frame) {
      const into = new Float32Array(memory.buffer, input, FRAME);
      for (let i = 0; i < FRAME; i++) into[i] = frame[i] * 32768;
      exports.rnnoise_process_frame(state, output, input);
      const from = new Float32Array(memory.buffer, output, FRAME);
      for (let i = 0; i < FRAME; i++) result[i] = from[i] / 32768;
      return result;
    },
  };
}

/** The wasm-bindgen imports that DeepFilterNet3's build asks for, by name without the hash. */
function createDeepFilterNet({ module, model }) {
  // JavaScript values the wasm refers to by number. The first four are fixed by wasm-bindgen.
  const values = [undefined, null, true, false];
  const free = [];
  const FIRST = 128;
  const keep = (value) => {
    const id = free.length ? free.pop() : values.length;
    values[id] = value;
    return id + FIRST;
  };
  const get = (id) => values[id - FIRST];
  const drop = (id) => {
    if (id < FIRST + 4) return;
    values[id - FIRST] = undefined;
    free.push(id - FIRST);
  };
  const take = (id) => { const value = get(id); drop(id); return value; };

  let exports;
  const text = (at, length) => String.fromCharCode(...new Uint8Array(exports.memory.buffer, at, length));
  // Stands in for the global object: random numbers are all it may ask for.
  const world = {
    crypto: { getRandomValues: (bytes) => { for (let i = 0; i < bytes.length; i++) bytes[i] = Math.random() * 256; return bytes; } },
  };
  const byName = {
    __wbindgen_object_drop_ref: drop,
    __wbindgen_object_clone_ref: (id) => keep(get(id)),
    __wbindgen_is_object: (id) => typeof get(id) === 'object' && get(id) !== null,
    __wbindgen_is_string: (id) => typeof get(id) === 'string',
    __wbindgen_is_function: (id) => typeof get(id) === 'function',
    __wbindgen_is_undefined: (id) => get(id) === undefined,
    __wbindgen_string_new: (at, length) => keep(text(at, length)),
    __wbindgen_throw: (at, length) => { throw new Error(text(at, length)); },
    __wbindgen_memory: () => keep(exports.memory),
    __wbg_self: () => keep(world),
    __wbg_window: () => keep(world),
    __wbg_globalThis: () => keep(world),
    __wbg_global: () => keep(world),
    __wbg_crypto: (id) => keep(get(id).crypto),
    __wbg_msCrypto: (id) => keep(get(id).msCrypto),
    __wbg_process: (id) => keep(get(id).process),
    __wbg_versions: (id) => keep(get(id).versions),
    __wbg_node: (id) => keep(get(id).node),
    __wbg_getRandomValues: (id, bytes) => { get(id).getRandomValues(get(bytes)); },
    __wbg_buffer: (id) => keep(get(id).buffer),
    __wbg_set: (id, from, at) => { get(id).set(get(from), at >>> 0); },
    __wbg_subarray: (id, start, end) => keep(get(id).subarray(start >>> 0, end >>> 0)),
    __wbg_newwithlength: (length) => keep(new Uint8Array(length >>> 0)),
    // These names are shared by the byte and the float versions, so they need the hash too.
    __wbg_new_63b92bc8671ed464: (id) => keep(new Uint8Array(get(id))),
    __wbg_new_9efabd6b6d2ce46d: (id) => keep(new Float32Array(get(id))),
    __wbg_newwithbyteoffsetandlength_aa4a17c33a06e5cb: (id, at, length) => keep(new Uint8Array(get(id), at >>> 0, length >>> 0)),
    __wbg_newwithbyteoffsetandlength_4a659d079a1650e0: (id, at, length) => keep(new Float32Array(get(id), at >>> 0, length >>> 0)),
  };
  const wbg = {};
  for (const { name } of WebAssembly.Module.imports(module)) {
    wbg[name] = byName[name] ?? byName[name.replace(/_[0-9a-f]{16}$/, '')]
      ?? (() => { throw new Error(`DeepFilterNet3 asked for ${name}`); });
  }
  exports = new WebAssembly.Instance(module, { wbg }).exports;

  const modelAt = exports.__wbindgen_malloc(model.length, 1) >>> 0;
  new Uint8Array(exports.memory.buffer).set(model, modelAt);
  // 100 dB is no limit; the slider is applied outside, the same way for both models.
  const state = exports.df_create(modelAt, model.length, 100) >>> 0;
  if (exports.df_get_frame_length(state) !== FRAME) throw new Error('Unexpected DeepFilterNet3 frame size');
  return {
    delay: 1440,
    // It mutes everything when fed very quietly.
    level: 0.07,
    run(frame) {
      const at = exports.__wbindgen_malloc(FRAME * 4, 4) >>> 0;
      new Float32Array(exports.memory.buffer, at, FRAME).set(frame);
      return take(exports.df_process_frame(state, at, FRAME));
    },
  };
}

const NOISE_MODELS = { rnnoise: createRnnoise, deepfilternet: createDeepFilterNet };

class NoiseModelProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.model = NOISE_MODELS[processorOptions.method](processorOptions);
    this.setCut(processorOptions.cutDb);
    this.running = true;
    this.port.onmessage = (e) => {
      if (e.data.type === 'cut') this.setCut(e.data.cutDb);
      // Without this the processor would keep running after it is taken out of the path.
      if (e.data.type === 'stop') this.running = false;
    };

    this.frame = new Float32Array(FRAME);
    this.filled = 0;
    this.fed = new Float32Array(FRAME);
    // The original audio, held back to line up with the model's output.
    this.dry = new Float32Array(this.model.delay + FRAME);
    // One frame ahead, so a 128-sample block never has to wait for a 480-sample one.
    this.out = new Float32Array(FRAME * 2);
    this.ready = FRAME;

    this.power = 0;
    this.quiet = 0;
    this.busyMs = 0;
    this.frames = 0;
  }

  /** The slider: this much of the original stays in, so nothing is cut by more than cutDb. */
  setCut(cutDb) {
    this.keep = 10 ** (-cutDb / 20);
  }

  /** Runs one frame and adds it to the end of the output. */
  runFrame() {
    const { frame, dry, out, model, keep } = this;
    dry.copyWithin(0, FRAME);
    dry.set(frame, model.delay);

    let power = 0;
    for (let i = 0; i < FRAME; i++) power += frame[i] * frame[i];
    power /= FRAME;
    // Below about -90 dBFS there is no radio audio (muted, stopped or transmitting).
    this.quiet = power < 1e-9 ? this.quiet + 1 : 0;
    if (this.quiet > model.delay / FRAME) {
      out.fill(0, this.ready, this.ready + FRAME);
      this.ready += FRAME;
      return;
    }
    // Both models depend on how loud they are fed, so bring the audio to a steady level first
    // (following it over about 3 s) and undo that afterwards.
    if (!this.quiet) this.power = this.power ? this.power + (power - this.power) / 300 : power;
    const gain = Math.min(1000, model.level / Math.sqrt(this.power + 1e-12));
    for (let i = 0; i < FRAME; i++) this.fed[i] = frame[i] * gain;

    const started = Date.now();
    const cleaned = model.run(this.fed);
    this.busyMs += Date.now() - started;
    if (++this.frames === REPORT_FRAMES) {
      this.port.postMessage({ type: 'load', percent: (100 * this.busyMs) / (REPORT_FRAMES * 10) });
      this.frames = this.busyMs = 0;
    }

    for (let i = 0; i < FRAME; i++) out[this.ready + i] = keep * dry[i] + ((1 - keep) * cleaned[i]) / gain;
    this.ready += FRAME;
  }

  process(inputs, outputs) {
    const out = outputs[0][0];
    const input = inputs[0][0];
    for (let at = 0; at < out.length;) {
      const n = Math.min(out.length - at, FRAME - this.filled);
      if (input) this.frame.set(input.subarray(at, at + n), this.filled);
      else this.frame.fill(0, this.filled, this.filled + n);
      this.filled += n;
      at += n;
      if (this.filled === FRAME) {
        this.filled = 0;
        this.runFrame();
      }
    }
    out.set(this.out.subarray(0, out.length));
    this.out.copyWithin(0, out.length, this.ready);
    this.ready -= out.length;
    return this.running;
  }
}

registerProcessor('noise-model-processor', NoiseModelProcessor);
