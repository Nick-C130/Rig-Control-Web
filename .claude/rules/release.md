---
paths:
  - "Dockerfile"
  - "docker-compose.yml"
  - "DOCKERHUB.md"
  - ".github/**"
  - "scripts/**"
  - "buildResources/**"
---

# Pre-release checklist, packaging, Docker, installers, CI

### Pre-release Checklist

Run all of these before tagging a release:

1. **Automated test suite**: `npm run lint && npm run test && npm run test:e2e` — `.github/workflows/test.yml` runs lint and unit tests on every PR and push to `main`, and all three on release tags (signal only, not a hard gate; see that file's header comment). `npm run test:e2e` mocks the POTA/SOTA/WWFF feeds, so for a release also run **`npm run test:e2e:live-spots` once, last**: the only test that polls the real APIs (repeating it risks a WWFF 429).
2. **FT4222 hardware test** (if an FT-710 is available): `npm run test:hardware`, radio connected via USB, nothing else using the device concurrently.
3. **Linux Package Smoke Test**: verifies DEB/RPM packages install cleanly and all shared libraries resolve on the minimum supported distros (Ubuntu 24.04, Fedora 39):

   ```bash
   bash scripts/test-linux-packages.sh                          # build + test (slow, ~3 min)
   bash scripts/test-linux-packages.sh path/*.deb path/*.rpm    # test pre-built packages (fast)
   ```

   Requires `podman`. The script installs the DEB in an Ubuntu 24.04 container and the RPM in a Fedora 39 container, then checks: package install succeeds, `.desktop` file and icon are placed correctly, and `ldd` finds all shared libraries for every bundled binary (rigctld, cw-key-helper, ft4222-scope-reader, naudiodon/libportaudio, libopus-node, Electron).

4. **Headless Docker Image Smoke Test**: verifies the headless deployment image (`./Dockerfile`) starts, serves HTTPS, and resolves shared libraries against the same glibc-2.39 floor:

   ```bash
   bash scripts/test-headless-docker.sh                # build from the current tree + test (slow)
   bash scripts/test-headless-docker.sh IMAGE:TAG       # test a pre-built/pulled image (fast)
   PLATFORM=linux/arm64 bash scripts/test-headless-docker.sh IMAGE:TAG   # the other arch under QEMU (slow)
   ```

   The image is multi-arch (`linux/amd64` + `linux/arm64`). By default the script tests the host's own arch; CI (`docker-publish.yml`) runs it natively on both an amd64 and an `ubuntu-24.04-arm` runner. A from-source arm64 build also needs `HAMLIB_RCW_TOKEN` in the environment (the Dockerfile's `helpers-arm64` stage compiles the four `bin/linux` helpers from source, using it as a BuildKit secret to clone the private hamlib-RCW fork; amd64 reuses the committed binaries).

   Requires `docker` or `podman` (auto-detected; prefers `docker` if both are present — override with `CONTAINER_ENGINE=docker|podman`). Root-daemon Docker and podman both fully verified (real device passthrough included, on a real Fedora 44 host); rootless podman has a documented device-access limitation — see the wiki's [Headless Deployment](https://github.com/jbdubbs/Rig-Control-Web/wiki/Headless-Deployment) page's Troubleshooting section, which covers the full headless deployment guide (Docker Compose, `docker run`, and systemd — x64 and arm64/Raspberry Pi; the Docker image is multi-arch as of 1.5.2, previously amd64-only per the maintainer's comment on the now-closed issue #23).

   **If this host has real ALSA hardware** (`/dev/snd` + an `audio` group — true of essentially any machine with a sound card, not just a dedicated radio controller), the same script also runs an audio device-enumeration check under the exact `--device`/`security_opt` flags `docker-compose.yml` ships — the regression test for [issue #55](https://github.com/jbdubbs/Rig-Control-Web/issues/55) (Docker/Podman mask `/proc/asound` by default, which broke `naudiodon`'s ALSA card enumeration even with `/dev/snd` correctly passed through). Auto-skipped, not failed, if neither is present. This can't be a GitHub-hosted CI gate: hosted runners can't `modprobe snd-dummy`/`snd-aloop` to fake a card even for this check alone — a long-standing, unresolved upstream limitation (`actions/runner-images#8295`) — so like `npm run test:hardware`, this stays manual/local only. The script's `/proc/asound` visibility check is the authoritative regression test for the masking bug specifically. Separately, `naudiodon.getDevices()` returning **0 devices while `/proc/asound` lists cards** fails the run (the silent form of the issue #55 enumeration bug); an exception or missing list is only a WARN. Under `PLATFORM=` emulation of a foreign arch that zero-device case is a WARN instead, because QEMU user-mode can't translate ALSA's `/dev/snd` ioctls (a stock Debian `aplay -l` lists cards natively but "no soundcards found" emulated), so audio enumeration for an emulated arch is unverified and needs a real machine of that arch.

   A second, related `naudiodon`/PortAudio robustness gap in this same area — **fixed** as of `naudiodon-gcc15` v2.5.0 (`package.json`'s `naudiodon` pin) — used to make `getDevices()`/`getHostAPIs()` throw and return zero devices at all if *any single host API* failed to initialize, not just a bad device. Live field diagnosis of a real deployment (a headless Docker container bind-mounting only `/dev/snd`, no PulseAudio/PipeWire runtime socket) traced this to PortAudio's own `InitializeHostApis()` (`src/common/pa_front.c`): the PulseAudio host API this fork's build added alongside ALSA (for PipeWire routing convenience) fails hard when it can't reach a socket, and that one failure aborted ALSA too — even though ALSA's own per-device handling (`pa_linux_alsa.c`'s `FillInDevInfo`/`GropeDevice`) already gracefully skips a device it can't probe and always has. Patched upstream PortAudio so a failing host API is skipped instead of aborting every other one; see `naudiodon-gcc15`'s `patches/portaudio/README.md` for the full writeup. Applied to the Linux x64 binary only — armhf/Windows/macOS builds of that fork still carry the old behavior until next rebuilt. The arm64 `libportaudio.so.2` is unpatched too but isn't exposed to this bug: it was built ALSA-only (no `libpulse` dependency, no PulseAudio host API), so there is no failing host API to abort ALSA, which is why the arm64 Docker image isn't blocked on it.

5. **Headless x64 Bare-Metal Tarball Smoke Test**: verifies the prebuilt headless bare-metal tarball (`scripts/build-headless-x64.sh` — see [issue #57](https://github.com/jbdubbs/Rig-Control-Web/issues/57)) extracts and runs on a fresh Ubuntu 24.04 host with no compiler/build tools, and resolves shared libraries against the same glibc-2.39 floor:

   ```bash
   bash scripts/test-headless-x64.sh                         # build the tarball + test (slow)
   bash scripts/test-headless-x64.sh path/*.tar.gz            # test a pre-built tarball (fast)
   ```

   Requires `docker` or `podman` (auto-detected, same override as item 4). Unlike the Docker image test, this one extracts into a throwaway container standing in for a bare-metal target host, then checks: `node server.ts` boots and serves HTTPS with no `npm ci`/compile step, `ldd` finds all shared libraries for every bundled binary and native addon, and the bundled `rigctld` responds against Hamlib's Dummy backend. A similar tarball exists for arm64 (item 6), also a supported release artifact as of 1.5.0 (built natively on GitHub's `ubuntu-24.04-arm` runner by `release-headless.yml`).

6. **Headless arm64 Bare-Metal Tarball Smoke Test** (issue #54): same idea as item 5, but for the arm64 tarball (`scripts/build-headless-arm64.sh`, `scripts/Containerfile.arm64-builder`), extracting into an **emulated arm64 `debian:12`** container (QEMU user-mode, `podman run --arch=arm64` — matches `Containerfile.arm64-builder`'s own base/floor, the actual documented target: Raspberry Pi OS Bookworm/Debian 13) rather than `ubuntu:24.04`:

   ```bash
   bash scripts/test-headless-arm64.sh                        # build the tarball + test (slow — QEMU emulation)
   bash scripts/test-headless-arm64.sh path/*.tar.gz           # test a pre-built tarball (still slow)
   ```

   Podman only (same `--arch` vs `--platform` reason as `build-headless-arm64.sh`), and requires `qemu-user-static` (see that script's header for one-time host setup). Debian 12 predates the 64-bit `time_t` package-renaming transition, so this test installs the plain (non-`t64`-suffixed) runtime library names, unlike item 5's Ubuntu 24.04 names.

`.github/workflows/docker-publish.yml` (triggered on `v*` tag push, manual dispatch, or `workflow_call` from `release-headless-only.yml`) builds each arch (amd64, arm64) on its own native runner, pushes it by digest, smoke-tests that digest with `test-headless-docker.sh`, and only then merges both into one multi-arch `jbdubbs/rigcontrol-web` manifest tagged `latest` + the version, so a broken arch can never end up behind `latest`. A manual dispatch from a branch publishes only `test-<short sha>`, never `latest`. It then syncs `DOCKERHUB.md` to the Docker Hub repo page's description via `peter-evans/dockerhub-description` (release publishes only). `release-headless-only.yml` must keep calling this workflow rather than building the image itself, or it would replace the multi-arch `latest` with a single-arch one. **`DOCKERHUB.md`'s "Latest release" line must be updated by hand as part of cutting each release** — it doesn't auto-generate from the GitHub Release body.

### Linux Packages (DEB / RPM)

Linux builds produce AppImage, `.deb`, and `.rpm` targets (configured in `package.json` `build.linux.target`). The `deb` and `rpm` config blocks declare full dependency lists — **electron-builder replaces (not merges) defaults when custom `depends` is specified**, so both Electron's standard deps and app-specific deps (ALSA, PulseAudio, libusb, readline) are listed explicitly. The CI workflow (`build.yml`) installs the `rpm` package on the Ubuntu runner to provide `rpmbuild` for RPM generation. Desktop integration (`.desktop` file, icons) is handled automatically by electron-builder for DEB/RPM — the AppImage-specific `autoInstallDesktopIntegration()` code is guarded by `process.env.APPIMAGE` and does not fire for native packages. See the wiki's [Linux DEB & RPM Packages](https://github.com/jbdubbs/Rig-Control-Web/wiki/Linux-Packages) page for supported distros, dependencies, and installation instructions.

### Windows Installer (NSIS)

The Windows target uses a custom NSIS include script (`buildResources/installer.nsh`, referenced via `nsis.include` in `package.json`) that defines three electron-builder hook macros:

- **`customFinishPage`** — Custom finish page with both a "Launch" checkbox and an "Open documentation (GitHub Wiki)" checkbox.
- **`customInit`** — Migrates FT4222 DLLs (`ftd2xx.dll`, `LibFT4222-64.dll`) from the old install directory (`$INSTDIR`) to `%APPDATA%\RigControl Web\` (Electron's userData directory) before the installer wipes the old directory during an upgrade. Only copies files that exist in `$INSTDIR` and don't already exist in the target. This ensures FT-710 spectrum scope users don't have to re-copy the DLLs after every update.
- **`customInstall`** — Adds two inbound Windows Defender Firewall rules post-install: TCP 3000 for the HTTPS web server (scoped to the app executable) and UDP 4531 for the CI-V spectrum scope multicast from `rigctld` (not app-scoped, since `netsh program=` filtering is unreliable for multicast UDP). 4531 is the default `multicast_data_port`; users who change the port in Spectrum settings must adjust the rule manually. Existing rules are skipped; per-user installs trigger a single UAC prompt covering both.
- **`customUnInstall`** — Presents two optional Yes/No prompts (both skipped during a silent uninstall via `${IfNot} ${Silent}`):
  1. **"Remove the Windows firewall rules that were added for RigControl Web (inbound TCP 3000 and UDP 4531)?"** — defaults to **Yes** (`MB_DEFBUTTON1`); deletes both rules (directly when elevated, otherwise via a `runas` UAC prompt).
  2. **"Also delete RigControl Web user data (saved settings and login accounts)?"** — defaults to **No** (`MB_DEFBUTTON2`); choosing Yes runs `RMDir /r "$APPDATA\RigControl Web"`, deleting Electron's userData directory (`settings.json`, `users.json`, `auth.json`, `audit.json`). This is the supported way to reset login accounts/settings on reinstall — the unconditional `deleteAppDataOnUninstall` electron-builder flag is deliberately **not** used, since the data folder otherwise survives a normal uninstall/reinstall.

- **TODO: move Windows CI runner off `windows-2022` to a VS2026-based image.** GitHub began migrating `windows-latest`/`windows-2025` to Windows Server 2025 + Visual Studio 2026 on 2026-06-08, which broke `npm ci` in `.github/workflows/build.yml` — the npm-bundled `node-gyp` 11.x cannot detect VS2026 and fails rebuilding `naudiodon`'s native module (`gyp ERR! find VS unknown version "undefined"`). Pinned the Windows job to `windows-2022` (supported for ~3 more years) as a stopgap. To move back to a current image: bump to `npm@>=11.6.3` / `node-gyp@>=12.1.0` (adds VS2026 detection — see nodejs/node-gyp#3282), confirm `naudiodon` and `libopus-node` still rebuild cleanly under the new node-gyp major version on Windows, then switch `windows-2022` back to `windows-latest` in `build.yml`.
