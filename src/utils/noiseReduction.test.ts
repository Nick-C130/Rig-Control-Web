// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  createNoiseReductionRoute, getNoiseReduction, getNoiseStatus, resetNoiseReductionForTests, setNoiseReduction, subscribeNoiseReduction,
} from "./noiseReduction";
import type { NoiseModel, NoiseModelReport, NoiseStage } from "./noiseModels";

beforeEach(() => {
  localStorage.clear();
  resetNoiseReductionForTests();
});
afterEach(() => vi.unstubAllGlobals());

describe("noise reduction settings", () => {
  it("starts off and survives a reload", () => {
    expect(getNoiseReduction()).toEqual({ enabled: false, method: "standard", cutDb: 10 });
    setNoiseReduction({ enabled: true, method: "rnnoise", cutDb: 18 });
    resetNoiseReductionForTests();
    expect(getNoiseReduction()).toEqual({ enabled: true, method: "rnnoise", cutDb: 18 });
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

  it("keeps settings saved before there was a choice of method", () => {
    localStorage.setItem("local-audio-noise-reduction", '{"enabled":true,"cutDb":14}');
    expect(getNoiseReduction()).toEqual({ enabled: true, method: "standard", cutDb: 14 });
  });

  it("ignores a damaged saved value", () => {
    localStorage.setItem("local-audio-noise-reduction", "not json");
    expect(getNoiseReduction()).toEqual({ enabled: false, method: "standard", cutDb: 10 });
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
    const loads: { method: string; stage: { node: FakeNode; setCut: Mock; stop: Mock }; report: (r: NoiseModelReport) => void; finish: (ok?: boolean) => Promise<void> }[] = [];
    const start = (_ctx: BaseAudioContext, method: NoiseModel, _cutDb: number, report: (r: NoiseModelReport) => void) =>
      new Promise<NoiseStage>((resolve, reject) => {
        const stage = { node: new FakeNode(), setCut: vi.fn(), stop: vi.fn() };
        loads.push({
          method, stage, report,
          finish: async (ok = true) => {
            if (ok) resolve(stage as unknown as NoiseStage);
            else reject(new Error("no file"));
            await new Promise(r => setTimeout(r));
          },
        });
      });
    const route = createNoiseReductionRoute(ctx as unknown as BaseAudioContext, from as unknown as AudioNode, to as unknown as AudioNode, start);
    return { ctx, from, to, route, loads };
  }

  it("connects straight through while off", () => {
    const { from, to, route } = setup();
    route.update({ enabled: false, method: "standard", cutDb: 10 });
    expect([...from.outputs]).toEqual([to]);
    expect(made).toHaveLength(0);
  });

  it("goes in while on, follows the slider, and stops when taken out", () => {
    const { from, to, route } = setup();
    route.update({ enabled: true, method: "standard", cutDb: 12 });
    const [node] = made;
    expect([node.name, node.options.processorOptions]).toEqual(["noise-reduction-processor", { cutDb: 12 }]);
    expect([...from.outputs]).toEqual([node]);
    expect([...node.outputs]).toEqual([to]);

    route.update({ enabled: true, method: "standard", cutDb: 20 });
    expect(made).toHaveLength(1);
    expect(node.port.postMessage).toHaveBeenLastCalledWith({ type: "cut", cutDb: 20 });

    route.update({ enabled: false, method: "standard", cutDb: 20 });
    expect([...from.outputs]).toEqual([to]);
    expect(node.outputs.size).toBe(0);
    expect(node.port.postMessage).toHaveBeenLastCalledWith({ type: "stop" });
  });

  it("does nothing once audio has stopped and its context is closed", () => {
    const { ctx, route } = setup();
    ctx.state = "closed";
    route.update({ enabled: true, method: "standard", cutDb: 10 });
    expect(made).toHaveLength(0);
  });

  it("keeps the old method playing until the AI model has loaded", async () => {
    const { from, to, route, loads } = setup();
    route.update({ enabled: true, method: "standard", cutDb: 10 });
    route.update({ enabled: true, method: "deepfilternet", cutDb: 12 });
    route.update({ enabled: true, method: "deepfilternet", cutDb: 13 });
    expect([...from.outputs]).toEqual([made[0]]);
    expect(getNoiseStatus()).toContain("Loading");
    expect(loads).toHaveLength(1);

    await loads[0].finish();
    const { stage, report } = loads[0];
    expect(stage.setCut).toHaveBeenLastCalledWith(13);
    expect([...from.outputs]).toEqual([stage.node]);
    expect([...stage.node.outputs]).toEqual([to]);
    expect(made[0].port.postMessage).toHaveBeenLastCalledWith({ type: "stop" });

    report({ load: 12.4 });
    report({ gaps: 1 });
    expect(getNoiseStatus()).toBe(
      "DeepFilterNet (AI) is on and using about 12% of one processor core. It has been too slow 1 time, leaving short gaps.");
    route.update({ enabled: false, method: "deepfilternet", cutDb: 12 });
    expect(stage.stop).toHaveBeenCalled();
    expect([...from.outputs]).toEqual([to]);
    expect(getNoiseStatus()).toBe("");
  });

  it("drops a model that finishes loading after the choice has changed", async () => {
    const { from, route, loads } = setup();
    route.update({ enabled: true, method: "deepfilternet", cutDb: 10 });
    route.update({ enabled: true, method: "rnnoise", cutDb: 10 });
    await loads[1].finish();
    await loads[0].finish();
    expect(loads[0].stage.stop).toHaveBeenCalled();
    expect([...from.outputs]).toEqual([loads[1].stage.node]);
  });

  it("plays the original audio if a model cannot load or stops working, and can try again", async () => {
    const { from, to, route, loads } = setup();
    const rnnoise = { enabled: true, method: "rnnoise" as const, cutDb: 10 };
    route.update(rnnoise);
    await loads[0].finish(false);
    expect([...from.outputs]).toEqual([to]);
    expect(getNoiseStatus()).toContain("no file");

    route.update(rnnoise);
    await loads[1].finish();
    expect([...from.outputs]).toEqual([loads[1].stage.node]);
    loads[1].report({ error: "broken" });
    expect(loads[1].stage.stop).toHaveBeenCalled();
    expect([...from.outputs]).toEqual([to]);
    expect(getNoiseStatus()).toContain("stopped working");
  });
});
