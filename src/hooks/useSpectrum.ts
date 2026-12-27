import { useState, useEffect, useRef } from "react";
import { Socket } from "socket.io-client";
import type { SpectrumData, SpectrumSettings } from "../types";
import { scopesFrozen } from "../utils/txGate";

const WATERFALL_MAX_LINES = 300;

export function useSpectrum(socket: Socket | null) {
  const [spectrumSupported, setSpectrumSupported] = useState(false);
  const [spectrumSettings, setSpectrumSettings] = useState<SpectrumSettings>({
    enabled: false,
    source: "hamlib",
    multicastAddr: "224.0.0.1",
    multicastPort: 4531,
    ft4222SpanIndex: 5,
    iqAudioDevice: "",
    iqSampleRate: 48000,
    iqSwapChannels: false,
  });

  const latestSpectrumRef = useRef<SpectrumData | null>(null);
  const waterfallHistoryRef = useRef<number[][]>([]);

  useEffect(() => {
    if (!socket) return;

    const onSpectrumData = (data: SpectrumData) => {
      // Frames taken while transmitting are dropped, so the scope holds its last receive picture.
      // An empty frame is the radio powering off and still clears it.
      if (scopesFrozen() && data.amplitudes.length > 0) return;
      latestSpectrumRef.current = data;
      waterfallHistoryRef.current = [
        data.amplitudes,
        ...waterfallHistoryRef.current,
      ].slice(0, WATERFALL_MAX_LINES);
    };

    const onSpectrumSupported = (val: boolean) => {
      setSpectrumSupported(val);
    };

    const onSettingsData = (data: any) => {
      if (data.spectrumSettings) {
        setSpectrumSettings((prev) => ({ ...prev, ...data.spectrumSettings }));
      }
    };

    socket.on("spectrum-data", onSpectrumData);
    socket.on("spectrum-supported", onSpectrumSupported);
    socket.on("settings-data", onSettingsData);

    return () => {
      socket.off("spectrum-data", onSpectrumData);
      socket.off("spectrum-supported", onSpectrumSupported);
      socket.off("settings-data", onSettingsData);
    };
  }, [socket]);

  return {
    spectrumSupported,
    spectrumEnabled: spectrumSettings.enabled,
    spectrumSettings,
    setSpectrumSettings,
    latestSpectrumRef,
    waterfallHistoryRef,
  };
}
