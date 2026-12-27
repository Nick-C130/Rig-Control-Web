/**
 * Loads the AI noise reduction choices (public/noise-models) when one is first chosen. The files
 * come with the app, so this works offline, and are kept in memory once loaded.
 */
export type NoiseModel = "rnnoise" | "deepfilternet";

/** Something that reduces noise in the audio path. */
export interface NoiseStage {
  node: AudioNode;
  setCut(cutDb: number): void;
  stop(): void;
}

export interface NoiseModelReport {
  /** Percent of one processor core, averaged over 5 s. */
  load?: number;
  /** How many times the model was too slow and the sound stopped for a moment. */
  gaps?: number;
  error?: string;
}

/** What public/noise-models/worker.js needs to start a model. */
interface NoiseModelOptions {
  method: NoiseModel;
  module: WebAssembly.Module;
  model?: Uint8Array;
}

async function fetchBytes(name: string): Promise<ArrayBuffer> {
  const response = await fetch(`/noise-models/${name}`);
  if (!response.ok) throw new Error(`${name} could not be loaded (HTTP ${response.status})`);
  return response.arrayBuffer();
}

const loaders: Record<NoiseModel, () => Promise<NoiseModelOptions>> = {
  rnnoise: async () => ({ method: "rnnoise", module: await WebAssembly.compile(await fetchBytes("rnnoise.wasm")) }),
  deepfilternet: async () => {
    // The model is a .tar.gz, named .bin because servers can mark .gz files as compressed pages,
    // and the browser then unpacks them.
    const [code, model] = await Promise.all([fetchBytes("deepfilternet3.wasm"), fetchBytes("deepfilternet3-model.bin")]);
    return { method: "deepfilternet", module: await WebAssembly.compile(code), model: new Uint8Array(model) };
  },
};

const loaded = new Map<NoiseModel, Promise<NoiseModelOptions>>();

function loadModel(method: NoiseModel): Promise<NoiseModelOptions> {
  let options = loaded.get(method);
  if (!options) {
    options = loaders[method]();
    loaded.set(method, options);
    // A failed load can be tried again.
    options.catch(() => loaded.delete(method));
  }
  return options;
}

/** Starts a model in its own worker, and returns once it is ready to be put in the audio path. */
export async function startNoiseModel(
  ctx: BaseAudioContext, method: NoiseModel, cutDb: number, report: (r: NoiseModelReport) => void,
): Promise<NoiseStage> {
  const [options] = await Promise.all([loadModel(method), ctx.audioWorklet.addModule("/noise-models/processor.js")]);
  const worker = new Worker("/noise-models/worker.js");
  // Audio stopping closes the context; the model holds about 200 MB, so don't leave it behind.
  ctx.addEventListener("statechange", () => { if (ctx.state === "closed") worker.terminate(); });
  const { port1, port2 } = new MessageChannel();
  try {
    await new Promise<void>((resolve, reject) => {
      worker.onmessage = ({ data }) => {
        if (data.type === "ready") resolve();
        if (data.type === "failed") {
          reject(new Error(data.message));
          report({ error: data.message });
        }
        if (data.type === "load") report({ load: data.percent });
      };
      worker.onerror = e => {
        reject(new Error(e.message));
        report({ error: e.message });
      };
      worker.postMessage({ type: "start", audio: port1, options: { ...options, cutDb } }, [port1]);
    });
    const node = new AudioWorkletNode(ctx, "noise-model-processor", {
      channelCount: 1,
      channelCountMode: "explicit",
    });
    node.port.postMessage({ type: "audio", port: port2 }, [port2]);
    node.port.onmessage = ({ data }) => { if (data.type === "gaps") report({ gaps: data.count }); };
    node.onprocessorerror = () => report({ error: "audio processor error" });
    return {
      node,
      setCut: db => worker.postMessage({ type: "cut", cutDb: db }),
      stop: () => {
        node.port.postMessage({ type: "stop" });
        worker.terminate();
      },
    };
  } catch (e) {
    worker.terminate();
    throw e;
  }
}
