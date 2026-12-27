// Times the noise reduction choices on this computer's processor, using the same files the app
// plays audio through. No radio, sound card or network is used.
//   node scripts/bench-noise-reduction.mjs [seconds of audio, default 20]
import { readFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const RATE = 48000;
const seconds = Number(process.argv[2]) || 20;
const pub = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const read = (name) => readFileSync(path.join(pub, name));

const processors = {};
class Processor { port = { postMessage() {}, onmessage: null }; }
for (const file of ['audio-processor.js', 'noise-models/processor.js']) {
  new Function('AudioWorkletProcessor', 'registerProcessor', read(file).toString())(Processor, (name, c) => { processors[name] = c; });
}
const wasm = (name) => new WebAssembly.Module(read(`noise-models/${name}`));
const choices = [
  ['Standard', 'noise-reduction-processor', () => ({})],
  ['RNNoise', 'noise-model-processor', () => ({ method: 'rnnoise', module: wasm('rnnoise.wasm') })],
  ['DeepFilterNet3', 'noise-model-processor', () => ({
    method: 'deepfilternet', module: wasm('deepfilternet3.wasm'), model: new Uint8Array(read('noise-models/deepfilternet3-model.tar.gz')),
  })],
];

// A made-up voice, clear enough that DeepFilterNet3 does its full work (it skips most of it while
// it hears only noise): a gliding 25-harmonic buzz with moving resonances, in syllables.
let phase = 0;
const input = Float32Array.from({ length: seconds * RATE }, (_, i) => {
  const t = i / RATE;
  const pitch = 130 + 25 * Math.sin(2 * Math.PI * 0.7 * t);
  phase += (2 * Math.PI * pitch) / RATE;
  const f1 = 500 + 200 * Math.sin(2 * Math.PI * 1.9 * t), f2 = 1500 + 500 * Math.sin(2 * Math.PI * 1.3 * t);
  let voice = 0;
  for (let h = 1; h <= 25; h++) {
    const f = h * pitch;
    voice += Math.sin(h * phase) * (1 / (1 + ((f - f1) / 120) ** 2) + 0.6 / (1 + ((f - f2) / 180) ** 2));
  }
  const syllable = Math.max(0, Math.sin(2 * Math.PI * 3.3 * t)) ** 0.5;
  return 0.08 * voice * syllable + 0.01 * (Math.random() - 0.5);
});

console.log(`${os.cpus()[0].model.trim()}, ${os.cpus().length} threads, ${os.platform()} ${os.arch()}, Node ${process.version}`);
console.log(`${seconds} s of audio. One audio block is 2.67 ms long.`);
for (const [name, processor, options] of choices) {
  const setup = performance.now();
  const node = new processors[processor]({ processorOptions: { cutDb: 10, ...options() } });
  const setupMs = performance.now() - setup;
  const out = [[new Float32Array(128)]];
  const run = () => {
    const slow = [];
    const started = performance.now();
    for (let i = 0; i + 128 <= input.length; i += 128) {
      const t = performance.now();
      node.process([[input.subarray(i, i + 128)]], out);
      slow.push(performance.now() - t);
    }
    return { ms: performance.now() - started, blocks: slow.sort((a, b) => b - a) };
  };
  run(); // warm up
  const { ms, blocks } = run();
  console.log(
    `${name.padEnd(15)} ${((100 * ms) / (seconds * 1000)).toFixed(1).padStart(5)}% of one core` +
    `   slowest block ${blocks[0].toFixed(2)} ms, 1 in 1000 above ${blocks[Math.floor(blocks.length / 1000)].toFixed(2)} ms   start-up ${setupMs.toFixed(0)} ms`,
  );
}
