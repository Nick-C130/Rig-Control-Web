import { useCallback, useState } from "react";

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

/** JSON state kept in localStorage per callsign. `fallback` must be referentially stable. */
export function useStoredState<T>(callsign: string, name: string, fallback: T) {
  const key = callsign ? `${callsign.toUpperCase()}:${name}` : name;
  const [state, setState] = useState<{ key: string; value: T }>(() => ({ key, value: read(key, fallback) }));
  // The callsign arrives after the first render: re-read under the right key during render.
  if (state.key !== key) setState({ key, value: read(key, fallback) });
  const value = state.key === key ? state.value : read(key, fallback);

  const set = useCallback((next: T | ((prev: T) => T)) => {
    setState(prev => {
      const base = prev.key === key ? prev.value : read(key, fallback);
      const resolved = typeof next === "function" ? (next as (p: T) => T)(base) : next;
      localStorage.setItem(key, JSON.stringify(resolved));
      return { key, value: resolved };
    });
  }, [key, fallback]);

  return [value, set] as const;
}
