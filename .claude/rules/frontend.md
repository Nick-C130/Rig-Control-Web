---
paths:
  - "src/App.tsx"
  - "src/layouts/**"
  - "src/panels/**"
  - "src/components/**"
  - "src/modals/**"
  - "src/hooks/**"
---

# React composition, hooks, layouts, panels

### Key Files — Frontend

- **`src/App.tsx`** — Composition root; assembles hooks and renders `CompactLayout` or `PhoneLayout` based on viewport width (≥768 px → Compact). Contains the WSJTX bridge audio auto-setup effect (watches `bridgeConnected`, auto-detects virtual audio devices — Linux PipeWire devices by name or Windows VB-Audio virtual cables by label — auto-switches audio devices, deferred mic unmute).
- **`src/hooks/`** — All business logic:
  - `useRigControl` — Socket.io rig commands and state
  - `useAudio` — `getUserMedia`, AudioWorklet, WebCodecs Opus decode/encode, GainNode volume
  - `useVideoStream` — WebCodecs H.264 encode (Electron source) and decode (remote clients)
  - `useCWKeyer` — Paddle event emission, sidetone (`AudioContext` oscillator), keyer settings
  - `useCwDecoder` — GGMorse WASM lifecycle, decoded text buffer, pitch/WPM stats
  - `usePotaSpots` — Browser-side POTA/SOTA/WWFF polling, deduplication, filtering
  - `useDxSpots` — DX-cluster spot state fed by server-pushed Socket.io events (`dx-spots-backlog`/`dx-spot`/`dx-cluster-status`), not a browser poll — see DX Cluster Spotting below
  - `useRigctld` — `rigctld` process control and log streaming
  - `useSolarData` — Receives `solar-data` events from server; triggers client-side refresh
  - `useWsjtxBridge` — WebSocket connection to `wsjtx-bridge` helper; relays rig commands between WSJTX (via the helper) and the Socket.io server; forwards `rig-status` updates to the helper's cache
  - `useLayoutState` — Viewport breakpoint and layout-level state
  - `useUiScale` — Per-device UI scale (`ui-scale` in `localStorage`, 50-200% in 25% steps (clamped in `utils/uiScale.ts`, so values saved under the old 75-300% range are clamped), a stepper row in the header hamburger menu (`HeaderMenu`, shared by Compact and Phone since #132; the old compact slider popover was removed); not namespaced and not in `NAMESPACED_KEYS`, so preference resets leave it alone). Electron applies it as real Chromium zoom via the preload's `webFrame` bridge (skipped on a fresh load at 100% so the user's own Ctrl +/- zoom survives reloads; `electron/main.ts` also maps unshifted Ctrl+= / numpad Ctrl++ to zoom-in, since the default menu's `CommandOrControl+Plus` needs Shift); browsers use CSS `zoom` on `<html>`, with `index.css` dividing the scale back out of `min-h-screen`/`h-[100dvh]`/`max-h-[70vh]` because CSS zoom also multiplies viewport units; the Compact/Phone breakpoint compares the *effective* width: Electron's Chromium zoom already shrinks `innerWidth`, while the browser's CSS zoom does not, so `useLayoutState(uiScale)` divides by the scale on that path (`layoutWidth()` in `utils/uiScale.ts`). A "physical width" rule was tried and reverted: it left a 400 CSS px window in the cramped Compact layout
  - `usePanelState` — Per-panel collapse state
  - `useLayoutConfig` — Grid layout persistence to `localStorage`; `addPanel`, `removePanel`, `updateItemPositions`
- **`src/layouts/`** — `CompactLayout.tsx`, `PhoneLayout.tsx`, `PhoneStickyBar.tsx`. No Desktop layout (removed 2026-05-01).
- **`src/panels/`** — 15 panel components (each wrapped in `PanelChrome`): `VfoPanel`, `ControlsPanel`, `TabbedMeterPanel`, `RfLevelsPanel`, `ModeBwPanel`, `AudioFeedPanel`, `VideoFeedPanel`, `SpectrumHamlibPanel`, `SpectrumAudioPanel`, `SpotsPanel`, `SpotComboPanel`, `CwDecodePanel`, `CommandConsolePanel`, `MufMapPanel`, `SolarPanel`.
- **`src/modals/`** — `SettingsModal.tsx` (tabs: RIGCTLD / SPOTS / KEYER), `AudioSettingsModal.tsx`, `VideoSettingsModal.tsx`, `SpotSettingsModal.tsx`, `ComboSpotSettingsModal.tsx`.
- **`src/components/PanelChrome.tsx`** — Shared collapsible/expandable wrapper with title and header-action slots; used by all panels. `hideCollapse` prop suppresses the chevron entirely for body-less panels (e.g. `AudioFeedPanel`).
- **`src/components/EditToolbar.tsx`** — Fixed toolbar rendered during compact/phone layout edit mode. Cols/rows ± controls, Add Panel, Reset, and Done buttons. `showRowsControl` prop gates the size controls (phone view omits them).
- **`src/components/PanelPicker.tsx`** — Two-step modal for adding panels. Step 1 lists available panel types (already-placed panels greyed out). Step 2 (for panels with `PANEL_CONFIG_OPTIONS` entries, e.g. `mufmap`) shows a height slider and Full Width toggle before confirming.
### Panel System

All functional UI sections live in `src/panels/` as independent components, each wrapped in `PanelChrome` for consistent collapsible/expandable chrome with a title and optional header-action slot.

**Compact layout** uses a segment-based column renderer (`useLayoutConfig`): full-width panels (`w >= cols`) render as rows; per-column panels form `grid-cols-N` stacks that take only the vertical space their content needs. Layout mutations (drag, resize, add, remove, cols/rows) persist to `localStorage`. The `EditToolbar` and `PanelPicker` (two-step for configurable panels like `mufmap`) drive grid edits.

**Phone layout** renders panels sorted by `y`-value from `phoneLayout.items`. Edit mode shows ▲ ▼ × overlays for reordering. `PanelPicker` is restricted to `PHONE_PANEL_TYPES`.

## Power Use

The app is meant to run all day on a laptop battery, so nothing should wake the CPU or GPU when there is no new work.

- **No idle `requestAnimationFrame` loops.** `SpectrumHamlibPanel` draws only when `spectrum-data` arrives; `SpectrumAudioPanel` runs on a timer at about 15 frames a second ("Live") and checks twice a second when there is no audio.
- **Spectrum frames are capped at 10 a second** in all three sources (`server/spectrumThrottle.ts`), before decoding, parsing or FFT where possible.
- **Short timers stop when idle.** The browser CW keyer's 4 ms tick runs only while an element is being sent or a paddle is held.
- **AudioWorklet messages are batched** (`CaptureProcessor` posts 960 samples, not each 128-sample quantum).
- **No looping CSS animations** on anything that stays on screen; spinners for short operations are fine.
- Electron sets `force_low_power_gpu`.
