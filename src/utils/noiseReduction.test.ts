// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createNoiseReductionRoute, getNoiseReduction, resetNoiseReductionForTests, setNoiseReduction, subscribeNoiseReduction,
} from "./noiseReduction";

beforeEach(() => {
  localStorage.clear();
  resetNoiseReductionForTests();
});
afterEach(() => vi.unstubAllGlobals());

describe("noise reduction settings", () => {
  it("starts off and survives a reload", () => {
    expect(getNoiseReduction()).toEqual({ enabled: false, cutDb: 10 });
    setNoiseReduction({ enabled: true, cutDb: 18 });
    resetNoiseReductionForTests();
    expect(getNoiseReduction()).toEqual({ enabled: true, cutDb: 18 });
  });

  it("keeps the strength in range and tells subscribers", () => {
    const listener = vi.fn();
    subscribeNoiseReduction(listener)();
    subscribeNoiseReduction(listener);
    setNoiseReduction({ cutDb: 90 });
    expect(getNoiseReduction().cutDb).toBe(25);
    setNoiseReduction({ cutDb: 0 });
    expect(getNoiseReduction().cutDb).toBe(5);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("ignores a damaged saved value", () => {
    localStorage.setItem("local-audio-noise-reduction", "not json");
    expect(getNoiseReduction()).toEqual({ enabled: false, cutDb: 10 });
  });
});

describe("createNoiseReductionRoute", () => {
  class FakeNode {
    outputs = new Set<FakeNode>();
    connect(node: FakeNode) { this.outputs.add(node); }
    disconnect(node?: FakeNode) { if (node) this.outputs.delete(node); else this.outputs.clear(); }
  }
  class FakeWorklet extends FakeNode {
    port = { postMessage: vi.fn() };
    name: string;
    options: { processorOptions: unknown };
    constructor(_ctx: unknown, name: string, options: { processorOptions: unknown }) {
      super();
      this.name = name;
      this.options = options;
      made.push(this);
    }
  }
  let made: FakeWorklet[] = [];

  function setup() {
    made = [];
    vi.stubGlobal("AudioWorkletNode", FakeWorklet);
    const ctx = { state: "running" };
    const from = new FakeNode(), to = new FakeNode();
    const route = createNoiseReductionRoute(ctx as unknown as BaseAudioContext, from as unknown as AudioNode, to as unknown as AudioNode);
    return { ctx, from, to, route };
  }

  it("connects straight through while off", () => {
    const { from, to, route } = setup();
    route.update({ enabled: false, cutDb: 10 });
    expect([...from.outputs]).toEqual([to]);
    expect(made).toHaveLength(0);
  });

  it("goes in while on, follows the slider, and stops when taken out", () => {
    const { from, to, route } = setup();
    route.update({ enabled: true, cutDb: 12 });
    const [node] = made;
    expect([node.name, node.options.processorOptions]).toEqual(["noise-reduction-processor", { cutDb: 12 }]);
    expect([...from.outputs]).toEqual([node]);
    expect([...node.outputs]).toEqual([to]);

    route.update({ enabled: true, cutDb: 20 });
    expect(made).toHaveLength(1);
    expect(node.port.postMessage).toHaveBeenLastCalledWith({ type: "cut", cutDb: 20 });

    route.update({ enabled: false, cutDb: 20 });
    expect([...from.outputs]).toEqual([to]);
    expect(node.outputs.size).toBe(0);
    expect(node.port.postMessage).toHaveBeenLastCalledWith({ type: "stop" });
  });

  it("does nothing once audio has stopped and its context is closed", () => {
    const { ctx, route } = setup();
    ctx.state = "closed";
    route.update({ enabled: true, cutDb: 10 });
    expect(made).toHaveLength(0);
  });
});
