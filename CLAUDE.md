# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Global Rules

- Don't search the web on your own. If you think a search is needed, ask the senior developer thread ("Senior review of new code"): it decides whether the search is worth it and how much effort to spend. If there is no such thread, or you are it, make that call yourself.
- Don't invent or assume, and don't be a pleaser. Be honest and factual.
- Look at the whole plan from top to bottom. Leave no stone unturned.
- Every change Nick would notice adds a plain-words line to `CHANGELOG.md`, under today's date at the top. The app shows that file under **What's new**.
- Ask clarifying questions if you aren't 100% sure how to do something. Do not make assumptions.

- Never key the transmitter or change the state of a connected radio (PTT, tune, CW, frequency, mode, power) unless Nick asks for it. Test against the Dummy rig and fixtures.

## Project Overview

RigControl Web (`v1.0.0`) is a full-stack web + Electron desktop application for controlling amateur radio equipment via Hamlib's `rigctld`. It provides a real-time dashboard with frequency/mode/meter display, bidirectional Opus audio, browser-native H.264 video streaming, POTA/SOTA/WWFF spot integration, a CW iambic keyer, a GGMorse-based CW decoder, Hamlib UDP and FT-710 (FT4222 USB-SPI) spectrum scopes, solar/propagation data, a user-configurable panel grid layout, JWT-based user authentication with an admin panel, radio power on/off control (`set_powerstat`) with auto-reconnect, and a WSJTX rig-control/audio bridge for remote digital-mode operation. All transport runs over HTTPS (self-signed EC P-256 certificate, auto-generated at startup).

## Commands

```bash
# Development
npm run dev              # Start Express + Socket.io backend (tsx server.ts)
npm start                # Start the backend standalone (node server.ts) — no Electron; this is the headless entry point, see the wiki's Headless Deployment page
npm run build            # Build Vite frontend to dist/
npm run lint             # TypeScript type-check (tsc --noEmit)
npm run test             # Run Vitest unit tests (hardware-independent)
npm run test:watch       # Vitest in watch mode
npm run test:ui          # Vitest interactive UI
npm run test:e2e         # Run Playwright e2e tests against a Dummy rigctld + synthetic UDP (hardware-independent)
npm run test:e2e:ui      # Playwright interactive UI, for debugging e2e tests
npm run test:e2e:live-spots  # Pre-release ONLY: polls the REAL POTA/SOTA/WWFF APIs (tests/e2e/spots-live.spec.ts); every other e2e run mocks them
npm run test:hardware    # Run Playwright e2e tests requiring a real, USB-connected FT-710 (manual/local only, never CI)
npm run clean            # Remove dist/, dist-electron/, build/
npm run build:cw-helper      # Compile cw-key-helper.c for the current platform (scripts/build-cw-helper.mjs)
npm run build:ft4222-reader  # Compile ft4222-scope-reader.c for the current platform (scripts/build-ft4222-reader.mjs)
npm run build:rigctld-win-cross  # Cross-compile bin/windows/rigctld.exe from Linux via mingw64 (scripts/build-rigctld-win-cross.mjs) — for iterating on Windows-side rigctld fixes without a full CI run; see script header for one-time Fedora setup

# Electron
npm run electron:dev     # Run as Electron desktop app in dev mode
npm run build:electron   # Bundle electron/main.ts and electron/preload.ts via esbuild
npm run electron:build   # Full Electron production build (frontend + electron + package)
```

There is no hot-reload for `server.ts` or any module under `server/` — restart manually after backend changes.

## Testing essentials

- Every change in behaviour ships with a test. Read [tests/README.md](tests/README.md) first.
- Every spec under `tests/e2e/` imports `test`/`expect` from `../fixtures/test.ts`, never `@playwright/test` (it mocks the live spot feeds).
- e2e runs must never touch a real running instance or radio: they use their own port and `RCW_DATA_DIR`, with `workers: 1`.
- While working, run only the tests for what you changed. Run the full suite once, before merging.

```bash
bash scripts/cloud-setup.sh       # once per fresh cloud container (deps + audio; plain `npm ci` fails there); re-run after new dependencies
npm run test:changed              # unit tests affected by your changes since origin/main
npm test -- server/scan           # unit tests whose path matches
npm run e2e -- vfo-panel          # one browser spec, short output, simulated sound card
npm run e2e                       # the full browser suite (about 6 minutes), before merging
npm run lint
```

`npm run e2e` needs no radio or sound card: a Dummy rigctld plays the rig and a PipeWire loopback plays the audio interface. For a bug seen on a real radio, ask Nick for Settings > Diagnostics > Save.

## Where things are

Search here first; don't read `server/rigComm.ts`, `src/App.tsx` or the layouts whole (1,000+ lines each). Unit tests sit next to their file.

| Area | Server (`server/`) | Browser (`src/`) |
| :- | :- | :- |
| Rig polling and CAT commands | `rigComm`, `rigctld`, `rigCaps`, `serial`, `ptt` | `hooks/useRigControl`, `useRigctld`; `panels/VfoPanel`, `ModeBwPanel`, `ControlsPanel`, `RfLevelsPanel` |
| Audio, voice keyer, rear audio | `audio`, `audioAutostart`, `voiceKeyer`, `rearAudio` | `hooks/useAudio`, `useTxMonitor`; `panels/AudioFeedPanel`, `SpectrumAudioPanel` |
| CW | `cw`, `cwText` | `hooks/useCWKeyer`, `useCwDecoder` |
| Operating screen (bands, macros, scan, presets) | `bandpicker/`, `scan`, `presets` | `components/operating/`, `hooks/useTxMacros`, `usePresets` |
| Spots, parks, DX, PSK Reporter | `sotaSpots`, `dxCluster`, `parks`, `pskReporter` | `hooks/usePotaSpots`, `useDxSpots`; `panels/Spot*`; `components/ParkMap`, `ContactMap` |
| Logbook and callsign entry | `logbook`, `adif`, `wavelog`, `callsignParse`, `voiceFill` | `panels/LogbookPanel`, `hooks/useLogbook`, `components/VoiceFill` |
| Propagation and solar | `solar` | `utils/voacap/`, `forecast`, `coverage`, `propagation`; `panels/PropagationPanel`, `SolarPanel`, `MufMapPanel` |
| Spectrum scope | `spectrum`, `iqScope`, `yaesuScope`, `fft` | `panels/SpectrumHamlibPanel`, `hooks/useSpectrum` |
| Login, settings, diagnostics | `auth`, `settings`, `diagnostics`, `vlog` | `modals/` |
| Shared state and wiring | `context` (+ `server.ts`) | `App.tsx`, `layouts/CompactLayout`, `PhoneLayout` |

## Architecture

### Process Model

```
Browser / Electron Renderer
      ↕ Socket.io (WSS — HTTPS)
Express + Socket.io Server  (server.ts orchestrator + server/ modules)
      ↕ TCP socket         ↕ child_process.spawn   ↕ naudiodon (native)   ↕ child_process.spawn   ↕ child_process.spawn
   rigctld (Hamlib)         (unused — FFmpeg        libopus-node            cw-key-helper (C binary) ft4222-scope-reader (C binary)
      ↕ Serial/USB           removed from all        (Opus codec)            DTR/RTS serial line      ↕ libft4222 (dlopen)
   Radio Hardware            paths)                                                                   FT4222H USB-SPI chip
                                                                                                      ↕ SPI
                                                                                                   FT-710 DSP
```


Backend: `server.ts` orchestrates the modules in `server/`; `ServerContext` (`server/context.ts`) is the shared state. Frontend: `src/App.tsx` composes the hooks in `src/hooks/` with the layouts and panels.

- `radios.json` is read-only; do not modify it. `settings.json` is auto-created and gitignored.
- The Electron app serves the built `dist/`, so run `npm run build` after frontend changes.

## Power Use

The app is meant to run all day on a laptop battery, so nothing should wake the CPU or GPU when there is no new work.

- **No idle `requestAnimationFrame` loops.** `SpectrumHamlibPanel` draws only when `spectrum-data` arrives; `SpectrumAudioPanel` runs on a timer at about 15 frames a second ("Live") and checks twice a second when there is no audio.
- **Spectrum frames are capped at 10 a second** in all three sources (`server/spectrumThrottle.ts`), before decoding, parsing or FFT where possible.
- **Short timers stop when idle.** The browser CW keyer's 4 ms tick runs only while an element is being sent or a paddle is held.
- **AudioWorklet messages are batched** (`CaptureProcessor` posts 960 samples, not each 128-sample quantum).
- **No looping CSS animations** on anything that stays on screen; spinners for short operations are fine.
- Electron sets `force_low_power_gpu`.
- **Inbound audio uses 40 ms Opus packets** (`INBOUND_FRAME_SAMPLES`), with capture `framesPerBuffer` matching it and playback at 960. The browser's receive `AudioContext` uses `latencyHint: 'playback'`. Both trade some delay for fewer wake-ups.
- **Video and the Spectrum Scope are off by default:** both panels start collapsed, and the camera never starts on its own (`videoAutoStart` is still saved by the server but no client acts on it).
- **Where the floor is** (Linux only, headless Chromium, PulseAudio null sink, percent of one core, browser + server, about ±0.8 between runs): listening costs 9.6% and joined but muted 5.8% (16% listening before this work). A minimal page plus Node server doing the same audio job costs about 8.7%: capture 1.6, encode 0.6, socket 3.1, decode 0.5, browser output 1.6, server silent playback 1.1. Ten times less than 16% is 1.6%, which capture alone uses. Capture, encode, decode and output come to 3.3-4.3% before any socket cost, so this audio path cannot do better than about 5x while listening. What is left to cut when muted is roughly capture, output, silent playback and the open mic.

## Topic files

Claude Code loads each file when you read or edit a file it covers. Read it yourself before planning work in that area, or if you edit files by shell command. Put new detail in the matching topic file, not here.

| File | Covers |
| :- | :- |
| `.claude/rules/testing.md` | Testing layers, fixtures and e2e gotchas |
| `.claude/rules/release.md` | Pre-release checklist, packaging, Docker, installers, CI |
| `.claude/rules/server-core.md` | Server orchestration, auth, settings, HTTPS, update check, logging |
| `.claude/rules/socket-events.md` | Socket.io configuration and event list |
| `.claude/rules/rig-control.md` | rigctld, rig commands, capabilities, serial ports, power, CM108 PTT |
| `.claude/rules/audio-video.md` | Backend audio, video pipeline, FT8 decoder |
| `.claude/rules/cw.md` | CW keyer, key helper, CW decoder |
| `.claude/rules/spectrum.md` | Spectrum scope sources (Hamlib UDP, FT-710, audio I/Q) |
| `.claude/rules/spots-propagation.md` | POTA/SOTA/WWFF/DX spots, solar data, MUF map |
| `.claude/rules/frontend.md` | React composition, hooks, layouts, panels |
| `.claude/rules/electron-native.md` | Electron IPC, native modules, desktop integration |
| `.claude/rules/wsjtx.md` | WSJT-X bridge |
