#!/usr/bin/env bash
set -euo pipefail
log="$(mktemp)"
flatpak run --user io.github.alok_psr.Recall//beta --port 8887 >"$log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; cat "$log"; rm -f "$log"' EXIT
for i in {1..45}; do
  kill -0 "$pid"
  if xwininfo -root -tree | grep -E '"Recall":'; then
    printf 'Installed Recall opened a GTK window.\n'
    exit 0
  fi
  sleep 1
done
printf 'Recall did not open a detectable window.\n' >&2
exit 1
