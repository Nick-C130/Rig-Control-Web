// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, cleanup, fireEvent } from "@testing-library/react";
import { arrowDeltaHz, useArrowTune } from "./useArrowTune";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("arrow key tuning", () => {
  it("moves by the selected step sideways and the next one up vertically", () => {
    expect(arrowDeltaHz("ArrowRight", 0.001)).toBe(1000);
    expect(arrowDeltaHz("ArrowLeft", 0.001)).toBe(-1000);
    expect(arrowDeltaHz("ArrowUp", 0.001)).toBe(3000);
    expect(arrowDeltaHz("ArrowDown", 0.003)).toBe(-10000);
    expect(arrowDeltaHz("ArrowUp", 0.1)).toBe(1_000_000);
    expect(arrowDeltaHz("a", 0.001)).toBe(0);
  });

  it("adds up presses that arrive faster than the radio can follow", () => {
    const onMove = vi.fn();
    renderHook(() => useArrowTune(true, 0.001, onMove));
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(onMove.mock.calls).toEqual([[1000]]);
    vi.advanceTimersByTime(150);
    expect(onMove.mock.calls).toEqual([[1000], [2000]]);
  });

  it("leaves the arrows to text boxes, sliders and dialogs, and does nothing when off", () => {
    const onMove = vi.fn();
    const { rerender } = renderHook(({ on }) => useArrowTune(on, 0.001, onMove), { initialProps: { on: true } });
    document.body.innerHTML = '<input type="text"><input type="range"><textarea></textarea><select></select>';
    for (const el of Array.from(document.body.children)) fireEvent.keyDown(el, { key: "ArrowUp" });
    fireEvent.keyDown(document.body, { key: "ArrowUp", ctrlKey: true });
    document.body.innerHTML = '<div role="dialog"><button></button></div>';
    fireEvent.keyDown(document.querySelector("button")!, { key: "ArrowUp" });
    document.body.innerHTML = "";
    rerender({ on: false });
    fireEvent.keyDown(document.body, { key: "ArrowUp" });
    expect(onMove).not.toHaveBeenCalled();
  });
});
