import { useEffect, useState } from "react";
import type { Socket } from "socket.io-client";

/** Windows recording level of the backend input. Renders nothing where the server cannot set it. */
export default function InputLevelSlider({ socket, device, disabled }: { socket: Socket | null; device: string; disabled?: boolean }) {
  const [level, setLevel] = useState<number | null>(null);

  useEffect(() => {
    if (!socket) return;
    const onLevel = (data: { level: number | null }) => setLevel(data.level);
    socket.on("input-level", onLevel);
    socket.emit("get-input-level");
    return () => { socket.off("input-level", onLevel); };
  }, [socket, device]);

  if (level === null) return null;
  const commit = (value: string) => socket?.emit("set-input-level", Number(value));

  return (
    <label className="block space-y-1">
      <span className="flex justify-between text-[0.625rem] uppercase text-muted font-bold">
        <span>Radio receive level (Windows)</span>
        <span>{level}%</span>
      </span>
      <input
        type="range" min={0} max={100} value={level} disabled={disabled}
        data-testid="input-level"
        className="w-full accent-blue-500"
        onChange={(e) => setLevel(Number(e.target.value))}
        onPointerUp={(e) => commit(e.currentTarget.value)}
        onKeyUp={(e) => commit(e.currentTarget.value)}
      />
    </label>
  );
}
