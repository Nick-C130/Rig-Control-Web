import { useCallback, useEffect, useState } from "react";
import type { Socket } from "socket.io-client";
import type { LocationChoice, LoggedQso, StationSettings } from "../../server/logbook";
import type { WavelogStation } from "../../server/wavelog";

export type { LocationChoice, LoggedQso, StationSettings };

export interface LogState {
  qsos: LoggedQso[];
  station: StationSettings;
  locations: LocationChoice[];
  activation: { park: string; utcDay: string; count: number };
  wavelog: {
    url: string;
    hasToken: boolean;
    stationProfileId: number | null;
    stationGrid: string;
    syncQsos: boolean;
    pushRadio: boolean;
    radioName: string;
    stations: WavelogStation[];
    pending: number;
    failed: number;
    syncError: string;
    radioError: string;
    stationError: string;
  };
}

export interface LogReply {
  ok: boolean;
  error?: string;
  [key: string]: any;
}

const REPLY_TIMEOUT_MS = 20_000;

/** The server-side QSO log: its current state, and requests that resolve with the server's reply. */
export function useLogbook(socket: Socket | null) {
  const [state, setState] = useState<LogState | null>(null);
  const [canConfigure, setCanConfigure] = useState(false);

  const request = useCallback(
    (event: string, data: unknown = {}, timeoutMs = REPLY_TIMEOUT_MS): Promise<LogReply> =>
      new Promise((resolve) => {
        if (!socket) return resolve({ ok: false, error: "Not connected to the app" });
        socket.timeout(timeoutMs).emit(event, data, (err: unknown, reply: LogReply) =>
          resolve(err ? { ok: false, error: "The app did not answer" } : reply),
        );
      }),
    [socket],
  );

  useEffect(() => {
    if (!socket) return;
    const load = () => {
      void request("log:get").then((reply) => {
        if (!reply.ok) return;
        setState(reply as unknown as LogState);
        setCanConfigure(reply.canConfigure === true);
      });
    };
    const onState = (next: LogState) => setState(next);
    socket.on("log:state", onState);
    // settings-data follows every sign-in, when the server starts answering log events.
    socket.on("settings-data", load);
    load();
    return () => {
      socket.off("log:state", onState);
      socket.off("settings-data", load);
    };
  }, [socket, request]);

  return { state, canConfigure, request };
}
