import { useEffect, useState } from "react";
import type { Socket } from "socket.io-client";
import type { DxSpotInfo, DxSpotReply } from "../../server/dxSpot";

interface Props {
  socket: Socket | null;
  call: string;
  freqMhz: string;
  comment: string;
  inputClass: string;
  buttonClass: string;
}

/** Everything about the spot is shown and editable; only the Post button sends it. */
export default function SpotDxForm({ socket, call: startCall, freqMhz, comment: startComment, inputClass, buttonClass }: Props) {
  const [info, setInfo] = useState<DxSpotInfo | null>(null);
  const [call, setCall] = useState(startCall);
  const [freq, setFreq] = useState(freqMhz);
  const [comment, setComment] = useState(startComment);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [posted, setPosted] = useState(false);

  useEffect(() => {
    if (!socket) return;
    const load = () => socket.emit("dx-cluster:spot-info", null, (r: DxSpotInfo | { ok: false }) => r.ok && setInfo(r));
    socket.on("dx-cluster-status", load);
    load();
    return () => { socket.off("dx-cluster-status", load); };
  }, [socket]);

  const blocked = !info ? "Checking the DX Cluster…"
    : !info.as ? "Set your callsign as the DX Cluster login (DX spot settings) first."
    : !info.allowed ? `Only ${info.as} or an admin can spot under ${info.as}.`
    : !info.connected ? "The DX Cluster isn't connected. Enable it in DX spot settings."
    : "";
  const freqHz = Math.round(parseFloat(freq) * 1e6) || 0;

  const post = (e: React.FormEvent) => {
    e.preventDefault();
    if (!socket || blocked || busy || posted) return;
    setBusy(true);
    setMessage("");
    socket.timeout(10_000).emit("dx-cluster:spot", { call, freqHz, comment }, (error: unknown, reply: DxSpotReply) => {
      setBusy(false);
      if (error) return setMessage("No answer from the app. Check the DX list before trying again.");
      if (!reply.ok) return setMessage(reply.error);
      setPosted(true);
      setMessage(`Sent: ${reply.sent}. Look for it in the DX list to confirm the cluster took it.`);
    });
  };

  const field = (label: string, value: string, set: (v: string) => void, testId: string, maxLength?: number) => (
    <label className="flex flex-col gap-0.5">
      <span className="text-[0.5625rem] uppercase tracking-wider font-bold text-muted">{label}</span>
      <input className={inputClass} data-testid={testId} value={value} maxLength={maxLength}
        onChange={(e) => { set(e.target.value); setPosted(false); setMessage(""); }} />
    </label>
  );

  return (
    <form onSubmit={post} className="space-y-2" data-testid="spot-dx">
      {field("Their callsign", call, (v) => setCall(v.toUpperCase()), "spot-dx-call")}
      {field("Frequency (MHz)", freq, setFreq, "spot-dx-freq")}
      {field("Comment (mode, park…)", comment, setComment, "spot-dx-comment", 30)}
      {blocked && <p className="text-amber-500">{blocked}</p>}
      <button type="submit" className={buttonClass} data-testid="spot-dx-post" disabled={!!blocked || busy || posted || !call.trim() || !freqHz}>
        {info?.as ? `Post publicly as ${info.as}` : "Post spot"}
      </button>
      {message && <p role="status" className={posted ? "text-emerald-500" : "text-red-500"}>{message}</p>}
    </form>
  );
}
