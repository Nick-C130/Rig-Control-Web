import { useEffect, useState } from "react";
import { isParkRef } from "../../server/adif";

const CACHE_KEY = "park-locations";

function readCache(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

/**
 * The grid square of a POTA park, from api.pota.app. Answers are kept in localStorage, so a
 * park seen once still places on the map with no internet. "" while unknown.
 */
export function useParkLocation(ref: string): string {
  const park = ref.trim().toUpperCase();
  const [found, setFound] = useState<{ park: string; grid: string }>({ park: "", grid: "" });

  useEffect(() => {
    if (!isParkRef(park) || readCache()[park]) return;
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`https://api.pota.app/park/${encodeURIComponent(park)}`, { signal: abort.signal });
        const data = res.ok ? await res.json() : null;
        const grid = String(data?.grid6 || data?.grid4 || "").toUpperCase();
        if (!grid) return;
        localStorage.setItem(CACHE_KEY, JSON.stringify({ ...readCache(), [park]: grid }));
        setFound({ park, grid });
      } catch {
        // Offline: the map falls back to the callsign.
      }
    }, 500);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [park]);

  if (!isParkRef(park)) return "";
  return readCache()[park] ?? (found.park === park ? found.grid : "");
}
