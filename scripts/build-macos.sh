#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "macOS app bundles must be built on a Mac." >&2
  exit 1
fi
case "${1:-$(uname -m)}" in
  arm64|aarch64-apple-darwin) target=aarch64-apple-darwin; arch=arm64; checksum=2df075b463231a307c91da657157beaed06383a941ba7ea04d33d536e3c4af38 ;;
  x86_64|x86_64-apple-darwin) target=x86_64-apple-darwin; arch=amd64; checksum=b8be90176d0f24daebae7b5aaddac52ebfae395df6d99f5e0e54656db00868cb ;;
  *) echo "Unsupported architecture: ${1:-unknown}" >&2; exit 1 ;;
esac

version=$(node -p "require('./frontend/package.json').version")
mkdir -p src-tauri/binaries
asset="syncthing-macos-${arch}-v2.1.7.zip"
syncthing_bin="src-tauri/binaries/syncthing-${target}"
cache_dir="src-tauri/binaries/.cache"
mkdir -p "$cache_dir"
cached_archive="$cache_dir/$asset"

syncthing_ok() {
  [[ -x "$syncthing_bin" ]] || return 1
  "$syncthing_bin" --version 2>/dev/null | head -n 1 | grep -q 'v2\.1\.7'
}

if syncthing_ok; then
  echo "Using existing verified Syncthing v2.1.7 at $syncthing_bin"
else
  if [[ -f "$cached_archive" ]] && echo "$checksum  $cached_archive" | shasum -a 256 -c - >/dev/null 2>&1; then
    echo "Using cached Syncthing archive $cached_archive"
  else
    rm -f "$cached_archive"
    curl --fail --location --retry 3 "https://github.com/syncthing/syncthing/releases/download/v2.1.7/${asset}" -o "$cached_archive"
    echo "$checksum  $cached_archive" | shasum -a 256 -c -
  fi
  scratch=$(mktemp -d)
  trap 'rm -rf "$scratch"' EXIT
  unzip -q "$cached_archive" -d "$scratch/engine"
  cp "$scratch/engine/syncthing-macos-${arch}-v2.1.7/syncthing" "$syncthing_bin"
  chmod +x "$syncthing_bin"
fi
(
  cd backend
  CGO_ENABLED=0 GOOS=darwin GOARCH="$arch" go build -trimpath '-ldflags=-s -w' \
    -o "../src-tauri/binaries/session-atlas-backend-${target}" .
)
rustup target add "$target"
if [[ "${SKIP_NPM_CI:-0}" == "1" && -d frontend/node_modules ]]; then
  (cd frontend && npm run build)
else
  (cd frontend && npm ci && npm run build)
fi
npm --prefix frontend exec -- tauri build \
  --target "$target" --config src-tauri/tauri.macos.conf.json

app="src-tauri/target/${target}/release/bundle/macos/SessionAtlas.app"
/usr/bin/codesign --verify --deep --strict "$app"
[[ -x "$app/Contents/MacOS/session-atlas-backend" ]]
[[ -x "$app/Contents/MacOS/syncthing" ]]
mkdir -p release
/usr/bin/ditto -c -k --sequesterRsrc --keepParent "$app" "release/SessionAtlas-v${version}-macOS-${arch}.app.zip"
for image in "src-tauri/target/${target}/release/bundle/dmg/"*.dmg; do
  [[ -f "$image" ]] && cp "$image" "release/SessionAtlas-v${version}-macOS-${arch}.dmg"
done
(cd release && shasum -a 256 "SessionAtlas-v${version}-macOS-${arch}.app.zip" "SessionAtlas-v${version}-macOS-${arch}.dmg" > "SessionAtlas-v${version}-macOS-${arch}.sha256")
echo "Built release/SessionAtlas-v${version}-macOS-${arch}.dmg"
