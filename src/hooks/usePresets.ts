import { useCallback, useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import { DEFAULT_PRESETS, type Preset } from "../utils/bandPlan";

/** Where presets were kept before they moved to the server. Read once, to carry them over. */
function browserPresets(callsign: string): Preset[] | null {
  try {
    const raw = localStorage.getItem(callsign ? `${callsign.toUpperCase()}:freq-presets` : "freq-presets");
    const list = raw === null ? null : JSON.parse(raw);
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

/** The operator's saved frequencies, kept by the server so that they survive restarts. */
export function usePresets(socket: Socket | null, callsign: string) {
  const [presets, setState] = useState<Preset[]>(DEFAULT_PRESETS);
  const presetsRef = useRef(presets);
  const show = useCallback((list: Preset[]) => { presetsRef.current = list; setState(list); }, []);

  useEffect(() => {
    if (!socket) return;
    const onState = ({ presets: saved }: { presets: Preset[] | null }) => {
      if (saved) return show(saved);
      const old = browserPresets(callsign);
      show(old ?? DEFAULT_PRESETS);
      if (old) socket.emit("presets:save", { presets: old });
    };
    const load = () => socket.emit("presets:get");
    socket.on("presets:state", onState);
    socket.on("connect", load);
    load();
    return () => {
      socket.off("presets:state", onState);
      socket.off("connect", load);
    };
  }, [socket, callsign, show]);

  const setPresets = useCallback((next: Preset[] | ((prev: Preset[]) => Preset[])) => {
    const list = typeof next === "function" ? next(presetsRef.current) : next;
    show(list);
    socket?.emit("presets:save", { presets: list });
  }, [socket, show]);

  return [presets, setPresets] as const;
}
