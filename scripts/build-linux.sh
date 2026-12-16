#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "$(uname -s)" != "Linux" ]]; then
  echo "Linux packages must be built on Linux." >&2
  exit 1
fi

case "${1:-$(uname -m)}" in
  x86_64|amd64|x86_64-unknown-linux-gnu)
    target=x86_64-unknown-linux-gnu
    arch=amd64
    ;;
  *)
    echo "Unsupported Linux architecture: ${1:-unknown}" >&2
    exit 1
    ;;
esac

syncthing_version="v2.1.7"
version=$(node -p "require('./frontend/package.json').version")
mkdir -p src-tauri/binaries src-tauri/binaries/.cache
asset="syncthing-linux-${arch}-${syncthing_version}.tar.gz"
syncthing_bin="src-tauri/binaries/syncthing-${target}"
cached_archive="src-tauri/binaries/.cache/${asset}"
checksums_file="src-tauri/binaries/.cache/sha256sum.txt.asc"

syncthing_ok() {
  [[ -x "$syncthing_bin" ]] || return 1
  "$syncthing_bin" --version 2>/dev/null | head -n 1 | grep -q 'v2\.1\.7'
}

if syncthing_ok; then
  echo "Using existing verified Syncthing ${syncthing_version} at ${syncthing_bin}"
else
  if [[ ! -f "$checksums_file" ]]; then
    curl --fail --location --retry 3 \
      "https://github.com/syncthing/syncthing/releases/download/${syncthing_version}/sha256sum.txt.asc" \
      -o "$checksums_file"
  fi
  expected_hash="$(awk -v name="$asset" '$2 == name { print $1; exit }' "$checksums_file")"
  if [[ -z "$expected_hash" ]]; then
    echo "Could not resolve SHA-256 checksum for ${asset}" >&2
    exit 1
  fi
  if [[ ! -f "$cached_archive" ]] || ! echo "${expected_hash}  ${cached_archive}" | sha256sum -c - >/dev/null 2>&1; then
    rm -f "$cached_archive"
    curl --fail --location --retry 3 \
      "https://github.com/syncthing/syncthing/releases/download/${syncthing_version}/${asset}" \
      -o "$cached_archive"
    echo "${expected_hash}  ${cached_archive}" | sha256sum -c -
  fi
  scratch="$(mktemp -d)"
  trap 'rm -rf "$scratch"' EXIT
  tar -xzf "$cached_archive" -C "$scratch"
  cp "${scratch}/syncthing-linux-${arch}-${syncthing_version}/syncthing" "$syncthing_bin"
  chmod +x "$syncthing_bin"
fi

# 1. Build Go backend
(
  cd backend
  CGO_ENABLED=0 GOOS=linux GOARCH="$arch" go build -trimpath '-ldflags=-s -w' \
    -o "../src-tauri/binaries/session-atlas-backend-${target}" .
)

# 2. Build frontend web assets
if [[ "${SKIP_NPM_CI:-0}" == "1" && -d frontend/node_modules ]]; then
  (cd frontend && npm run build)
else
  (cd frontend && npm ci && npm run build)
fi

# 3. Build Tauri Linux packages (.deb / .AppImage)
rustup target add "$target"
NO_STRIP=true npm --prefix frontend exec -- tauri build \
  --target "$target" --config src-tauri/tauri.linux.conf.json

# 4. Collect clean release artifacts + portable tarball + SHA-256 checksums
release_dir="release"
mkdir -p "$release_dir"
artifacts=()

target_release="src-tauri/target/${target}/release"
deb_file="$(find "${target_release}/bundle/deb" -maxdepth 1 -name '*.deb' -print -quit 2>/dev/null || true)"
if [[ -n "$deb_file" && -f "$deb_file" ]]; then
  cp "$deb_file" "${release_dir}/SessionAtlas-v${version}-Linux-${arch}.deb"
  artifacts+=("SessionAtlas-v${version}-Linux-${arch}.deb")
fi

appimage_file="$(find "${target_release}/bundle/appimage" -maxdepth 1 -name '*.AppImage' -print -quit 2>/dev/null || true)"
if [[ -n "$appimage_file" && -f "$appimage_file" ]]; then
  cp "$appimage_file" "${release_dir}/SessionAtlas-v${version}-Linux-${arch}.AppImage"
  chmod +x "${release_dir}/SessionAtlas-v${version}-Linux-${arch}.AppImage"
  artifacts+=("SessionAtlas-v${version}-Linux-${arch}.AppImage")
fi

# Assemble clean portable tarball (never including runtime state)
portable_tmp="$(mktemp -d)"
stage_dir="${portable_tmp}/SessionAtlas-v${version}-Linux-${arch}"
mkdir -p "${stage_dir}/licenses/syncthing"
cp "${target_release}/session-atlas" "${stage_dir}/session-atlas"
cp "src-tauri/binaries/session-atlas-backend-${target}" "${stage_dir}/session-atlas-backend"
cp "src-tauri/binaries/syncthing-${target}" "${stage_dir}/syncthing"
cp README.md "${stage_dir}/README.md"
cp -R third-party/syncthing/* "${stage_dir}/licenses/syncthing/"
cp -R third-party/icons "${stage_dir}/licenses/"
chmod +x "${stage_dir}/session-atlas" "${stage_dir}/session-atlas-backend" "${stage_dir}/syncthing"
tar -czf "${release_dir}/SessionAtlas-v${version}-Linux-${arch}-portable.tar.gz" -C "$portable_tmp" "SessionAtlas-v${version}-Linux-${arch}"
rm -rf "$portable_tmp"
artifacts+=("SessionAtlas-v${version}-Linux-${arch}-portable.tar.gz")

(
  cd "$release_dir"
  sha256sum "${artifacts[@]}" > "SessionAtlas-v${version}-Linux-${arch}.sha256"
)
echo "Built Linux artifacts: ${artifacts[*]}"
