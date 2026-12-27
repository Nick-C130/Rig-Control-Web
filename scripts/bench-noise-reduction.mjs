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

let Standard;
class Processor { port = {}; }
new Function('AudioWorkletProcessor', 'registerProcessor', read('audio-processor.js').toString())(Processor, (name, c) => {
  if (name === 'noise-reduction-processor') Standard = c;
});
const Runner = new Function('self', `${read('noise-models/worker.js')}; return NoiseModelRunner;`)({});
const wasm = (name) => new WebAssembly.Module(read(`noise-models/${name}`));
const cutDb = 10;
/** Each choice returns a function that processes 20 ms of audio. */
const standard = () => {
  const node = new Standard({ processorOptions: { cutDb } });
  const out = [[new Float32Array(128)]];
  let rest = 0;
  // The app feeds it 128 samples at a time, so keep that and carry over the odd half block.
  return (audio) => { for (rest += audio.length; rest >= 128; rest -= 128) node.process([[audio.subarray(0, 128)]], out); };
};
const model = (options) => {
  const runner = new Runner({ cutDb, ...options }, () => {});
  return (audio) => runner.process(audio);
};
const choices = [
  ['Standard', standard],
  ['RNNoise', () => model({ method: 'rnnoise', module: wasm('rnnoise.wasm') })],
  ['DeepFilterNet3', () => model({
    method: 'deepfilternet', module: wasm('deepfilternet3.wasm'), model: new Uint8Array(read('noise-models/deepfilternet3-model.bin')),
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
console.log(`${seconds} s of audio in 20 ms pieces.`);
for (const [name, create] of choices) {
  const setup = performance.now();
  const step = create();
  const setupMs = performance.now() - setup;
  const run = () => {
    const pieces = [];
    for (let i = 0; i + 960 <= input.length; i += 960) {
      const audio = input.slice(i, i + 960);
      const started = performance.now();
      step(audio);
      pieces.push(performance.now() - started);
    }
    return pieces.sort((a, b) => b - a);
  };
  run(); // warm up
  const pieces = run();
  const total = pieces.reduce((sum, ms) => sum + ms, 0);
  console.log(
    `${name.padEnd(15)} ${((100 * total) / (pieces.length * 20)).toFixed(1).padStart(5)}% of one core` +
    `   slowest piece ${pieces[0].toFixed(1)} ms, 1 in 100 above ${pieces[Math.floor(pieces.length / 100)].toFixed(1)} ms   start-up ${setupMs.toFixed(0)} ms`,
  );
}
