// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, act } from "@testing-library/react";
import VoiceFill from "./VoiceFill";

vi.mock("../utils/voiceRecord", () => ({
  startRecording: vi.fn(async () => ({ stop: async () => new Int16Array(4) })),
}));
const mic = vi.hoisted(() => ({ close: vi.fn(), phrase: (_pcm: Int16Array) => {}, open: vi.fn() }));
vi.mock("../utils/listenForSpeech", () => ({
  listenForSpeech: vi.fn(async (_id: unknown, { onPhrase }: { onPhrase: (pcm: Int16Array) => void }) => {
    mic.open();
    mic.phrase = onPhrase;
    return mic.close;
  }),
}));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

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

describe("VoiceFill, listening in the callsign box", () => {
  const ready = { "voice-fill:status": { ready: true }, "voice-fill:transcribe": heard };
  const setup = (replies: Record<string, unknown> = ready) => {
    const handlers = new Map<string, (data: unknown) => void>();
    const socket = { ...stub(replies).socket, on: (e: string, h: (d: unknown) => void) => handlers.set(e, h), off: vi.fn() };
    const onSuggest = vi.fn();
    const props = { socket, call: "", known: [], entry: 0, onSuggest, myCall: "VK2XYZ", inCallBox: true };
    localStorage.setItem("voice-fill-listen", "on");
    const view = render(<VoiceFill {...props} />);
    const update = (next: Partial<typeof props>) => view.rerender(<VoiceFill {...props} {...next} />);
    return { onSuggest, update, handlers };
  };

  it("is off until ticked", () => {
    const { socket } = stub(ready);
    render(<VoiceFill socket={socket} call="" known={[]} entry={0} onSuggest={vi.fn()} inCallBox />);
    expect((screen.getByTestId("voice-fill-listen") as HTMLInputElement).checked).toBe(false);
    expect(mic.open).not.toHaveBeenCalled();
  });

  it("fills from speech with no button, and closes the mic on leaving the box", async () => {
    const { onSuggest, update } = setup();
    await screen.findByTestId("voice-fill-listening");
    mic.phrase(new Int16Array(4));
    await waitFor(() => expect(onSuggest).toHaveBeenCalledWith({ call: "VK3ABC", rst: "59" }));
    update({ inCallBox: false });
    expect(mic.close).toHaveBeenCalled();
    expect(screen.queryByTestId("voice-fill-listening")).toBeNull();
  });

  it("closes the mic while a macro is sent or a callsign has been typed", async () => {
    const { update, handlers } = setup();
    await screen.findByTestId("voice-fill-listening");
    act(() => handlers.get("voice-keyer:state")!({ playing: 0 }));
    expect(screen.queryByTestId("voice-fill-listening")).toBeNull();
    act(() => handlers.get("voice-keyer:state")!({ playing: null }));
    await screen.findByTestId("voice-fill-listening");
    update({ call: "VK" });
    expect(screen.queryByTestId("voice-fill-listening")).toBeNull();
  });

  it("does not fill in my own callsign", async () => {
    const { onSuggest } = setup({ ...ready, "voice-fill:transcribe": { ok: true, heard: "cq from me", call: "VK2XYZ", rst: "" } });
    await screen.findByTestId("voice-fill-listening");
    await act(async () => mic.phrase(new Int16Array(4)));
    expect(onSuggest).not.toHaveBeenCalled();
  });
});
