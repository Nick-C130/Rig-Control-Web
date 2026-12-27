// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { FakeSocket } from "../../tests/helpers/fakeSocket";
import { DEFAULT_PRESETS } from "../utils/bandPlan";
import { usePresets } from "./usePresets";

afterEach(() => { cleanup(); localStorage.clear(); });

const mine = { id: "9", label: "Net", freq: 7_100_000, mode: "LSB", note: "Sundays" };

function setup() {
  const socket = new FakeSocket();
  const s = socket.asSocket();
  return { socket, ...renderHook(() => usePresets(s, "VK3ABC")) };
}

describe("usePresets", () => {
  it("shows what the server has saved and sends changes back", () => {
    const { socket, result } = setup();
    act(() => socket.serverEmit("presets:state", { presets: [mine] }));
    expect(result.current[0]).toEqual([mine]);
    act(() => result.current[1]([]));
    expect(socket.emit).toHaveBeenLastCalledWith("presets:save", { presets: [] });
  });

  it("carries over presets saved in the browser, once the server has none", () => {
    localStorage.setItem("VK3ABC:freq-presets", JSON.stringify([mine]));
    const { socket, result } = setup();
    act(() => socket.serverEmit("presets:state", { presets: null }));
    expect(result.current[0]).toEqual([mine]);
    expect(socket.emit).toHaveBeenLastCalledWith("presets:save", { presets: [mine] });
  });

  it("starts with the defaults and saves nothing until something changes", () => {
    const { socket, result } = setup();
    act(() => socket.serverEmit("presets:state", { presets: null }));
    expect(result.current[0]).toEqual(DEFAULT_PRESETS);
    expect(socket.emit).not.toHaveBeenCalledWith("presets:save", expect.anything());
  });
});
