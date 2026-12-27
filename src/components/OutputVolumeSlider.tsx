import { useEffect, useState } from "react";
import type { Socket } from "socket.io-client";
import { cn } from "../utils";

/** How loud this app plays transmit audio into the radio's sound card (the DigiRig). */
export default function OutputVolumeSlider({ socket, sliderClass = "h-1" }: { socket: Socket | null; sliderClass?: string }) {
  const [volume, setVolume] = useState<number | null>(null);

  useEffect(() => {
    if (!socket) return;
    const onVolume = (data: { volume: number }) => setVolume(data.volume);
    socket.on("output-volume", onVolume);
    socket.emit("get-output-volume");
    return () => { socket.off("output-volume", onVolume); };
  }, [socket]);

  const percent = Math.round((volume ?? 1) * 100);

  return (
    <div title="Only this app's own audio. The Windows volume is left alone.">
      <div className="flex justify-between items-center">
        <span className="text-xs uppercase text-muted">TX audio to radio</span>
        <span className="text-sm text-emerald-500 font-bold" data-testid="output-volume-value">{percent}%</span>
      </div>
      <input
        type="range" min={0} max={100} step={1}
        value={percent}
        disabled={volume === null}
        data-testid="output-volume"
        aria-label="TX audio to radio"
        onChange={(e) => {
          const next = Number(e.target.value) / 100;
          setVolume(next);
          socket?.emit("set-output-volume", next);
        }}
        className={cn(`w-full accent-emerald-500 ${sliderClass} bg-app rounded-lg appearance-none cursor-pointer`, volume === null && "opacity-50 cursor-not-allowed")}
      />
    </div>
  );
}
