// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AudioFeedHeaderActions } from "./AudioFeedPanel";
import { getNotch, resetNotchForTests } from "../utils/notchFilter";

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetNotchForTests();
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
