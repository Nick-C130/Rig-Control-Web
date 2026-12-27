import { useEffect, useSyncExternalStore } from "react";
import type { Socket } from "socket.io-client";
import {
  finishAutoClip, getAutoRecord, noteLocalTx, setAutoRecordConditions, setClipSink, subscribeAutoRecord,
} from "../utils/rxAutoRecorder";
import { socketClipSink } from "../utils/rxClipSink";

/** Feeds the auto-recorder from the app: where clips go, the S meter and whether we are on air. */
export function useAutoRecord({ socket, smeter, tx, localTx, connected }: {
  socket: Socket | null; smeter: number; tx: boolean;
  /** Keying started by this app (CW, voice keyer, tune), known before the radio reports it. */
  localTx: boolean; connected: boolean;
}) {
  const { unsaved } = useSyncExternalStore(subscribeAutoRecord, getAutoRecord);

  useEffect(() => {
    if (!socket) return;
    setClipSink(socketClipSink(socket));
    socket.on("disconnect", finishAutoClip);
    return () => { socket.off("disconnect", finishAutoClip); finishAutoClip(); setClipSink(null); };
  }, [socket]);

  useEffect(() => {
    if (localTx) noteLocalTx();
    setAutoRecordConditions({ smeter, tx: tx || localTx, connected });
  }, [smeter, tx, localTx, connected]);

  // Clips the server did not take only exist in this page.
  const waiting = unsaved.length > 0;
  useEffect(() => {
    // The desktop app would refuse to close without saying why.
    if (!waiting || window.electron?.isElectron) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [waiting]);
}
