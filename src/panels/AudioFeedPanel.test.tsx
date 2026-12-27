// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AudioFeedHeaderActions } from "./AudioFeedPanel";
import { getNotch, resetNotchForTests } from "../utils/notchFilter";
import { getNoiseReduction, resetNoiseReductionForTests } from "../utils/noiseReduction";
import { getVolume } from "../utils/playbackVolume";
import { getRxRecording, stopRxRecording } from "../utils/rxRecorder";
import { getAutoRecord } from "../utils/rxAutoRecorder";

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetNotchForTests();
  resetNoiseReductionForTests();
});

const noop = () => {};

describe("AudioFeedHeaderActions notch button", () => {
  it("toggles the notch filter", () => {
    render(
      <AudioFeedHeaderActions
        variant="compact" socket={null} audioStatus="stopped" localAudioReady={false} audioWasRestarted={false}
        audioSettings={{ inputDevice: "", outputDevice: "", inboundEnabled: false, outboundEnabled: false }}
        inboundMuted={false} setInboundMuted={noop} outboundMuted setOutboundMuted={noop}
        handleJoinAudio={noop} setIsAudioSettingsOpen={noop}
      />
    );
    const button = screen.getByRole("button", { name: "Notch" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button);
    expect(getNotch().enabled).toBe(true);
    expect(button.getAttribute("aria-pressed")).toBe("true");
  });
});

const joined = {
  variant: "compact" as const, socket: null, audioStatus: "playing" as const, localAudioReady: true,
  audioWasRestarted: false,
  audioSettings: { inputDevice: "", outputDevice: "", inboundEnabled: true, outboundEnabled: false, backendLockedToAdmin: false },
  inboundMuted: false, setInboundMuted: noop, outboundMuted: true, setOutboundMuted: noop,
  handleJoinAudio: noop, setIsAudioSettingsOpen: noop,
};

describe("AudioFeedHeaderActions volume and recording", () => {
  afterEach(() => stopRxRecording());

  it("sets the headphone volume", () => {
    render(<AudioFeedHeaderActions {...joined} />);
    fireEvent.change(screen.getByTestId("headphone-volume"), { target: { value: "60" } });
    expect(getVolume()).toBe(0.6);
  });

  it("starts and stops a recording", () => {
    render(<AudioFeedHeaderActions {...joined} />);
    const button = screen.getByTestId("record-rx");
    fireEvent.click(button);
    expect(getRxRecording().recording).toBe(true);
    expect(button.textContent).toBe("0:00");
    fireEvent.click(button);
    expect(getRxRecording().recording).toBe(false);
  });

  it("turns auto-record on and offers the S level", () => {
    render(<AudioFeedHeaderActions {...joined} />);
    expect(screen.queryByRole("combobox", { name: "Auto-record S level" })).toBeNull();
    fireEvent.click(screen.getByTestId("auto-record"));
    fireEvent.change(screen.getByRole("combobox", { name: "Auto-record S level" }), { target: { value: "0" } });
    expect(getAutoRecord().settings).toEqual({ enabled: true, level: 0 });
    fireEvent.click(screen.getByTestId("auto-record"));
    expect(getAutoRecord().settings.enabled).toBe(false);
  });

  it("cannot record until backend audio is playing", () => {
    render(<AudioFeedHeaderActions {...joined} audioStatus="stopped" />);
    expect((screen.getByTestId("record-rx") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("AudioFeedHeaderActions noise reduction", () => {
  it("shows the weak to strong slider and the method only while on", () => {
    render(<AudioFeedHeaderActions {...joined} />);
    expect(screen.queryByRole("slider", { name: "Noise reduction strength" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Computer noise reduction" }));
    fireEvent.change(screen.getByRole("slider", { name: "Noise reduction strength" }), { target: { value: "22" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Noise reduction method" }), { target: { value: "deepfilternet" } });
    expect(getNoiseReduction()).toEqual({ enabled: true, method: "deepfilternet", cutDb: 22 });
  });

  it("leaves the slider to Audio Settings on a phone", () => {
    render(<AudioFeedHeaderActions {...joined} variant="phone" />);
    fireEvent.click(screen.getByRole("button", { name: "Computer noise reduction" }));
    expect(getNoiseReduction().enabled).toBe(true);
    expect(screen.queryByRole("slider", { name: "Noise reduction strength" })).toBeNull();
  });
});
