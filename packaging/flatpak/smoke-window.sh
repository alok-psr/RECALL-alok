#!/usr/bin/env bash
set -euo pipefail
app_id=io.github.alok_psr.Recall
exports="${XDG_DATA_HOME:-$HOME/.local/share}/flatpak/exports/share"
desktop="$exports/applications/$app_id.desktop"
test -r "$desktop"
grep -q '^Name=Recall$' "$desktop"
grep -q '^Exec=.*flatpak run .*io.github.alok_psr.Recall' "$desktop"
export XDG_DATA_DIRS="$exports:${XDG_DATA_DIRS:-/usr/local/share:/usr/share}"
log="$(mktemp)"
trap 'flatpak kill "$app_id" >/dev/null 2>&1 || true; cat "$log"; rm -f "$log"' EXIT
gtk-launch "$app_id" >"$log" 2>&1
for i in {1..45}; do
  if xwininfo -root -tree | grep -E '"Recall":'; then
    # Let asynchronous startup finish before checking for the denied portal.
    sleep 2
    if grep -F 'This call is not available inside the sandbox' "$log"; then
      printf 'Recall still emitted the startup portal error.\n' >&2
      exit 1
    fi
    printf 'Exported Recall launcher opened a GTK window.\n'
    exit 0
  fi
  sleep 1
done
printf 'Recall did not open a detectable window from its exported launcher.\n' >&2
exit 1
