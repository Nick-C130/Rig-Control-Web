import type { Socket } from "socket.io-client";
import type { ClipSink } from "./rxAutoRecorder";

/** About 1 s of audio, so a closed tab loses little. */
const CHUNK_SAMPLES = 48000;
const REPLY_MS = 15_000;

/** Streams a clip to server/rxClips.ts. Socket.io keeps messages in order. */
export function socketClipSink(socket: Socket): ClipSink {
  return () => {
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    let pending: Int16Array[] = [];
    let pendingSamples = 0;
    let bytes = 0;
    let failed: string | null = null;
    const gone = "Lost the connection to the server.";

    if (socket.connected === false) failed = gone;
    else socket.timeout(REPLY_MS).emit("rx-clip:start", id, (err: unknown, r?: { error?: string }) => {
      failed = err ? gone : r?.error ?? failed;
    });

    const flush = () => {
      if (!pendingSamples) return;
      const all = new Int16Array(pendingSamples);
      let at = 0;
      for (const p of pending) { all.set(p, at); at += p.length; }
      pending = [];
      pendingSamples = 0;
      bytes += all.byteLength;
      // Offline, socket.io would queue this and send it to a server that no longer has the file.
      if (socket.connected === false) failed = gone;
      else socket.emit("rx-clip:data", id, all.buffer);
    };

    return {
      write(pcm) {
        pending.push(pcm);
        pendingSamples += pcm.length;
        if (pendingSamples >= CHUNK_SAMPLES) flush();
      },
      done() {
        flush();
        if (socket.connected === false) return Promise.resolve(gone);
        return new Promise(resolve => {
          socket.timeout(REPLY_MS).emit("rx-clip:end", id, bytes, (err: unknown, r?: { error?: string }) => {
            resolve(err ? gone : r?.error ? failed ?? r.error : null);
          });
        });
      },
    };
  };
}
