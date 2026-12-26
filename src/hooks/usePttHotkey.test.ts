import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, cleanup } from "@testing-library/react";
import { usePttHotkey } from "./usePttHotkey";

function setup(over: Partial<Parameters<typeof usePttHotkey>[0]> = {}) {
  const handleSetPTT = vi.fn();
  const options = {
    connected: true,
    authenticated: true,
    capturingCwKey: false,
    rigctldSettings: { pttKey: "Backquote" } as any,
    setRigctldSettings: vi.fn(),
    handleSetPTT,
    cwSettingsRef: { current: {} as any },
    ...over,
  };
  const hook = renderHook(() => usePttHotkey(options));
  return { handleSetPTT, hook };
}

const press = (type: "keydown" | "keyup", target: EventTarget = window, repeat = false) => {
  const e = new KeyboardEvent(type, { code: "Backquote", repeat, bubbles: true, cancelable: true });
  target.dispatchEvent(e);
  return e;
};

describe("usePttHotkey", () => {
  afterEach(() => { cleanup(); document.body.innerHTML = ""; });

  it("keys from inside a text box and lets nothing else see the key", () => {
    const { handleSetPTT } = setup();
    const input = document.body.appendChild(document.createElement("input"));
    const onInput = vi.fn();
    input.addEventListener("keydown", onInput);
    input.focus();

    expect(press("keydown", input).defaultPrevented).toBe(true);
    press("keydown", input, true);
    expect(press("keyup", input).defaultPrevented).toBe(true);
    expect(handleSetPTT.mock.calls).toEqual([[true], [false]]);
    expect(onInput).not.toHaveBeenCalled();
  });

  it("unkeys when the window loses focus", () => {
    const { handleSetPTT } = setup();
    press("keydown");
    window.dispatchEvent(new Event("blur"));
    press("keyup");
    expect(handleSetPTT.mock.calls).toEqual([[true], [false]]);
  });

  it("unkeys on the next press if a release was lost", () => {
    const { handleSetPTT } = setup();
    press("keydown");
    press("keydown");
    expect(handleSetPTT.mock.calls).toEqual([[true], [false]]);
  });

  it("unkeys if the hook goes away while the key is held", () => {
    const { handleSetPTT, hook } = setup();
    press("keydown");
    hook.unmount();
    expect(handleSetPTT).toHaveBeenLastCalledWith(false);
  });

  it("swallows the key but never transmits without a radio", () => {
    const { handleSetPTT } = setup({ connected: false });
    expect(press("keydown").defaultPrevented).toBe(true);
    expect(handleSetPTT).not.toHaveBeenCalled();
  });

  it("leaves the key alone before sign-in", () => {
    const { handleSetPTT } = setup({ authenticated: false });
    expect(press("keydown").defaultPrevented).toBe(false);
    expect(handleSetPTT).not.toHaveBeenCalled();
  });
});
