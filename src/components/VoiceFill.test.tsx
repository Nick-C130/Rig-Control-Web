// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import VoiceFill from "./VoiceFill";

vi.mock("../utils/voiceRecord", () => ({
  startRecording: vi.fn(async () => ({ stop: async () => new Int16Array(4) })),
}));
afterEach(cleanup);

function stub(replies: Record<string, unknown>) {
  const emit = vi.fn((event: string, _data: unknown, ack: (e: unknown, r: unknown) => void) => ack(null, replies[event] ?? { ok: true }));
  return { emit, socket: { timeout: () => ({ emit }) } as any };
}

const heard = { ok: true, heard: "victor kilo three alpha bravo charlie", call: "VK3ABC", rst: "59" };
const sayIt = async () => {
  fireEvent.click(screen.getByTestId("voice-fill-button"));
  await waitFor(() => expect(screen.getByTestId("voice-fill-button").textContent).toBe("Stop"));
  fireEvent.click(screen.getByTestId("voice-fill-button"));
  await screen.findByTestId("voice-fill-heard");
};

describe("VoiceFill", () => {
  it("fills an empty callsign box and shows what it heard", async () => {
    const { socket } = stub({ "voice-fill:status": { ready: true }, "voice-fill:transcribe": heard });
    const onSuggest = vi.fn();
    render(<VoiceFill socket={socket} call="" known={[]} entry={0} onSuggest={onSuggest} />);
    await sayIt();
    expect(onSuggest).toHaveBeenCalledWith({ call: "VK3ABC", rst: "59" });
    expect(screen.getByTestId("voice-fill-heard").textContent).toContain(heard.heard);
  });

  it("leaves a typed callsign alone and only offers its own", async () => {
    const { socket } = stub({ "voice-fill:status": { ready: true }, "voice-fill:transcribe": heard });
    const onSuggest = vi.fn();
    render(<VoiceFill socket={socket} call="vk2xyz" known={["VK2XYZ"]} entry={0} onSuggest={onSuggest} />);
    await sayIt();
    expect(onSuggest).toHaveBeenLastCalledWith({ call: "", rst: "59" });
    fireEvent.click(screen.getByText("Use VK3ABC"));
    expect(onSuggest).toHaveBeenLastCalledWith({ call: "VK3ABC", rst: "" });
  });

  it("asks before downloading the model and records nothing", async () => {
    const { socket, emit } = stub({ "voice-fill:status": { ready: false, canDownload: true, megabytes: 482 } });
    render(<VoiceFill socket={socket} call="" known={[]} entry={0} onSuggest={vi.fn()} />);
    fireEvent.click(screen.getByTestId("voice-fill-button"));
    await screen.findByTestId("voice-fill-setup");
    expect(emit).not.toHaveBeenCalledWith("voice-fill:download", undefined, expect.anything());
    fireEvent.click(screen.getByText("Download"));
    expect(emit).toHaveBeenCalledWith("voice-fill:download", undefined, expect.anything());
  });
});
