#!/usr/bin/env bash
# Browser tests with short output, in a container with no sound card:
#   npm run e2e -- vfo-panel            one spec (any Playwright arguments work)
#   RCW_E2E_LOG=1 npm run e2e -- ...    keep the server's log lines
# Starts a private PipeWire session when none is running, and reuses the preinstalled Chromium.
set -euo pipefail
cd "$(dirname "$0")/.."

# Playwright wants one exact Chromium revision; cloud images ship another. Link the installed one.
if [ -d /opt/pw-browsers ]; then
  links=$(mktemp -d)
  for name in chromium chromium-headless-shell; do
    want=$(node -p "require('./node_modules/playwright-core/browsers.json').browsers.find(b => b.name === '$name').revision")
    dir=${name//-/_}
    have=$(ls -d /opt/pw-browsers/"$dir"-* | tail -1)
    ln -s "$have" "$links/$dir-$want"
  done
  export PLAYWRIGHT_BROWSERS_PATH=$links
fi

run() {
  node tests/e2e/reset-test-data.mjs
  if [ -n "${RCW_E2E_LOG:-}" ]; then
    npx playwright test --trace off "$@"
  else
    npx playwright test --trace off "$@" 2>&1 | { grep -vE '^\[WebServer\]|ALSA lib' || true; }
  fi
}

if wpctl status >/dev/null 2>&1; then
  run "$@"
  exit
fi

XDG_RUNTIME_DIR=$(mktemp -d)
export XDG_RUNTIME_DIR XDG_STATE_HOME="$XDG_RUNTIME_DIR/state" XDG_CONFIG_HOME="$XDG_RUNTIME_DIR/config"
# WirePlumber quits at once without systemd-logind, which containers lack.
mkdir -p "$XDG_CONFIG_HOME/wireplumber/bluetooth.lua.d"
printf '%s\n' 'bluez_monitor.properties["with-logind"] = false' \
  'bluez_midi_monitor.properties["with-logind"] = false' \
  >"$XDG_CONFIG_HOME/wireplumber/bluetooth.lua.d/80-no-logind.lua"

export -f run
exec dbus-run-session -- bash -c '
  set -euo pipefail
  pipewire >"$XDG_RUNTIME_DIR/pipewire.log" 2>&1 & p=$!
  sleep 1
  pipewire-pulse >"$XDG_RUNTIME_DIR/pulse.log" 2>&1 & q=$!
  wireplumber >"$XDG_RUNTIME_DIR/wireplumber.log" 2>&1 & w=$!
  sleep 2
  trap "kill $w $q $p 2>/dev/null || true" EXIT
  run "$@"
' _ "$@" 2> >(grep -v '^dbus-daemon' >&2)
