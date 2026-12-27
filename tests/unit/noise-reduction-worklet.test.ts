// @vitest-environment node
import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

// public/audio-processor.js is a static AudioWorklet file, so load it with stubbed globals.
function load(cutDb: number) {
  const registered: Record<string, any> = {};
  class Stub { port: { onmessage: ((e: { data: unknown }) => void) | null } = { onmessage: null }; }
  const src = readFileSync(path.resolve(process.cwd(), 'public/audio-processor.js'), 'utf8');
  new Function('AudioWorkletProcessor', 'registerProcessor', src)(Stub, (n: string, c: any) => { registered[n] = c; });
  return new registered['noise-reduction-processor']({ processorOptions: { cutDb } });
}

const RATE = 48000;
const DELAY = 2048;

/** Runs the signal through in 128-sample blocks and takes the delay off. */
function run(node: any, input: Float32Array): Float32Array {
  const out = new Float32Array(input.length);
  for (let i = 0; i + 128 <= input.length; i += 128) node.process([[input.subarray(i, i + 128)]], [[out.subarray(i, i + 128)]]);
  return out.subarray(DELAY);
}

/** Repeatable noise of about `level` rms. */
function noise(seconds: number, level: number): Float32Array {
  let seed = 12345;
  return Float32Array.from({ length: seconds * RATE }, () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return (seed / 1073741824 - 1) * level * Math.sqrt(3);
  });
}

const rms = (x: Float32Array, from = 0, to = x.length) =>
  Math.sqrt(x.subarray(from * RATE, to * RATE).reduce((s, v) => s + v * v, 0) / ((to - from) * RATE));
const db = (a: number, b: number) => 20 * Math.log10(a / b);

describe('NoiseReductionProcessor', () => {
  it('gives the input back, 2048 samples later, when nothing may be cut', () => {
    const input = noise(1, 0.1);
    const out = run(load(0), input);
    let worst = 0;
    for (let i = DELAY; i < out.length - DELAY; i++) worst = Math.max(worst, Math.abs(out[i] - input[i]));
    expect(worst).toBeLessThan(1e-5);
  });

  it('cuts steady noise by about the slider, and more when stronger', () => {
    const input = noise(4, 0.02);
    const cut = (setting: number) => db(rms(input, 2, 3), rms(run(load(setting), input), 2, 3));
    expect(cut(5)).toBeGreaterThan(4);
    expect(cut(5)).toBeLessThanOrEqual(5.1);
    expect(cut(10)).toBeGreaterThan(8);
    expect(cut(25)).toBeGreaterThan(cut(10) + 2);
  });

  it('keeps bursts of sound that stand above the noise', () => {
    const input = noise(5, 0.01);
    const burst = (i: number) => i > 2 * RATE && i % 24000 < 9600; // 200 ms, twice a second
    for (let i = 0; i < input.length; i++) if (burst(i)) input[i] += 0.1 * Math.sin((2 * Math.PI * 800 * i) / RATE);
    const out = run(load(25), input);
    let kept = 0, sent = 0;
    for (let i = 3 * RATE; i < 4.5 * RATE; i++) if (burst(i)) { kept += out[i] ** 2; sent += input[i] ** 2; }
    expect(10 * Math.log10(kept / sent)).toBeGreaterThan(-1);
  });

  it('follows the slider while running and stops when told to', () => {
    const node = load(25);
    node.port.onmessage({ data: { type: 'cut', cutDb: 0 } });
    const input = noise(1, 0.1);
    expect(db(rms(input, 0.2, 0.8), rms(run(node, input), 0.2, 0.8))).toBeCloseTo(0, 2);
    const block = [[new Float32Array(128)]];
    expect(node.process(block, block)).toBe(true);
    node.port.onmessage({ data: { type: 'stop' } });
    expect(node.process(block, block)).toBe(false);
  });

  it('remembers the noise through a silent gap, such as a transmission', () => {
    const input = noise(6, 0.02);
    input.fill(0, 2 * RATE, 4 * RATE);
    const out = run(load(15), input);
    expect(rms(out, 2.5, 3.5)).toBe(0);
    expect(db(rms(input, 4.2, 4.6), rms(out, 4.2, 4.6))).toBeGreaterThan(8);
  });

  it('copes with an input that is not connected', () => {
    const out = new Float32Array(128);
    const node = load(10);
    for (let i = 0; i < 40; i++) node.process([[]], [[out]]);
    expect(out.every((v) => v === 0)).toBe(true);
  });
});
