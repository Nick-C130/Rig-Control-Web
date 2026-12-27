import { useCallback, useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import { Mic, Square } from "lucide-react";
import { cn } from "../utils";
import { startRecording, type Recorder } from "../utils/voiceRecord";
import { listenForSpeech } from "../utils/listenForSpeech";
import { nearlyMatches } from "../../server/callsignParse";
import type { VoiceFillStatus } from "../../server/voiceFill";

const MAX_SECONDS = 10;
const LISTEN_KEY = "voice-fill-listen";
/** How long after a sent macro finishes playing before the mic is trusted again. */
const MACRO_TAIL_MS = 700;
const button = "px-2 py-1 rounded border border-line text-[0.625rem] font-bold uppercase text-muted hover:text-ink disabled:opacity-40";

export interface Suggestion {
  call: string;
  rst: string;
}

interface Props {
  socket: Socket | null;
  /** What is in the callsign box now. */
  call: string;
  /** Callsigns already in the log, to point out a likely one-letter mishearing. */
  known: string[];
  /** Changes whenever the entry form is cleared, so a late answer doesn't fill the next contact. */
  entry: number;
  /** The cursor is in the callsign box. */
  inCallBox?: boolean;
  /** My own callsign, which hearing myself give must not fill in. */
  myCall?: string;
  onSuggest: (suggestion: Suggestion) => void;
}

function ask<T>(socket: Socket, event: string, data?: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    socket.timeout(60_000).emit(event, data, (error: unknown, reply: T) =>
      error ? reject(new Error("No answer from the app")) : resolve(reply));
  });
}

const micError = (e: any): string =>
  e?.name === "NotAllowedError" ? "The microphone is blocked for this app" : e?.message ?? String(e);

type Reply = { ok: boolean; error?: string; heard?: string; call?: string; rst?: string };

/** True while the app is sending a voice or CW macro, which the mic must not take for the operator. */
function useMacroOnAir(socket: Socket | null): boolean {
  const [voice, setVoice] = useState(false);
  const [cw, setCw] = useState(false);
  const [local, setLocal] = useState(false);
  useEffect(() => {
    if (!socket?.on) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onVoice = (s: { playing: number | null }) => setVoice(s.playing !== null);
    const onCw = (s: { sending: boolean }) => setCw(s.sending);
    // The sent clip is also played on this computer, and may outlast the transmission.
    const onClip = ({ pcm }: { pcm: ArrayBuffer }) => {
      setLocal(true);
      clearTimeout(timer);
      timer = setTimeout(() => setLocal(false), (pcm.byteLength / 2 / 48000) * 1000 + MACRO_TAIL_MS);
    };
    socket.on("voice-keyer:state", onVoice);
    socket.on("cw-text-state", onCw);
    socket.on("voice-keyer:on-air", onClip);
    return () => {
      clearTimeout(timer);
      socket.off("voice-keyer:state", onVoice);
      socket.off("cw-text-state", onCw);
      socket.off("voice-keyer:on-air", onClip);
    };
  }, [socket]);
  return voice || cw || local;
}

/** Records the operator saying a callsign and offers it for the log. It never saves anything. */
export default function VoiceFill({ socket, call, known, entry, inCallBox = false, myCall = "", onSuggest }: Props) {
  const [phase, setPhase] = useState<"idle" | "starting" | "recording" | "working">("idle");
  const [status, setStatus] = useState<VoiceFillStatus | null>(null);
  const [offer, setOffer] = useState<(Suggestion & { heard: string }) | null>(null);
  const [error, setError] = useState("");
  const recorder = useRef<Recorder | null>(null);
  const latest = useRef({ call, entry });
  latest.current = { call, entry };
  /** The callsign this button last put in the box, which it may therefore replace. */
  const filled = useRef("");

  const [listen, setListen] = useState(() => localStorage.getItem(LISTEN_KEY) === "on");
  const [listening, setListening] = useState(false);
  const macroOnAir = useMacroOnAir(socket);
  const mine = useRef(myCall);
  mine.current = myCall.trim().toUpperCase();
  const thinking = useRef(false);

  useEffect(() => {
    setOffer(null);
    setError("");
    filled.current = "";
  }, [entry]);

  useEffect(() => () => void recorder.current?.stop().catch(() => {}), []);

  // Progress is only asked for while a download is running.
  const downloading = !!status?.downloading;
  useEffect(() => {
    if (!socket || !downloading) return;
    const timer = setInterval(() => {
      void ask<VoiceFillStatus>(socket, "voice-fill:status").then(setStatus).catch(() => {});
    }, 2000);
    return () => clearInterval(timer);
  }, [socket, downloading]);

  /** Offers what was heard. `unasked` is a phrase picked up without a button press. */
  const transcribe = useCallback(async (pcm: Int16Array, unasked: boolean) => {
    if (!socket) return;
    const startedFor = latest.current.entry;
    const reply = await ask<Reply>(socket, "voice-fill:transcribe", pcm.buffer);
    if (latest.current.entry !== startedFor) return;
    if (!reply.ok) {
      setError(reply.error ?? "Could not read that");
      return;
    }
    const next = { call: reply.call ?? "", rst: reply.rst ?? "", heard: reply.heard ?? "" };
    if (unasked) {
      if (next.call === mine.current) next.call = "";
      if (!next.call && !next.rst) return; // ordinary talk
    }
    setError("");
    setOffer(next);
    const typed = latest.current.call.trim().toUpperCase();
    const mayFill = !typed || typed === filled.current;
    if (next.call && mayFill) filled.current = next.call;
    onSuggest({ call: mayFill ? next.call : "", rst: next.rst });
  }, [socket, onSuggest]);

  const finish = useCallback(async () => {
    const active = recorder.current;
    if (!active) return;
    recorder.current = null;
    setPhase("working");
    try {
      await transcribe(await active.stop(), false);
    } catch (e: any) {
      setError(e?.message ?? String(e));
    } finally {
      setPhase("idle");
    }
  }, [transcribe]);

  // Once a callsign has been typed there is nothing to listen for.
  const typedByHand = !!call.trim() && call.trim().toUpperCase() !== filled.current;
  const wantMic = listen && inCallBox && !typedByHand && !macroOnAir && phase === "idle";
  useEffect(() => {
    if (!socket || !wantMic) return;
    let closed = false;
    let close: (() => void) | undefined;
    void (async () => {
      try {
        const current = await ask<VoiceFillStatus>(socket, "voice-fill:status");
        if (closed) return;
        setStatus(current);
        if (!current.ready) return;
        const stop = await listenForSpeech(localStorage.getItem("local-audio-input"), {
          sampleRate: 16000,
          onStart: () => void ask(socket, "voice-fill:prepare").catch(() => {}),
          onPhrase: (pcm) => {
            if (thinking.current) return; // the model takes one phrase at a time
            thinking.current = true;
            void transcribe(pcm, true)
              .catch((e) => setError(e?.message ?? String(e)))
              .finally(() => { thinking.current = false; });
          },
        });
        if (closed) return stop();
        close = stop;
        setListening(true);
      } catch (e: any) {
        setError(micError(e));
      }
    })();
    return () => {
      closed = true;
      close?.();
      setListening(false);
    };
  }, [socket, wantMic, transcribe]);

  const begin = async () => {
    if (!socket) return;
    setError("");
    setOffer(null);
    setPhase("starting");
    try {
      const current = await ask<VoiceFillStatus>(socket, "voice-fill:status");
      setStatus(current);
      if (!current.ready) {
        setPhase("idle");
        return;
      }
      void ask(socket, "voice-fill:prepare").catch(() => {});
      recorder.current = await startRecording(
        localStorage.getItem("local-audio-input"),
        () => void finish(),
        { sampleRate: 16000, maxSeconds: MAX_SECONDS },
      );
      setPhase("recording");
    } catch (e: any) {
      setError(micError(e));
      setPhase("idle");
    }
  };

  const download = async () => {
    if (!socket) return;
    setStatus(await ask<VoiceFillStatus>(socket, "voice-fill:download"));
  };

  const typed = call.trim().toUpperCase();
  const other = offer?.call && offer.call !== typed ? offer.call : "";
  const near = typed && offer && !known.includes(typed) ? known.find((k) => nearlyMatches(typed, k)) : undefined;
  const use = (next: string) => {
    filled.current = next;
    onSuggest({ call: next, rst: "" });
  };

  return (
    <div className="space-y-1" data-testid="voice-fill">
      <button
        type="button"
        className={cn(button, "w-full flex items-center justify-center gap-1", phase === "recording" && "text-red-500 border-red-500")}
        data-testid="voice-fill-button"
        disabled={!socket || phase === "starting" || phase === "working"}
        onClick={() => void (phase === "recording" ? finish() : begin())}
      >
        {phase === "recording" ? <Square size={11} /> : <Mic size={11} />}
        {phase === "recording" ? "Stop" : phase === "working" ? "Listening back…" : "Say the callsign"}
      </button>
      <label className="flex items-center gap-1.5 text-[0.625rem] text-muted">
        <input
          type="checkbox"
          className="accent-emerald-500"
          data-testid="voice-fill-listen"
          checked={listen}
          onChange={(e) => {
            localStorage.setItem(LISTEN_KEY, e.target.checked ? "on" : "off");
            setListen(e.target.checked);
          }}
        />
        Listen while the cursor is in the callsign box
        {listening && <span className="ml-auto font-bold text-red-500" data-testid="voice-fill-listening">Listening</span>}
      </label>
      {status && !status.ready && (
        <p className="text-xs text-muted" data-testid="voice-fill-setup">
          {status.downloading ? (
            `Downloading the speech model… ${status.percent}%`
          ) : status.canDownload ? (
            <>
              This needs a {status.megabytes} MB speech model, once, over the internet.{" "}
              <button type="button" className={button} onClick={() => void download()}>Download</button>
            </>
          ) : (
            "An admin needs to download the speech model first."
          )}
          {status.error && <span className="block text-red-500">{status.error}</span>}
        </p>
      )}
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
      {offer && (
        <p className="text-xs text-amber-500" data-testid="voice-fill-heard">
          {offer.call ? "Check before logging. " : "No callsign picked out. "}
          Heard: “{offer.heard || "nothing"}”
          {other && (
            <button type="button" className={cn(button, "ml-1")} onClick={() => use(other)}>Use {other}</button>
          )}
          {near && (
            <button type="button" className={cn(button, "ml-1")} onClick={() => use(near)}>In your log: {near}</button>
          )}
        </p>
      )}
    </div>
  );
}
