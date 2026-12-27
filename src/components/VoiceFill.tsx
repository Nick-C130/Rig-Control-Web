import { useCallback, useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import { Mic, Square } from "lucide-react";
import { cn } from "../utils";
import { startRecording, type Recorder } from "../utils/voiceRecord";
import { nearlyMatches } from "../../server/callsignParse";
import type { VoiceFillStatus } from "../../server/voiceFill";

const MAX_SECONDS = 10;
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
  onSuggest: (suggestion: Suggestion) => void;
}

function ask<T>(socket: Socket, event: string, data?: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    socket.timeout(60_000).emit(event, data, (error: unknown, reply: T) =>
      error ? reject(new Error("No answer from the app")) : resolve(reply));
  });
}

type Reply = { ok: boolean; error?: string; heard?: string; call?: string; rst?: string };

/** Records the operator saying a callsign and offers it for the log. It never saves anything. */
export default function VoiceFill({ socket, call, known, entry, onSuggest }: Props) {
  const [phase, setPhase] = useState<"idle" | "starting" | "recording" | "working">("idle");
  const [status, setStatus] = useState<VoiceFillStatus | null>(null);
  const [offer, setOffer] = useState<(Suggestion & { heard: string }) | null>(null);
  const [error, setError] = useState("");
  const recorder = useRef<Recorder | null>(null);
  const latest = useRef({ call, entry });
  latest.current = { call, entry };
  /** The callsign this button last put in the box, which it may therefore replace. */
  const filled = useRef("");

  useEffect(() => {
    setOffer(null);
    setError("");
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

  const finish = useCallback(async () => {
    const active = recorder.current;
    if (!active || !socket) return;
    recorder.current = null;
    setPhase("working");
    const startedFor = latest.current.entry;
    try {
      const pcm = await active.stop();
      const reply = await ask<Reply>(socket, "voice-fill:transcribe", pcm.buffer);
      if (latest.current.entry !== startedFor) return;
      if (!reply.ok) {
        setError(reply.error ?? "Could not read that");
        return;
      }
      const next = { call: reply.call ?? "", rst: reply.rst ?? "", heard: reply.heard ?? "" };
      setOffer(next);
      const typed = latest.current.call.trim().toUpperCase();
      const mayFill = !typed || typed === filled.current;
      if (next.call && mayFill) filled.current = next.call;
      onSuggest({ call: mayFill ? next.call : "", rst: next.rst });
    } catch (e: any) {
      setError(e?.message ?? String(e));
    } finally {
      setPhase("idle");
    }
  }, [socket, onSuggest]);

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
      setError(e?.name === "NotAllowedError" ? "The microphone is blocked for this app" : e?.message ?? String(e));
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
