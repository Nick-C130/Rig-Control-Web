import { useCallback, useEffect, useState } from "react";
import type { Socket } from "socket.io-client";

export interface StationLog {
  park: string;
  /** QSOs logged at the park today (UTC). */
  qsoCount: number;
}

interface LogState {
  station?: { myPark?: string };
  activation?: { park?: string; utcDay?: string; count?: number };
}

export const utcDay = (now = new Date()) => now.toISOString().slice(0, 10);

/**
 * Park reference and QSO count from the server's logbook. Stays null on a server without the
 * logbook, so the status bar simply omits them.
 */
export function useStationLog(socket: Socket | null) {
  const [state, setState] = useState<LogState | null>(null);

  useEffect(() => {
    if (!socket) return;
    const onState = (next: LogState) => setState(next);
    const request = () => socket.emit("log:get", (next: LogState) => next && setState(next));
    socket.on("log:state", onState);
    socket.on("connect", request);
    // Handlers are registered server-side only after login, so ask again on the first settings push.
    socket.once("settings-data", request);
    request();
    return () => {
      socket.off("log:state", onState);
      socket.off("connect", request);
      socket.off("settings-data", request);
    };
  }, [socket]);

  const setPark = useCallback((myPark: string) => socket?.emit("log:set-station", { myPark }), [socket]);

  const activation = state?.activation;
  const log: StationLog | null = state
    ? { park: state.station?.myPark ?? "", qsoCount: activation?.utcDay === utcDay() ? activation.count ?? 0 : 0 }
    : null;

  return { log, setPark };
}
