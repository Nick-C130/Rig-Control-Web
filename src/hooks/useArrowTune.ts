import { useEffect, useRef } from "react";
import { VFO_STEPS } from "../constants";

/** Gap between tune commands: queued priority commands run newest first, so they mustn't pile up. */
const SEND_GAP_MS = 150;
/** Above the largest selectable step, up and down move this far. */
const TOP_STEP_HZ = 1_000_000;
/** Where the arrows already mean something: typing, sliders, lists and open dialogs. */
const OWN_ARROWS = "input, textarea, select, [contenteditable]:not([contenteditable=false])";
const DIALOG = '[role="dialog"], .fixed.inset-0';

/** How far one press moves: left and right by the selected step, up and down by the next one up. */
export function arrowDeltaHz(key: string, stepMHz: number): number {
  const step = Math.round(stepMHz * 1e6);
  const bigger = VFO_STEPS.map(s => Math.round(s * 1e6)).find(s => s > step) ?? TOP_STEP_HZ;
  switch (key) {
    case "ArrowLeft": return -step;
    case "ArrowRight": return step;
    case "ArrowUp": return bigger;
    case "ArrowDown": return -bigger;
    default: return 0;
  }
}

/** Tunes with the keyboard's arrow keys. `onMove` gets the distance in Hz. */
export function useArrowTune(enabled: boolean, stepMHz: number, onMove: (deltaHz: number) => void): void {
  const latest = useRef({ stepMHz, onMove });
  latest.current = { stepMHz, onMove };

  useEffect(() => {
    if (!enabled) return;
    let pending = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    // A held key repeats far faster than the radio can follow, so presses are added up.
    const flush = () => {
      timer = null;
      if (!pending) return;
      const delta = pending;
      pending = 0;
      latest.current.onMove(delta);
      timer = setTimeout(flush, SEND_GAP_MS);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const delta = arrowDeltaHz(e.key, latest.current.stepMHz);
      if (!delta) return;
      if ((e.target instanceof Element && e.target.closest(OWN_ARROWS)) || document.querySelector(DIALOG)) return;
      e.preventDefault(); // Otherwise the page scrolls.
      pending += delta;
      if (timer === null) flush();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (timer !== null) clearTimeout(timer);
    };
  }, [enabled]);
}
