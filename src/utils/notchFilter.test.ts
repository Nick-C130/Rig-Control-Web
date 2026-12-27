// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createNotchRoute, findTone, getNotch, resetNotchForTests, setNotch, subscribeNotch } from "./notchFilter";

beforeEach(() => {
  localStorage.clear();
  resetNotchForTests();
});

/** Enough of an AudioNode to record what is connected to what. */
class FakeNode {
  outputs = new Set<FakeNode>();
  type = "";
  frequency = { value: 0 };
  Q = { value: 0 };
  connect(node: FakeNode) { this.outputs.add(node); }
  disconnect(node?: FakeNode) { if (node) this.outputs.delete(node); else this.outputs.clear(); }
}

describe("notch settings", () => {
  it("starts off at 1500 Hz and survives a reload", () => {
    expect(getNotch()).toEqual({ enabled: false, freq: 1500, width: 80 });
    setNotch({ enabled: true, freq: 700, width: 30 });
    resetNotchForTests();
    expect(getNotch()).toEqual({ enabled: true, freq: 700, width: 30 });
  });

  it("keeps the frequency in range and tells subscribers", () => {
    const listener = vi.fn();
    subscribeNotch(listener)();
    subscribeNotch(listener);
    setNotch({ freq: 99999 });
    expect(getNotch().freq).toBe(4000);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("ignores a damaged saved value", () => {
    localStorage.setItem("local-audio-notch", "not json");
    expect(getNotch().freq).toBe(1500);
  });
});

describe("createNotchRoute", () => {
  function setup() {
    const made: FakeNode[] = [];
    const ctx = { createBiquadFilter: () => { const n = new FakeNode(); made.push(n); return n; } };
    const from = new FakeNode(), to = new FakeNode(), tap = new FakeNode();
    from.connect(tap);
    const route = createNotchRoute(ctx as unknown as BaseAudioContext, from as unknown as AudioNode, to as unknown as AudioNode);
    return { made, from, to, tap, route };
  }

  it("connects straight through while off", () => {
    const { made, from, to, route } = setup();
    route.update({ enabled: false, freq: 1500, width: 80 });
    expect(from.outputs.has(to)).toBe(true);
    expect(made).toHaveLength(0);
  });

  it("puts two notches in the path while on, and takes them out again", () => {
    const { made, from, to, tap, route } = setup();
    route.update({ enabled: true, freq: 1500, width: 30 });
    const [a, b] = made;
    expect(a.type).toBe("notch");
    expect([a.frequency.value, a.Q.value]).toEqual([1500, 50]);
    expect([...from.outputs]).toEqual([tap, a]);
    expect([...a.outputs]).toEqual([b]);
    expect([...b.outputs]).toEqual([to]);

    route.update({ enabled: true, freq: 800, width: 80 });
    expect(made).toHaveLength(2);
    expect(b.frequency.value).toBe(800);

    route.update({ enabled: false, freq: 800, width: 80 });
    expect([...from.outputs]).toEqual([tap, to]);
    expect(a.outputs.size + b.outputs.size).toBe(0);
  });
});

describe("findTone", () => {
  const sampleRate = 48000;
  const bins = 2048;
  const binHz = sampleRate / 2 / bins;

  function spectrum(toneHz?: number) {
    const db = new Float32Array(bins).map((_, i) => -90 + (i % 5));
    if (toneHz !== undefined) {
      // A tone spread over neighbouring bins, peaking between them.
      for (let i = 1; i < bins - 1; i++) {
        const d = i - toneHz / binHz;
        if (Math.abs(d) < 2) db[i] = -30 - 6 * d * d;
      }
    }
    return db;
  }

  it("finds a tone to within a few hertz", () => {
    expect(Math.abs(findTone(spectrum(1500), sampleRate)! - 1500)).toBeLessThanOrEqual(3);
  });

  it("returns null for plain noise and for silence", () => {
    expect(findTone(spectrum(), sampleRate)).toBeNull();
    expect(findTone(new Float32Array(bins).fill(-Infinity), sampleRate)).toBeNull();
  });
});
