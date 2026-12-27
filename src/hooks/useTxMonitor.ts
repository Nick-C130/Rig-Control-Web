import { useCallback, useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import { txMonitorGain } from "../utils/txMonitor";

const ENABLED_KEY = "tx-monitor";
const VOLUME_KEY = "tx-monitor-volume";

/**
 * "Hear my TX audio": the operator's own mic, and their voice keyer clips, on the local output.
 *
 * It has its own AudioContext because the main one uses large buffers to save battery, which is
 * far too slow for hearing yourself. That context runs for as long as the monitor is on: stopping
 * it between overs would reopen the sound device at every PTT, which some headsets do slowly.
 * The setting is saved. It is switched off for the session when an output device disappears or
 * another is chosen: unplugged headphones would put it on the speakers, next to the mic.
 */
export function useTxMonitor({ socket, micStream, micMuted, outputDevice }: {
  socket: Socket | null;
  micStream: MediaStream | null;
  micMuted: boolean;
  outputDevice: string;
}) {
  const [txMonitor, setEnabled] = useState(() => localStorage.getItem(ENABLED_KEY) === "true");
  const [txMonitorVolume, setVolume] = useState(() => Number(localStorage.getItem(VOLUME_KEY) ?? 0.5));
  // Only the operator's own changes are saved, not the automatic switch-off.
  const setTxMonitor = useCallback((on: boolean) => {
    localStorage.setItem(ENABLED_KEY, String(on));
    setEnabled(on);
  }, []);
  const setTxMonitorVolume = useCallback((volume: number) => {
    localStorage.setItem(VOLUME_KEY, String(volume));
    setVolume(volume);
  }, []);
  const [ptt, setPtt] = useState(false);
  /** Anyone's clip is on the air: the server drops the mic for as long as it lasts. */
  const [clipPlaying, setClipPlaying] = useState(false);
  const [context, setContext] = useState<AudioContext | null>(null);
  const micGainRef = useRef<GainNode | null>(null);
  const clipRef = useRef<{ source: AudioBufferSourceNode; gain: GainNode } | null>(null);
  const volumeRef = useRef(txMonitorVolume);
  volumeRef.current = txMonitorVolume;

  const micGain = txMonitorGain({ enabled: txMonitor, ptt, micMuted, clipPlaying, volume: txMonitorVolume });
  const micGainValueRef = useRef(micGain);
  micGainValueRef.current = micGain;

  const stopClip = useCallback(() => {
    const clip = clipRef.current;
    if (!clip) return;
    clipRef.current = null;
    clip.source.onended = null;
    clip.source.stop();
    clip.gain.disconnect();
  }, []);

  useEffect(() => {
    if (!txMonitor) return;
    const ctx = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
    if (outputDevice && outputDevice !== "default" && typeof (ctx as any).setSinkId === "function") {
      (ctx as any).setSinkId(outputDevice).catch((e: unknown) => console.error("Error setting monitor sink ID:", e));
    }
    setContext(ctx);
    return () => {
      stopClip();
      setContext(null);
      void ctx.close().catch(() => {});
    };
  }, [txMonitor, outputDevice, stopClip]);

  useEffect(() => {
    if (!context || !micStream) return;
    const source = context.createMediaStreamSource(micStream);
    const gain = context.createGain();
    gain.gain.value = micGainValueRef.current;
    source.connect(gain);
    gain.connect(context.destination);
    micGainRef.current = gain;
    return () => {
      source.disconnect();
      gain.disconnect();
      micGainRef.current = null;
    };
  }, [context, micStream]);

  useEffect(() => {
    if (micGainRef.current) micGainRef.current.gain.value = micGain;
    if (clipRef.current) clipRef.current.gain.gain.value = txMonitorVolume;
    // Again on each change: a browser holds the context back until the page has had a click.
    if (context) void context.resume().catch(() => {});
  }, [context, micGain, txMonitorVolume]);

  // The server only sends clip audio to a client that asks for it.
  useEffect(() => {
    if (!socket) return;
    const report = () => socket.emit("voice-keyer:monitor", txMonitor);
    report();
    socket.on("settings-data", report);
    return () => { socket.off("settings-data", report); };
  }, [socket, txMonitor]);

  useEffect(() => {
    if (!socket || !context) return;
    const onAir = ({ pcm }: { pcm: ArrayBuffer }) => {
      stopClip();
      const samples = new Int16Array(pcm);
      if (samples.length === 0) return;
      const buffer = context.createBuffer(1, samples.length, 48000);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768;
      const source = context.createBufferSource();
      source.buffer = buffer;
      const gain = context.createGain();
      gain.gain.value = volumeRef.current;
      source.connect(gain);
      gain.connect(context.destination);
      source.onended = stopClip;
      clipRef.current = { source, gain };
      source.start();
    };
    socket.on("voice-keyer:on-air", onAir);
    return () => { socket.off("voice-keyer:on-air", onAir); };
  }, [socket, context, stopClip]);

  useEffect(() => {
    if (!socket) return;
    const onStatus = (status: { ptt?: boolean }) => setPtt(!!status?.ptt);
    const onClipState = ({ playing }: { playing: number | null }) => {
      setClipPlaying(playing !== null);
      if (playing === null) stopClip();
    };
    const onLost = () => {
      setPtt(false);
      setClipPlaying(false);
      stopClip();
    };
    socket.on("rig-status", onStatus);
    socket.on("voice-keyer:state", onClipState);
    socket.on("rig-disconnected", onLost);
    socket.on("disconnect", onLost);
    return () => {
      socket.off("rig-status", onStatus);
      socket.off("voice-keyer:state", onClipState);
      socket.off("rig-disconnected", onLost);
      socket.off("disconnect", onLost);
    };
  }, [socket, stopClip]);

  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media) return;
    let known: string[] = [];
    const outputs = async () => (await media.enumerateDevices()).filter(d => d.kind === "audiooutput").map(d => d.deviceId);
    void outputs().then(ids => { known = ids; });
    // Devices appearing, or a headset changing mode, must not switch the monitor off.
    const onChange = async () => {
      const now = await outputs();
      if (known.some(id => !now.includes(id))) setEnabled(false);
      known = now;
    };
    media.addEventListener("devicechange", onChange);
    return () => media.removeEventListener("devicechange", onChange);
  }, []);

  // Not on the first render: only a change of output means the headphones may be gone.
  const firstOutputRef = useRef(outputDevice);
  useEffect(() => {
    if (firstOutputRef.current === outputDevice) return;
    firstOutputRef.current = outputDevice;
    setEnabled(false);
  }, [outputDevice]);

  return { txMonitor, setTxMonitor, txMonitorVolume, setTxMonitorVolume };
}
