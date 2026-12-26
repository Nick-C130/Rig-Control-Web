// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";
import InputLevelSlider from "./InputLevelSlider";

afterEach(cleanup);

function stub() {
  const handlers: Record<string, (d: any) => void> = {};
  return { handlers, socket: { on: (e: string, h: any) => { handlers[e] = h; }, off: () => {}, emit: vi.fn() } as any };
}

describe("InputLevelSlider", () => {
  it("stays hidden where the level cannot be set", () => {
    const { socket, handlers } = stub();
    render(<InputLevelSlider socket={socket} device="x" />);
    act(() => handlers["input-level"]({ level: null }));
    expect(screen.queryByTestId("input-level")).toBeNull();
  });

  it("shows the level and sends the new one on release", () => {
    const { socket, handlers } = stub();
    render(<InputLevelSlider socket={socket} device="x" />);
    act(() => handlers["input-level"]({ level: 5 }));
    const slider = screen.getByTestId("input-level");
    fireEvent.change(slider, { target: { value: "40" } });
    fireEvent.pointerUp(slider);
    expect(socket.emit).toHaveBeenLastCalledWith("set-input-level", 40);
  });
});
