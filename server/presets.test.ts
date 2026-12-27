import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestContext, createServerSocket } from "../tests/helpers/serverContext.ts";
import { parsePresets, presetsFile, registerPresetHandlers } from "./presets.ts";

let dataDir = "";
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcw-presets-")); });
afterEach(() => fs.rmSync(dataDir, { recursive: true, force: true }));

const preset = { id: "1", label: "Net", freq: 7_100_000, mode: "LSB", note: "Sundays 8pm" };

function connect() {
  const { ctx } = createTestContext({ dataDir });
  const client = createServerSocket();
  ctx.authenticatedSockets.set(client.socket.id, { callsign: "vk3abc" } as never);
  registerPresetHandlers(client.socket, ctx);
  return client;
}

describe("saved frequencies", () => {
  it("keeps notes across a restart", () => {
    const first = connect();
    first.receive("presets:get");
    expect(first.sent.at(-1)!.args[0]).toEqual({ presets: null });
    first.receive("presets:save", { presets: [preset] });

    const second = connect();
    second.receive("presets:get");
    expect(second.sent.at(-1)!.args[0]).toEqual({ presets: [preset] });
    expect(fs.existsSync(presetsFile(dataDir, "VK3ABC"))).toBe(true);
  });

  it("keeps temporary ones until the server restarts, and never writes them down", () => {
    const { ctx } = createTestContext({ dataDir });
    const open = (id: string) => {
      const client = createServerSocket(id);
      ctx.authenticatedSockets.set(id, { callsign: "vk3abc" } as never);
      registerPresetHandlers(client.socket, ctx);
      return client;
    };
    const temp = { ...preset, id: "2", temp: true };
    open("a").receive("presets:save", { presets: [preset, temp] });

    const reloaded = open("b");
    reloaded.receive("presets:get");
    expect(reloaded.sent.at(-1)!.args[0]).toEqual({ presets: [preset, temp] });
    expect(JSON.parse(fs.readFileSync(presetsFile(dataDir, "VK3ABC"), "utf8"))).toEqual([preset]);

    const restarted = connect();
    restarted.receive("presets:get");
    expect(restarted.sent.at(-1)!.args[0]).toEqual({ presets: [preset] });
  });

  it("ignores anything that is not a list of presets", () => {
    const client = connect();
    client.receive("presets:save", { presets: "junk" });
    expect(fs.existsSync(presetsFile(dataDir, "VK3ABC"))).toBe(false);
    expect(parsePresets([null, { id: "2" }, preset])).toEqual([preset]);
    expect(presetsFile(dataDir, "../x")).toBe(path.join(dataDir, "freq-presets", "___X.json"));
  });
});
