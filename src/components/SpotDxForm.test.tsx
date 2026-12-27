// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import SpotDxForm from "./SpotDxForm";

afterEach(cleanup);

function stub(info: object) {
  const post = vi.fn((_e: string, _d: unknown, ack: (e: unknown, r: unknown) => void) => ack(null, { ok: true, sent: "DX 14250.0 VK3ABC USB" }));
  const socket = {
    on: vi.fn(), off: vi.fn(),
    emit: vi.fn((_e: string, _d: unknown, ack: (r: unknown) => void) => ack({ ok: true, connected: true, allowed: true, as: "VK2XYZ", ...info })),
    timeout: () => ({ emit: post }),
  } as any;
  render(<SpotDxForm socket={socket} call="VK3ABC" freqMhz="14.2500" comment="USB" inputClass="" buttonClass="" />);
  return post;
}
const button = () => screen.getByTestId("spot-dx-post") as HTMLButtonElement;

describe("SpotDxForm", () => {
  it("posts only when pressed, once", () => {
    const post = stub({});
    expect(post).not.toHaveBeenCalled();
    expect(button().textContent).toBe("Post publicly as VK2XYZ");
    fireEvent.click(button());
    expect(post).toHaveBeenCalledExactlyOnceWith("dx-cluster:spot", { call: "VK3ABC", freqHz: 14_250_000, comment: "USB" }, expect.anything());
    expect(screen.getByRole("status").textContent).toContain("Sent: DX 14250.0 VK3ABC USB");
    expect(button().disabled).toBe(true);
  });

  it("cannot post with the cluster disconnected", () => {
    stub({ connected: false });
    expect(button().disabled).toBe(true);
    expect(screen.getByTestId("spot-dx").textContent).toContain("isn't connected");
  });
});
