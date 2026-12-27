---
paths:
  - "server.ts"
  - "server/context.ts"
  - "src/hooks/use{RigControl,Audio,VideoStream,Rigctld}*"
---

# Socket.io configuration and event list

### Socket.io Configuration

Per-message deflate compression (`perMessageDeflate: false`) is explicitly disabled on the Socket.io server. The app sends high-frequency binary payloads (audio chunks every 20 ms, video frames continuously); compression would add CPU overhead and latency with negligible bandwidth benefit for already-encoded binary data.

`server.ts` exports `setElectronWindow(win)` and `shutdown()` for Electron lifecycle management. `setElectronWindow` passes the `BrowserWindow` reference so the server can send resize/IPC events; `shutdown()` performs graceful teardown (kills `rigctld`, closes naudiodon streams, closes the HTTPS server) when the Electron window closes. In standalone server mode, `SIGINT`/`SIGTERM` handlers cover the same teardown path.

### Socket.io Communication Patterns

**Client → Server (commands):**
- Rig control: `connect-rig`, `set-frequency`, `set-mode`, `set-ptt`, `set-func`, `set-level`, `set-split-vfo`, `vfo-op`, `send-raw`, `set-power` (`{ state: boolean }` — radio power on/off via `set_powerstat`)
- Process control: `start-rigctld`, `stop-rigctld`, `kill-existing-rigctld`, `test-rigctld`
- Inbound audio: `set-inbound-wanted` (boolean); a client that sends false is skipped, and nothing is encoded while no client wants audio
- Settings: `save-settings`, `toggle-auto-start`, `get-settings`
- Video: `control-video`, `update-video-settings`, `get-video-devices`
- Audio: `control-audio`, `update-audio-settings`, `audio-outbound`, `get-audio-devices`
- CW: `cw-paddle` (`{ dit, dah, straight, t }` — client-relative timestamps)
- Solar: `get-solar-data`
- Configurable controls: `set-watched-controls` — `{ funcs: string[], levels: string[] }`, the Controls/RF Levels items this client shows; the server polls only the union across clients
- Serial: `get-serial-ports` — requests a fresh server-side enumeration (see `server/serial.ts`)

**Server → Client (state):**
- `rig-status` — Polled every 2 s: frequency, mode, PTT, VFO state, meters
- `rig-connected` — Includes `{ vfoSupported, vfoReadable, splitSupported, powerSupported }` flags from capability probes (`rigConnectedPayload()` in `rigCaps.ts`)
- `rigctld-status`, `rigctld-log` — Process health and buffered log (last 100 lines)
- `audio-inbound` — PCM/Opus packets from radio to browser
- `settings-data` — Full settings object on connect or change
- `video-frame` — Encoded H.264 chunks relayed to remote clients
- `solar-data` — HF band conditions, VHF phenomena, SFI, SSN from hamqsl.com
- `spectrum-data` — Live spectrum frame (shared by both Hamlib UDP and FT4222 paths): `{ id, name, type, length, amplitudes, minLevel, maxLevel, centerFreq, span, lowFreq, highFreq, timestamp }`
- `yaesu-scope-status` — FT4222 reader process state: `{ running: boolean, error: string | null }`
- `serial-ports-list` — Result of a `get-serial-ports` request: `{ path: string; label: string }[]`
- `dx-cluster:spot-info` / `dx-cluster:spot` — client requests with an acknowledgement, to post a DX spot (`server/dxSpot.ts`)
- `dx-spots-backlog` — Buffered DX-cluster spots (`DxSpot[]`) replayed to a newly-connecting socket; `dx-spot` — one new parsed spot pushed live; `dx-cluster-status` — `{ connected: boolean, error: string | null }`
- `rig-extra-capabilities` — `{ funcs: string[], levels: Record<name, {min,max,step}>, ctcssTones: number[] }` (tenths of Hz), sent on capability probe and to late joiners; drives the configurable Controls/RF Levels items
- `debug-flags` — Mirrors server `--debug-*` flags as a `DebugFlags` object to browser clients
- Transmit audio level: `get-output-volume` / `set-output-volume` (0..1, software gain in `server/audio.ts`, no engine restart), answered by `output-volume`

- Band scan (`server/scan.ts`): client sends `scan:start` `{from, to, step, direction, threshold}`, `scan:stop`, `scan:get`; server sends `scan:state` `{direction, ended}`.
