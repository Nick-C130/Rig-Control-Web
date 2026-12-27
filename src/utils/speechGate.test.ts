import { describe, expect, it, vi } from "vitest";
import { SpeechGate } from "./speechGate";

const RATE = 16000;
const frame = (level: number) => new Float32Array(960).fill(level); // 60 ms
const speech = frame(0.2);
const quiet = frame(0.001);

/** Feeds frames for the given time and returns the phrases that came out. */
function feed(gate: SpeechGate, f: Float32Array, seconds: number) {
  const out: Float32Array[] = [];
  for (let i = 0; i < Math.ceil(seconds / 0.06); i++) {
    const phrase = gate.push(f);
    if (phrase) out.push(phrase);
  }
  return out;
}

describe("SpeechGate", () => {
  it("gives a phrase once the talking pauses, with a little from just before it", () => {
    const onStart = vi.fn();
    const gate = new SpeechGate(RATE, onStart);
    expect(feed(gate, quiet, 2)).toEqual([]);
    expect(feed(gate, speech, 1.5)).toEqual([]);
    const [phrase, ...more] = feed(gate, quiet, 2);
    expect(more).toEqual([]);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(phrase.length / RATE).toBeGreaterThan(2.3);
    expect(phrase.length / RATE).toBeLessThan(2.8);
    expect(phrase[0]).toBeCloseTo(0.001);
  });

  it("ignores a click", () => {
    const gate = new SpeechGate(RATE);
    feed(gate, quiet, 1);
    feed(gate, speech, 0.1);
    expect(feed(gate, quiet, 2)).toEqual([]);
  });

  it("learns a steady noise instead of sending it for ever", () => {
    const gate = new SpeechGate(RATE);
    const phrases = feed(gate, frame(0.05), 60);
    expect(phrases).toHaveLength(1);
    expect(phrases[0].length).toBe(10 * RATE);
    feed(gate, frame(0.4), 1);
    expect(feed(gate, frame(0.05), 2)).toHaveLength(1);
  });
});
