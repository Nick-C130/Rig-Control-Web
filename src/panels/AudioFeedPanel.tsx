import React, { useSyncExternalStore } from "react";
import type { Socket } from "socket.io-client";
import { Headphones, Volume2, VolumeX, Mic, MicOff, Settings, Circle, Square } from "lucide-react";
import { cn } from "../utils";
import type { AudioSettings } from "../types";
import { getNotch, setNotch, subscribeNotch } from "../utils/notchFilter";
import { getNoiseReduction, setNoiseReduction, subscribeNoiseReduction, NOISE_METHODS, type NoiseMethod, NR_MIN_DB, NR_MAX_DB } from "../utils/noiseReduction";
import { getVolume, setVolume, subscribeVolume } from "../utils/playbackVolume";
import { getRxRecording, startRxRecording, stopRxRecording, PRE_ROLL_SECONDS, subscribeRxRecording } from "../utils/rxRecorder";
import { AutoRecordButtons } from "../components/AutoRecordControls";

export interface AudioFeedHeaderActionsProps {
  variant: "phone" | "compact";
  socket: Socket | null;
  audioStatus: "playing" | "stopped" | "cooldown";
  localAudioReady: boolean;
  audioWasRestarted: boolean;
  audioSettings: AudioSettings;
  inboundMuted: boolean;
  setInboundMuted: React.Dispatch<React.SetStateAction<boolean>>;
  outboundMuted: boolean;
  setOutboundMuted: React.Dispatch<React.SetStateAction<boolean>>;
  handleJoinAudio: () => void;
  setIsAudioSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

export function AudioFeedHeaderActions({
  variant,
  socket,
  audioStatus,
  localAudioReady,
  audioWasRestarted,
  audioSettings,
  inboundMuted,
  setInboundMuted,
  outboundMuted,
  setOutboundMuted,
  handleJoinAudio,
  setIsAudioSettingsOpen,
}: AudioFeedHeaderActionsProps) {
  const settingsIconSize = 13; // matches the Spectrum Scope panel gear
  const notch = useSyncExternalStore(subscribeNotch, getNotch);
  const nr = useSyncExternalStore(subscribeNoiseReduction, getNoiseReduction);
  const volume = useSyncExternalStore(subscribeVolume, getVolume);
  const rx = useSyncExternalStore(subscribeRxRecording, getRxRecording);
  const volumePercent = Math.round(volume * 100);
  const canRecord = audioStatus === "playing" && localAudioReady;
  const recordTime = `${Math.floor(rx.seconds / 60)}:${String(rx.seconds % 60).padStart(2, "0")}`;

  return (
    <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
      {audioStatus === "playing" && !localAudioReady ? (
        <button
          onClick={handleJoinAudio}
          className="flex items-center gap-1 px-2 py-0.5 rounded-lg text-[0.5rem] uppercase font-bold bg-blue-500/20 text-blue-400 hover:bg-blue-500/30 transition-all border border-blue-500/30 mr-1"
          title="Join the active audio session"
        >
          <Headphones size={10} />
          {audioWasRestarted ? "Restarted — Join Audio" : "Join Audio"}
        </button>
      ) : (
        <div className="flex items-center gap-1 mr-1">
          <button
            onClick={() => setInboundMuted(!inboundMuted)}
            disabled={audioStatus !== "playing" || !localAudioReady}
            className={cn(
              "p-1 rounded-lg transition-all",
              audioStatus !== "playing" || !localAudioReady
                ? "opacity-30 cursor-not-allowed"
                : inboundMuted
                ? "text-red-500 bg-red-500/10"
                : "text-emerald-500 bg-emerald-500/10 hover:bg-emerald-500/20"
            )}
            title={inboundMuted ? "Unmute Inbound Audio" : "Mute Inbound Audio"}
          >
            {inboundMuted ? <VolumeX size={12} /> : <Volume2 size={12} />}
          </button>
          <button
            onClick={() => {
              const newMuted = !outboundMuted;
              setOutboundMuted(newMuted);
              if (newMuted) {
                socket?.emit("mic-mute-notify");
              } else {
                socket?.emit("mic-unmute-request");
              }
            }}
            disabled={
              audioStatus !== "playing" ||
              !audioSettings.outboundEnabled ||
              !localAudioReady
            }
            className={cn(
              "p-1 rounded-lg transition-all",
              audioStatus !== "playing" ||
                !audioSettings.outboundEnabled ||
                !localAudioReady
                ? "opacity-30 cursor-not-allowed"
                : outboundMuted
                ? "text-red-500 bg-red-500/10"
                : "text-blue-500 bg-blue-500/10 hover:bg-blue-500/20"
            )}
            title={outboundMuted ? "Unmute Outbound Audio" : "Mute Outbound Audio"}
          >
            {outboundMuted ? <MicOff size={12} /> : <Mic size={12} />}
          </button>
        </div>
      )}
      {/* Left out while the Join Audio button needs the room. */}
      {!(audioStatus === "playing" && !localAudioReady) && (
        <>
          <input
            type="range" min={0} max={200} step={1}
            value={volumePercent}
            onChange={(e) => setVolume(Number(e.target.value) / 100)}
            onClick={(e) => e.stopPropagation()}
            aria-label="Headphone volume"
            data-testid="headphone-volume"
            title={`Headphone / speaker volume ${volumePercent}%. Only this app; the computer's volume is left alone.`}
            className={cn("h-1 accent-emerald-500 cursor-pointer", variant === "phone" ? "w-14" : "w-24")}
          />
          <button
            onClick={() => (rx.recording ? stopRxRecording() : startRxRecording())}
            disabled={!rx.recording && !canRecord}
            aria-pressed={rx.recording}
            data-testid="record-rx"
            className={cn(
              "flex items-center gap-1 px-1.5 py-0.5 rounded-lg text-[0.5rem] uppercase font-bold border transition-all",
              rx.recording ? "bg-red-500/10 text-red-500 border-red-500/30" : "text-muted border-line hover:bg-line",
              !rx.recording && !canRecord && "opacity-30 cursor-not-allowed"
            )}
            title={rx.recording ? "Stop and save the recording"
              : `Record receive audio to a WAV file, including the ${PRE_ROLL_SECONDS} seconds before you press`}
          >
            {rx.recording ? <><Square size={8} fill="currentColor" />{recordTime}</> : <><Circle size={8} fill="currentColor" />Rec</>}
          </button>
          <AutoRecordButtons />
        </>
      )}
      <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
        <button
          onClick={() => setNoiseReduction({ enabled: !nr.enabled })}
          aria-pressed={nr.enabled}
          aria-label="Computer noise reduction"
          className={cn(
            "px-1.5 py-0.5 rounded-lg text-[0.5rem] uppercase font-bold border transition-all",
            nr.enabled
              ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/30"
              : "text-muted border-line hover:bg-line"
          )}
          title={`Computer noise reduction, up to ${nr.cutDb} dB (${nr.enabled ? "on" : "off"}). The weak to strong slider appears while it is on, and is under the gear.`}
        >
          NR
        </button>
        {/* No room on a phone header; there it is under the gear. */}
        {nr.enabled && variant === "compact" && (
          <>
            <input
              type="range" min={NR_MIN_DB} max={NR_MAX_DB} step={1}
              value={nr.cutDb}
              onChange={(e) => setNoiseReduction({ cutDb: Number(e.target.value) })}
              onClick={(e) => e.stopPropagation()}
              aria-label="Noise reduction strength"
              title={`Noise reduction: weak to strong, up to ${nr.cutDb} dB`}
              className="h-1 w-16 accent-emerald-500 cursor-pointer"
            />
            <select
              value={nr.method}
              onChange={(e) => setNoiseReduction({ method: e.target.value as NoiseMethod })}
              aria-label="Noise reduction method"
              title="Noise reduction method, to compare them on the same signal"
              className="bg-app border border-line rounded-lg px-1 py-0.5 text-[0.5625rem]"
            >
              {NOISE_METHODS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </>
        )}
      </div>
      <button
        onClick={() => setNotch({ enabled: !notch.enabled })}
        aria-pressed={notch.enabled}
        className={cn(
          "px-1.5 py-0.5 rounded-lg text-[0.5rem] uppercase font-bold border transition-all",
          notch.enabled
            ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/30"
            : "text-muted border-line hover:bg-line"
        )}
        title={`Computer notch filter at ${notch.freq} Hz (${notch.enabled ? "on" : "off"}). Frequency and width are under the gear.`}
      >
        Notch
      </button>
      <button
        onClick={() => setIsAudioSettingsOpen(true)}
        className={cn(
          "hover:bg-line rounded-lg text-muted transition-all",
          variant === "phone" ? "p-1.5" : "p-1"
        )}
        title="Audio Settings"
      >
        <Settings size={settingsIconSize} />
      </button>
    </div>
  );
}
