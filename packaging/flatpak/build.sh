#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
root="$PWD"
app_id=io.github.alok_psr.Recall
runtime=org.gnome.Platform//50
sdk=org.gnome.Sdk//50
remote=https://dl.flathub.org/repo/flathub.flatpakrepo
build="$root/.release/flatpak"
out="$root/.release/installers"
mkdir -p "$build" "$out"
stage="$(mktemp -d "$build/stage.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/inputs/backend" "$stage/inputs/recall-frontend" "$stage/inputs/wheels"
flatpak remote-add --user --if-not-exists flathub "$remote"
flatpak install --user -y --noninteractive --no-related flathub "$sdk" "$runtime"
python_version="$(flatpak run --user --command=python3 "$sdk" -c 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")')"

npm --prefix recall-frontend ci
npm --prefix recall-frontend run build
cp -a recall-frontend/dist "$stage/inputs/recall-frontend/"
# Stage only app source and dependency manifests. A developer database never enters the builder.
cp backend/*.py backend/requirements-{core,desktop}.txt "$stage/inputs/backend/"
for module in db models process_folder; do
  mkdir -p "$stage/inputs/backend/$module"
  cp backend/"$module"/*.py "$stage/inputs/backend/$module/"
done
cp packaging/flatpak/"$app_id".json "$stage/"
cp packaging/flatpak/{recall,"$app_id".desktop,"$app_id".metainfo.xml,"$app_id".svg} "$stage/inputs/"
# pywebview's pure-Python proxy-tools dependency is published as a source archive.
python3 -m pip wheel --no-deps --wheel-dir "$stage/inputs/wheels" proxy-tools==0.1.0
python3 -m pip download --find-links="$stage/inputs/wheels" --dest "$stage/inputs/wheels" --only-binary=:all: --implementation cp \
  --python-version "$python_version" --platform manylinux_2_28_x86_64 --platform manylinux2014_x86_64 \
  --platform manylinux_2_17_x86_64 --platform manylinux_2_34_x86_64 \
  -r "$stage/inputs/backend/requirements-desktop.txt"
flatpak-builder --user --disable-rofiles-fuse --force-clean --repo="$build/repo" \
  "$build/build-dir" "$stage/$app_id.json"
flatpak build-bundle --runtime-repo="$remote" "$build/repo" "$out/Recall-linux-x86_64.flatpak" "$app_id" beta
(cd "$out" && sha256sum Recall-linux-x86_64.flatpak > Recall-linux-x86_64.flatpak.sha256)
printf 'Built %s\n' "$out/Recall-linux-x86_64.flatpak"
