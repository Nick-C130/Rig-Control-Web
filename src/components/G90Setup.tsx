import React, { useEffect, useState } from "react";
import type { Socket } from "socket.io-client";
import type { RigctldSettings } from "../types";

export const G90_PRESET = {
  rigNumber: "3088",
  serialPortSpeed: "19200",
  portNumber: "4532",
  ipAddress: "127.0.0.1",
  pttType: "rig",
  civAddress: "",
} as const;
export const G90_POLL_RATE = 1000;

interface G90SetupProps {
  socket: Socket | null;
  setRigctldSettings: React.Dispatch<React.SetStateAction<RigctldSettings>>;
  handlePollRateChange: (rate: number) => void;
}

/** One-click G90 setup on the Rigctld settings tab: fill in the preset, or search for the radio. */
export default function G90Setup({ socket, setRigctldSettings, handlePollRateChange }: G90SetupProps) {
  const [searching, setSearching] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!socket) return;
    const onProgress = ({ port }: { port: string }) => setMessage({ ok: true, text: `Trying ${port}…` });
    const onResult = ({ ok, message }: { ok: boolean; message: string }) => {
      setSearching(false);
      setMessage({ ok, text: message });
    };
    socket.on("autodetect-progress", onProgress);
    socket.on("autodetect-result", onResult);
    return () => {
      socket.off("autodetect-progress", onProgress);
      socket.off("autodetect-result", onResult);
    };
  }, [socket]);

  const buttonClass = "px-3 py-1.5 rounded text-xs font-bold border border-line bg-panel-2 text-ink hover:border-emerald-500 disabled:opacity-50";

  return (
    <div className="space-y-1">
      <span className="text-[0.625rem] uppercase text-muted">Xiegu G90 + DigiRig</span>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={buttonClass}
          disabled={searching || !socket}
          onClick={() => {
            setSearching(true);
            setMessage({ ok: true, text: "Searching…" });
            socket?.emit("autodetect-radio");
          }}
        >
          Find my G90
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={searching}
          onClick={() => {
            setRigctldSettings((prev) => ({ ...prev, ...G90_PRESET }));
            handlePollRateChange(G90_POLL_RATE);
            setMessage({ ok: true, text: "G90 settings filled in. Choose the serial port, then start rigctld." });
          }}
        >
          Use G90 settings
        </button>
      </div>
      {message && (
        <p role="status" className={message.ok ? "text-[0.625rem] text-muted" : "text-[0.625rem] text-amber-400"}>
          {message.text}
        </p>
      )}
    </div>
  );
}
