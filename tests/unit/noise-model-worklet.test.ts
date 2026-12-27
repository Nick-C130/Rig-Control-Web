// @vitest-environment node
import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const DIR = path.resolve(process.cwd(), 'public/noise-models');
const RATE = 48000;

function load(method: 'rnnoise' | 'deepfilternet', cutDb: number) {
  const loads: number[] = [];
  const Runner = new Function('self', `${readFileSync(path.join(DIR, 'worker.js'), 'utf8')}; return NoiseModelRunner;`)({});
  const wasm = method === 'rnnoise' ? 'rnnoise.wasm' : 'deepfilternet3.wasm';
  const runner = new Runner({
    method, cutDb,
    module: new WebAssembly.Module(readFileSync(path.join(DIR, wasm))),
    model: new Uint8Array(readFileSync(path.join(DIR, 'deepfilternet3-model.bin'))),
  }, (percent: number) => loads.push(percent));
  return { runner, loads };
}

function run(runner: any, input: Float32Array): Float32Array {
  const out = input.slice();
  for (let i = 0; i + 960 <= out.length; i += 960) runner.process(out.subarray(i, i + 960));
  return out;
}

function noise(seconds: number, level: number): Float32Array {
  let seed = 12345;
  return Float32Array.from({ length: seconds * RATE }, () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return (seed / 1073741824 - 1) * level * Math.sqrt(3);
  });
}

const rms = (x: Float32Array, from: number, to: number) =>
  Math.sqrt(x.subarray(from * RATE, to * RATE).reduce((s, v) => s + v * v, 0) / ((to - from) * RATE));
const db = (a: number, b: number) => 20 * Math.log10(a / b);

describe.each([['rnnoise', 960], ['deepfilternet', 1440]] as const)('NoiseModelRunner with %s', (method, delay) => {
  it('gives the input back after its delay when nothing may be cut', () => {
    const input = noise(1, 0.1);
    const out = run(load(method, 0).runner, input);
    let worst = 0;
    for (let i = delay; i < out.length; i++) worst = Math.max(worst, Math.abs(out[i] - input[i - delay]));
    expect(worst).toBeLessThan(1e-6);
  });

  it('cuts steady noise by the slider, however loud the audio is', () => {
    for (const level of [0.001, 0.1]) {
      const input = noise(3, level);
      const cut = db(rms(input, 2, 2.9), rms(run(load(method, 10).runner, input), 2, 2.9));
      expect(cut).toBeGreaterThan(8);
      expect(cut).toBeLessThan(11);
    }
  });

  it('goes quiet with the radio and reports its load', () => {
    const { runner, loads } = load(method, 10);
    const input = noise(6, 0.05);
    input.fill(0, 1 * RATE, 1.5 * RATE);
    const out = run(runner, input);
    expect(rms(out, 1.2, 1.5)).toBe(0);
    expect(rms(out, 1.6, 2)).toBeGreaterThan(0);
    expect(loads).toEqual([expect.any(Number)]);
  });
});

describe('NoiseModelProcessor', () => {
  const HOLD = 2880;

  /** The processor with a stand-in worker that answers when told to. */
  function setup() {
    let Processor: any;
    const posted: unknown[] = [];
    class Stub { port = { postMessage: (m: unknown) => posted.push(m), onmessage: null as ((e: { data: unknown }) => void) | null }; }
    new Function('AudioWorkletProcessor', 'registerProcessor', readFileSync(path.join(DIR, 'processor.js'), 'utf8'))(
      Stub, (_: string, c: any) => { Processor = c; });
    const sent: Float32Array[] = [];
    const audio = { postMessage: (m: Float32Array) => sent.push(m), onmessage: null as ((e: { data: Float32Array }) => void) | null };
    const node = new Processor();
    node.port.onmessage({ data: { type: 'audio', port: audio } });
    let at = 1;
    const play = (blocks: number) => Float32Array.from(Array.from({ length: blocks }, () => {
      const out = new Float32Array(128);
      node.process([[Float32Array.from({ length: 128 }, () => at++)]], [[out]]);
      return [...out];
    }).flat());
    const answer = () => { for (const m of sent.splice(0)) audio.onmessage!({ data: m }); };
    return { node, posted, play, answer };
  }

  it('plays the audio in order, 60 ms later, while the worker keeps up', () => {
    const { play, answer, posted } = setup();
    const out: number[] = [];
    for (let i = 0; i < 60; i++) { out.push(...play(1)); answer(); }
    expect(out.slice(0, HOLD).every(v => v === 0)).toBe(true);
    expect(out.slice(HOLD)).toEqual(Array.from({ length: 60 * 128 - HOLD }, (_, i) => i + 1));
    expect(posted).toEqual([]);
  });

  it('leaves a gap when the worker is late, then carries on at the same delay', () => {
    const { play, answer, posted } = setup();
    const late = play(30); // 80 ms with no answer
    expect(late.every(v => v === 0)).toBe(true);
    expect(posted).toEqual([{ type: 'gaps', count: 1 }]);
    answer();
    expect(play(1)[0]).toBe(30 * 128 - HOLD + 1);
  });

  it('stops when told to', () => {
    const { node } = setup();
    const block = [[new Float32Array(128)]];
    expect(node.process(block, block)).toBe(true);
    node.port.onmessage({ data: { type: 'stop' } });
    expect(node.process(block, block)).toBe(false);
  });
});
