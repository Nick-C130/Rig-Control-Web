// The PTT key has to beat every other key handler and every text box. Its listeners are added when
// this module loads, before any component mounts, so they run first and can swallow the event.
type PttKeyHandler = (e: KeyboardEvent) => boolean;

let handler: PttKeyHandler | null = null;

if (typeof window !== "undefined") {
  for (const type of ["keydown", "keypress", "keyup"] as const) {
    window.addEventListener(type, e => {
      if (!handler?.(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, { capture: true });
  }
}

/** `next` returns true for events that belong to PTT. Returns a function that removes it. */
export function setPttKeyHandler(next: PttKeyHandler): () => void {
  handler = next;
  return () => { if (handler === next) handler = null; };
}
