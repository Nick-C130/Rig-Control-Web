import { useEffect, useRef, type RefObject } from "react";

/** Gap between tune commands: queued priority commands run newest first, so they mustn't pile up. */
const SEND_GAP_MS = 150;
/** Wheel travel that counts as a notch; trackpads add up to it from small moves. */
const NOTCH_PX = 50;

/** Scrolling over `ref` calls `onSteps` with how many tuning steps to move (up is positive). */
export function useWheelTune(ref: RefObject<HTMLElement | null>, enabled: boolean, onSteps: (steps: number) => void): void {
  const onStepsRef = useRef(onSteps);
  onStepsRef.current = onSteps;

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let travel = 0;
    let pending = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const flush = () => {
      timer = null;
      if (!pending) return;
      const steps = pending;
      pending = 0;
      onStepsRef.current(steps);
      timer = setTimeout(flush, SEND_GAP_MS);
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || !e.deltaY) return; // Ctrl+wheel stays browser zoom.
      e.preventDefault();
      travel += e.deltaMode === 0 ? e.deltaY : e.deltaY * NOTCH_PX;
      if (Math.abs(travel) < NOTCH_PX) return;
      pending -= Math.sign(travel);
      travel = 0;
      if (timer === null) flush();
    };

    // Not React's onWheel, which is passive and can't stop the page scrolling.
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      if (timer !== null) clearTimeout(timer);
    };
  }, [ref, enabled]);
}
