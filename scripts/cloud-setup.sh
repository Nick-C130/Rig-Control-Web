#!/usr/bin/env bash
# One-time setup for a fresh Ubuntu container (Claude cloud session): dependencies, the native
# modules tests need, and PipeWire for the audio browser tests. Safe to run again.
# Not for a developer machine or CI: use `npm ci` there.
set -euo pipefail
cd "$(dirname "$0")/.."
log=$(mktemp)
trap 'echo "setup failed:"; tail -20 "$log"' ERR

if ! command -v wireplumber >/dev/null; then
  { apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      pipewire pipewire-bin pipewire-pulse pipewire-alsa wireplumber dbus libpulse0; } >"$log" 2>&1
fi

# The postinstall step downloads Electron headers, which the cloud network blocks.
npm ci --ignore-scripts >"$log" 2>&1
npm rebuild naudiodon libopus-node esbuild >"$log" 2>&1
echo "setup done"
