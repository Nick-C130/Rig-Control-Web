import { useState, useEffect, useRef, type Dispatch, type SetStateAction, type MutableRefObject } from "react";
import type { CwSettings, RigctldSettings } from "../types";
import { setPttKeyHandler } from "../utils/pttKeyGuard";

interface UsePttHotkeyOptions {
  connected: boolean;
  /** Signed in: until then the key types normally, so passwords can use it. */
  authenticated: boolean;
  /** A CW key is being chosen, so presses belong to that and must not transmit. */
  capturingCwKey: boolean;
  rigctldSettings: RigctldSettings;
  setRigctldSettings: Dispatch<SetStateAction<RigctldSettings>>;
  handleSetPTT: (state: boolean) => void;
  cwSettingsRef: MutableRefObject<CwSettings>;
}

const CW_BINDING_LABELS: Record<'ditKey' | 'dahKey' | 'straightKey', string> = {
  ditKey: "CW Dit",
  dahKey: "CW Dah",
  straightKey: "CW Straight Key",
};

export function usePttHotkey({
  connected,
  authenticated,
  capturingCwKey,
  rigctldSettings,
  setRigctldSettings,
  handleSetPTT,
  cwSettingsRef,
}: UsePttHotkeyOptions) {
  const [pttRebindActive, setPttRebindActive] = useState(false);
  const [pttRebindError, setPttRebindError] = useState<string | null>(null);
  const pttRebindErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pttPressedRef = useRef(false);

  // Choosing a new PTT key.
  useEffect(() => {
    if (!pttRebindActive) return;
    const isTypingTarget = (el: Element | null) => {
      if (!el) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement).isContentEditable;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(document.activeElement)) return;
      e.preventDefault();
      const cw = cwSettingsRef.current;
      const collision = (['ditKey', 'dahKey', 'straightKey'] as const).find(k => cw[k] === e.code);
      if (collision) {
        if (pttRebindErrorTimerRef.current) clearTimeout(pttRebindErrorTimerRef.current);
        setPttRebindError(`Already bound to ${CW_BINDING_LABELS[collision]}`);
        pttRebindErrorTimerRef.current = setTimeout(() => setPttRebindError(null), 1600);
        return;
      }
      setRigctldSettings(prev => ({ ...prev, pttKey: e.code }));
      setPttRebindActive(false);
      setPttRebindError(null);
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [pttRebindActive, cwSettingsRef, setRigctldSettings]);

  // Momentary PTT. The key works everywhere, text boxes included, and does nothing else.
  useEffect(() => {
    const key = rigctldSettings.pttKey;
    if (!authenticated || !key || pttRebindActive || capturingCwKey) return;

    const release = () => {
      if (!pttPressedRef.current) return;
      pttPressedRef.current = false;
      handleSetPTT(false);
    };

    const removeHandler = setPttKeyHandler(e => {
      if (e.code !== key) return false;
      if (e.type === 'keyup') release();
      else if (e.type === 'keydown' && !e.repeat) {
        // A fresh press while still keyed means the release was lost, so this press unkeys.
        if (pttPressedRef.current) release();
        else if (connected) {
          pttPressedRef.current = true;
          handleSetPTT(true);
        }
      }
      return true;
    });

    // Anything that can swallow the key release unkeys straight away.
    const onHidden = () => { if (document.visibilityState === 'hidden') release(); };
    window.addEventListener('blur', release);
    window.addEventListener('pagehide', release);
    window.addEventListener('contextmenu', release);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      removeHandler();
      window.removeEventListener('blur', release);
      window.removeEventListener('pagehide', release);
      window.removeEventListener('contextmenu', release);
      document.removeEventListener('visibilitychange', onHidden);
      release();
    };
  }, [rigctldSettings.pttKey, connected, authenticated, capturingCwKey, pttRebindActive, handleSetPTT]);

  return {
    pttRebindActive, setPttRebindActive,
    pttRebindError,
  };
}
