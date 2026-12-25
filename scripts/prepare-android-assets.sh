#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_MAIN="$ROOT_DIR/android/app/src/main"
ASSETS_DIR="$ANDROID_MAIN/assets"
JNILIBS_DIR="$ANDROID_MAIN/jniLibs"
CACHE_DIR="${XELTRHA_ASSET_CACHE:-$ROOT_DIR/.android-cache}"

PROOT_RELEASE="2026.11.26-2"
PROOT_BASE="https://github.com/sorsama/dsh-mobile-runtime/releases/download/$PROOT_RELEASE"
ALPINE_VER="3.25.0"
ALPINE_BASE="https://dl-cdn.alpinelinux.org/alpine/latest-stable/releases"

mkdir -p "$ASSETS_DIR" "$JNILIBS_DIR/arm64-v8a" "$JNILIBS_DIR/x86_64" "$CACHE_DIR"
mkdir -p "$ANDROID_MAIN/res/mipmap-xxxhdpi" "$ANDROID_MAIN/res/mipmap-xxhdpi"

fetch_verified() {
  local url="$1"
  local dest="$2"
  local expected_sha="$3"
  if [ -f "$dest" ] && [ "$(sha256sum "$dest" | awk '{print $1}')" = "$expected_sha" ]; then
    return 0
  fi
  echo "[assets] Downloading $(basename "$dest")..."
  curl -fsSL "$url" -o "$dest.tmp"
  local actual_sha
  actual_sha="$(sha256sum "$dest.tmp" | awk '{print $1}')"
  if [ -n "$expected_sha" ] && [ "$actual_sha" != "$expected_sha" ]; then
    rm -f "$dest.tmp"
    echo "[assets] SHA-256 mismatch for $(basename "$dest"): expected $expected_sha, got $actual_sha" >&2
    exit 1
  fi
  mv "$dest.tmp" "$dest"
}

echo "[assets] Fetching PRoot Android binaries ($PROOT_RELEASE)..."
fetch_verified "$PROOT_BASE/android-arm64-v8a-libproot.so" \
  "$JNILIBS_DIR/arm64-v8a/libproot.so" \
  "829063030a5aee9cbfaf144fe4f5411fbf7dfa00b193ab0dd4d27d154cb5a2bc"
fetch_verified "$PROOT_BASE/android-arm64-v8a-libproot-loader.so" \
  "$JNILIBS_DIR/arm64-v8a/libproot-loader.so" \
  "2ab748a4c576d8befaccba9de1f92179659106d2c77105c1286d33f358143298"

SUMS="$(curl -fsSL "$PROOT_BASE/SHA256SUMS.txt")"
X64_PROOT_SHA="$(echo "$SUMS" | awk '/android-x86_64-libproot\.so$/ {print $1}')"
X64_LOADER_SHA="$(echo "$SUMS" | awk '/android-x86_64-libproot-loader\.so$/ {print $1}')"
fetch_verified "$PROOT_BASE/android-x86_64-libproot.so" \
  "$JNILIBS_DIR/x86_64/libproot.so" "$X64_PROOT_SHA"
fetch_verified "$PROOT_BASE/android-x86_64-libproot-loader.so" \
  "$JNILIBS_DIR/x86_64/libproot-loader.so" "$X64_LOADER_SHA"

echo "[assets] Fetching Alpine Linux minirootfs ($ALPINE_VER)..."
fetch_verified "$ALPINE_BASE/aarch64/alpine-minirootfs-$ALPINE_VER-aarch64.tar.gz" \
  "$ASSETS_DIR/alpine-aarch64.tgz.bin" \
  "d5b86450b26f7c28fd3a9384615e5b7054d1fb16addcabd8444478598dfb7672"

X64_ALPINE_SHA="$(curl -fsSL "$ALPINE_BASE/x86_64/alpine-minirootfs-$ALPINE_VER-x86_64.tar.gz.sha256" | awk '{print $1}')"
fetch_verified "$ALPINE_BASE/x86_64/alpine-minirootfs-$ALPINE_VER-x86_64.tar.gz" \
  "$ASSETS_DIR/alpine-x86_64.tgz.bin" "$X64_ALPINE_SHA"

echo "[assets] Copying launcher icons..."
cp "$ROOT_DIR/public/icon-192.png" "$ANDROID_MAIN/res/mipmap-xxxhdpi/ic_launcher.png"
cp "$ROOT_DIR/public/icon-192.png" "$ANDROID_MAIN/res/mipmap-xxhdpi/ic_launcher.png"

echo "[assets] Packaging Xeltrha Panel runtime bundle (panel.tgz.bin)..."
STAGE_DIR="$CACHE_DIR/panel-stage"
rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR"

cp -r "$ROOT_DIR/dist-web" "$STAGE_DIR/dist-web"
cp -r "$ROOT_DIR/dist-server" "$STAGE_DIR/dist-server"
cp -r "$ROOT_DIR/eggs" "$STAGE_DIR/eggs"
cp "$ROOT_DIR/package.json" "$STAGE_DIR/package.json"
cp "$ROOT_DIR/package-lock.json" "$STAGE_DIR/package-lock.json"

# Install ONLY runtime dependencies required by dist-server (all pure JS, zero Electron/Vite dev deps).
(
  cd "$STAGE_DIR"
  npm ci --omit=dev --ignore-scripts --no-audit --no-fund
  rm -rf node_modules/@fontsource* node_modules/react* node_modules/lucide-react
)

rm -f "$ASSETS_DIR/alpine-aarch64.tar.gz" "$ASSETS_DIR/alpine-x86_64.tar.gz" "$ASSETS_DIR/panel.tar.gz"
tar -czf "$ASSETS_DIR/panel.tgz.bin" -C "$STAGE_DIR" dist-web dist-server eggs package.json node_modules
rm -rf "$STAGE_DIR"

echo "[assets] Done! Asset sizes:"
ls -lh "$ASSETS_DIR" "$JNILIBS_DIR/arm64-v8a" "$JNILIBS_DIR/x86_64"
