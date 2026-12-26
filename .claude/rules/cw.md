---
paths:
  - "server/cw*.ts"
  - "cw-key-helper.*"
  - "src/hooks/useCW*"
  - "src/hooks/useCw*"
  - "src/ggmorseDecoder.ts"
  - "src/panels/CwDecodePanel*"
  - "wasm/**"
---

# CW keyer, key helper, CW decoder

- **`server/cw.ts`** — Server-side iambic state machine (A/B/straight); drives DTR/RTS via the `cw-key-helper` C binary subprocess; 5 s stuck-key watchdog.
- **`cw-key-helper.c`** — C source for the CW keyer serial line helper. Compiled to `bin/linux/cw-key-helper`, `bin/mac/cw-key-helper`, and `bin/windows/cw-key-helper.exe` per platform. Spawned by `server/cw.ts` (`openKeyerPort`) to drive DTR or RTS. Opens the port with `O_RDWR | O_NOCTTY | O_NONBLOCK`, configures raw termios (no flow control, `HUPCL` cleared), deasserts the line before printing `OPEN_OK`, then reads `0`/`1` from stdin and toggles the line via `TIOCMBIS`/`TIOCMBIC` (POSIX) or `EscapeCommFunction` (Windows). Replaces the Python/`pyserial` approach; the Node.js `serialport` package asserts DTR before JS can run on Linux with CP210x adapters, causing stuck-key failures. Run `npm run build:cw-helper` to compile for the local platform in dev.
- **`cw-key-helper.py`** — Original Python/`pyserial` helper. **Superseded by `cw-key-helper.c`**; retained for reference only. No longer bundled or spawned.
### CW Keyer

Server-side iambic state machine (A/B/straight) in `server/cw.ts`. Client sends `cw-paddle { dit, dah, straight, t }` events where `t` is ms since socket connect (computed via `performance.now() - cwConnectTimeRef`) to decouple element timing from network jitter. Keying output via DTR or RTS through the `cw-key-helper` C binary subprocess (`bin/<platform>/cw-key-helper[.exe]`); `rigctld-ptt` mode also supported. 5 s stuck-key watchdog. Client-side sidetone (`AudioContext` oscillator, routed via `setSinkId`) provides zero-latency local feedback gated on `localAudioReady`. Phone view shows dit/dah touch paddle buttons when rig is in a CW mode and the keyer is enabled.

The C binary is compiled from `cw-key-helper.c` and placed in the platform `bin/` directory. `getCwHelperPath()` in `server/cw.ts` resolves the path using the same pattern as `getRigctldPath()` in `server/rigctld.ts`. In CI (`build.yml`), the binary is compiled before `npm run electron:build` on each platform runner so it is always bundled in the AppImage/DEB/RPM/DMG/NSIS installer. `bin/**/*` is in `asarUnpack`, so the binary is accessible at runtime outside the ASAR archive.

### CW Decoder

GGMorse library compiled to WASM (`public/ggmorse.js` / `public/ggmorse.wasm`) via Emscripten. `GGMorseDecoder` class (`src/ggmorseDecoder.ts`) loads WASM lazily on first enable and exposes `processSamples(Float32Array)` and `reset()`. Fed raw F32 PCM from the inbound audio path after WebCodecs decoding — runs even when the speaker is muted. Decoded characters stream into a 2000-char rolling buffer; pitch (Hz) and WPM stats shown alongside. Toggle in the KEYER settings tab.

- **CW keying via DTR/RTS on Windows when rigctld shares the same serial port:** On Windows, `CreateFile` on a COM port is exclusive by default (share mode 0). When `rigctld` holds the radio's USB serial port for CI-V, `cw-key-helper` cannot open the same port and fails with `ERROR_ACCESS_DENIED` (error 5). This affects radios like the IC-7300 that expose a single USB virtual COM port for both CI-V and hardware CW keying. **Workaround:** use a separate USB-to-serial adapter wired to the radio's key jack, or install a virtual COM port pair driver (e.g. com0com) and configure `rigctld` to use the virtual port so the real port is free for `cw-key-helper`. On Linux and macOS, Hamlib does not set `TIOCEXCL`, so the port can be shared between `rigctld` and `cw-key-helper` without this issue (see separate note about baud-rate interference in `cw-key-helper.c`).
- **IC-7300 single-USB-port CW keying:** The IC-7300's `USB Keying (CW)` and `USB Send` radio menu settings cannot be set to the same line. For CW keying via DTR, set `USB Keying (CW) = DTR` and `USB Send` to any other value (e.g. RTS or OFF). The `rigctld-ptt` CW keying method only toggles PTT per element; it does not assert the radio's CW key input and will not produce a CW tone on the IC-7300.
