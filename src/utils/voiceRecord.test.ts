import { describe, it, expect, vi, afterEach } from "vitest";
import { startRecording } from "./voiceRecord";

afterEach(() => vi.unstubAllGlobals());

describe("startRecording", () => {
  it("opens the microphone with the browser's call processing off", async () => {
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
    vi.stubGlobal("MediaRecorder", class { start() {} });

    const raw = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    await startRecording(null, () => {});
    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: raw });
    await startRecording("usb-mic", () => {});
    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: { ...raw, deviceId: { exact: "usb-mic" } } });
  });
});
