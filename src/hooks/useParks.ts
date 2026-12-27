import { useEffect, useState } from "react";
import type { Socket } from "socket.io-client";
import type { MapPark, Park, ParksState } from "../../server/parks";
import type { LogReply } from "./useLogbook";
import { isParkRef, parseParks } from "../../server/adif";

export type { MapPark, Park, ParksState };

type Request = (event: string, data?: unknown) => Promise<LogReply>;

/** What has been downloaded, kept current while a dialog or map is showing it. */
export function useParksState(socket: Socket | null, request: Request): ParksState | null {
  const [state, setState] = useState<ParksState | null>(null);
  useEffect(() => {
    if (!socket) return;
    let stale = false;
    const onState = (next: ParksState) => setState(next);
    socket.on("parks:state", onState);
    void request("parks:get-state").then((reply) => {
      if (!stale && reply.ok) setState(reply as unknown as ParksState);
    });
    return () => {
      stale = true;
      socket.off("parks:state", onState);
    };
  }, [socket, request]);
  return state;
}

/** The park a field holds, and while a name is being typed, the parks it could mean. */
export function useParkSuggestions(value: string, grid: string, request: Request): { park: Park | null; matches: Park[] } {
  const [result, setResult] = useState<{ value: string; park: Park | null; matches: Park[] }>({ value: "", park: null, matches: [] });
  const text = value.trim();

  useEffect(() => {
    // A second reference being typed after the first, or a reference not finished yet.
    const ref = parseParks(text)[0] ?? "";
    const known = isParkRef(ref);
    if (!known && (text.length < 3 || /^[A-Z0-9]{1,3}-\d{0,3}$/i.test(text))) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const reply = known
        ? await request("parks:lookup", { ref })
        : await request("parks:search", { query: text, grid });
      if (stale || !reply.ok) return;
      setResult({ value: text, park: reply.park ?? null, matches: reply.parks ?? [] });
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [text, grid, request]);

  return result.value === text ? result : { park: null, matches: [] };
}
