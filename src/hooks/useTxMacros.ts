import { useCallback, useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import { DEFAULT_CW_MACROS, DEFAULT_VOICE_LABELS, MACRO_SLOTS, expandMacro, type CwMacro } from "../utils/macros";
import { modeClass } from "../utils/bandPlan";
import { UPLOAD_CHUNK_BYTES } from "../utils/voiceRecord";
import { useStoredState } from "./useStoredState";

export type MacroKind = "voice" | "cw";

export interface MacroButton { slot: number; label: string; ready: boolean; active: boolean; title: string }

interface Options {
  socket: Socket | null;
  callsign: string;
  connected: boolean;
  mode: string;
  park: string;
}

export function useTxMacros({ socket, callsign, connected, mode, park }: Options) {
  const [cwMacros, setCwMacros] = useStoredState<CwMacro[]>(callsign, "cw-macros", DEFAULT_CW_MACROS);
  const [voiceLabels, setVoiceLabels] = useStoredState<string[]>(callsign, "voice-labels", DEFAULT_VOICE_LABELS);
  const [clips, setClips] = useState<Record<number, number>>({});
  const [playing, setPlaying] = useState<number | null>(null);
  const [cwSending, setCwSending] = useState("");
  const [isEditing, setIsEditing] = useState(false);

  useEffect(() => {
    if (!socket) return;
    const onClips = (list: { slot: number; seconds: number }[]) =>
      setClips(Object.fromEntries(list.map(c => [c.slot, c.seconds])));
    const onVoice = (s: { playing: number | null }) => setPlaying(s.playing);
    const onCw = (s: { sending: boolean; text: string }) => setCwSending(s.sending ? s.text : "");
    const request = () => socket.emit("voice-keyer:list");
    socket.on("voice-keyer:clips", onClips);
    socket.on("voice-keyer:state", onVoice);
    socket.on("cw-text-state", onCw);
    socket.on("connect", request);
    socket.once("settings-data", request);
    request();
    return () => {
      socket.off("voice-keyer:clips", onClips);
      socket.off("voice-keyer:state", onVoice);
      socket.off("cw-text-state", onCw);
      socket.off("connect", request);
      socket.off("settings-data", request);
    };
  }, [socket]);

  const kindForMode: MacroKind | null = !mode ? null
    : mode.startsWith("CW") ? "cw"
    : mode.startsWith("RTTY") ? null
    : modeClass(mode) === "voice" || mode.startsWith("PKT") ? "voice" : null;

  const expand = useCallback((text: string) => expandMacro(text, { myCall: callsign, park }), [callsign, park]);

  const buttons: MacroButton[] = Array.from({ length: MACRO_SLOTS }, (_, slot) => {
    if (kindForMode === "cw") {
      const macro = cwMacros[slot] ?? { label: "", text: "" };
      const text = expand(macro.text);
      return { slot, label: macro.label || text.slice(0, 10), ready: !!text, active: !!cwSending && cwSending === text, title: text || "Empty" };
    }
    const seconds = clips[slot];
    return {
      slot,
      label: voiceLabels[slot] || `Clip ${slot + 1}`,
      ready: seconds !== undefined,
      active: playing === slot,
      title: seconds !== undefined ? `${seconds.toFixed(1)} s recording` : "Nothing recorded yet (Edit to record)",
    };
  });

  const send = useCallback((slot: number) => {
    if (kindForMode === "cw") {
      const text = expand(cwMacros[slot]?.text ?? "");
      if (text) socket?.emit("cw-send-text", { text });
    } else if (kindForMode === "voice" && clips[slot] !== undefined) {
      socket?.emit("voice-keyer:play", { slot });
    }
  }, [kindForMode, cwMacros, clips, expand, socket]);

  const stop = useCallback(() => {
    socket?.emit("voice-keyer:stop");
    socket?.emit("cw-stop-text");
  }, [socket]);

  const sending = playing !== null || !!cwSending;

  // F1-F8 send, Escape stops. Keys are only taken from the browser when they would do something.
  const stateRef = useRef({ buttons, send, stop, sending, enabled: false });
  stateRef.current = { buttons, send, stop, sending, enabled: connected && !!kindForMode && !isEditing };
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = stateRef.current;
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      if (e.key === "Escape" && s.sending) { e.preventDefault(); s.stop(); return; }
      const match = /^F([1-8])$/.exec(e.key);
      if (!match || !s.enabled || !s.buttons[Number(match[1]) - 1].ready) return;
      e.preventDefault();
      if (!e.repeat) s.send(Number(match[1]) - 1);
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, []);

  const uploadClip = useCallback(async (slot: number, pcm: Int16Array) => {
    if (!socket) throw new Error("Not connected to the server.");
    const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    for (let offset = 0; offset < bytes.length; offset += UPLOAD_CHUNK_BYTES) {
      const data = bytes.slice(offset, offset + UPLOAD_CHUNK_BYTES);
      const reply: { ok: boolean; error?: string } = await socket.timeout(10_000).emitWithAck(
        "voice-keyer:upload",
        { slot, first: offset === 0, last: offset + UPLOAD_CHUNK_BYTES >= bytes.length, data: data.buffer },
      );
      if (!reply.ok) throw new Error(reply.error ?? "Upload failed.");
    }
  }, [socket]);

  const fetchClip = useCallback(
    (slot: number) => new Promise<ArrayBuffer | null>(resolve => {
      if (!socket) return resolve(null);
      socket.emit("voice-keyer:get", { slot }, (pcm: ArrayBuffer | null) => resolve(pcm));
    }),
    [socket],
  );

  const deleteClip = useCallback((slot: number) => socket?.emit("voice-keyer:delete", { slot }), [socket]);

  return {
    kind: kindForMode, buttons, send, stop, sending, cwSending,
    cwMacros, setCwMacros, voiceLabels, setVoiceLabels,
    uploadClip, fetchClip, deleteClip,
    isEditing, setIsEditing,
  };
}

export type TxMacros = ReturnType<typeof useTxMacros>;
