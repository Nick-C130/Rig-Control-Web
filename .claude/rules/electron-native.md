---
paths:
  - "electron/**"
---

# Electron IPC, native modules, desktop integration

- **`electron/main.ts`** — Electron main process; spawns the Express server, manages `BrowserWindow`, grants camera/mic permissions. Calls `setElectronWindow(win)` and `shutdown()` exported from `server.ts` for lifecycle management.
- **`electron/preload.ts`** — Exposes `window.electron.resizeWindow(width, height)` via `contextBridge`.
### Native Modules

Native `.node` addons (`naudiodon`) and `.wasm` files (`libopus-node`, `ggmorse`) must be excluded from bundling. In Electron builds they are ASAR-unpacked via `asarUnpack` in `package.json`. In server code, native modules are loaded via dynamic `import()` to bypass esbuild.

### Electron IPC

- `nodeIntegration: false`, `contextIsolation: true` — renderer has no direct Node access.
- Preload exposes `window.electron.resizeWindow(width, height)`, `setZoomFactor` (UI scale, issue #123, via `webFrame`), `toggleFullscreen`/`isFullscreen`/`onFullscreenChange` (native window full screen, issue #135; the header menu's desktop-only "Full Screen" row, in sync with F11; `persistWindowState` skips full-screen bounds), plus `isElectron`, `onOutboundAudio` and `saveTextFile`.
- Camera/microphone permissions granted via `setPermissionRequestHandler`.
- `app.setName('RigControl Web')` sets the human-readable app name. `app.setDesktopFileName('rigcontrol-web.desktop')` (called on Linux before `whenReady()`, guarded with a runtime exists-check since it was not available in all Electron 41.x builds) sets the Wayland `xdg_toplevel app_id` and X11 `_GTK_APPLICATION_ID` so GNOME Shell can match the window to the correct `.desktop` file and show the right dock icon.
- Linux AppImage auto-installs GNOME desktop integration (icon + `.desktop` file) on first launch if not already present. The `.desktop` file uses `StartupWMClass=rigcontrol-web` and `Exec="<path>" --class=rigcontrol-web %U`; the `--class` flag forces Electron's `WM_CLASS` to `rigcontrol-web` so it matches `StartupWMClass` exactly (without it, Electron derives `WM_CLASS` from `app.getName()` as `"rigcontrol web"` — lowercase with a space — which does not match). The `--install` / `--uninstall` CLI flags provide explicit control; both exit before `app.whenReady()`.
- **GNOME dock icon on first direct launch**: When the AppImage is launched directly (not via the GNOME Activities menu), the dock icon will show as generic on that first run. This is a GNOME Shell limitation: it matches running windows to `.desktop` files at window-creation time using startup notification tokens, which are only issued when an app is launched through GNOME's own launcher infrastructure. The auto-install writes the correct `.desktop` file and icon before the window appears, so all subsequent launches from the Activities menu show the correct icon immediately.
