import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, cleanup, waitFor } from "@testing-library/react";
import { useAudio } from "./useAudio";
import { RAW_MIC } from "../utils/voiceRecord";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("useAudio microphone permission", () => {
  it("asks without call processing, so a headset is not switched to call mode", async () => {
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [] }));
    vi.stubGlobal("navigator", {
      mediaDevices: { getUserMedia, enumerateDevices: async () => [], addEventListener: vi.fn(), removeEventListener: vi.fn() },
    });
    const ref = { current: null as any };
    renderHook(() => useAudio({
      socket: null, authenticated: false, cwDecodeEnabledRef: ref, cwDecoderRef: ref,
      ft8DecodeEnabledRef: ref, ft8DecoderRef: ref, waterfallActiveRef: ref,
    }));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledWith({ audio: RAW_MIC }));
  });
});
