#!/bin/sh
# Builds a Linux x86_64 AppImage wrapping scripts/install.sh (000078).
#
# Requires appimagetool on PATH (or APPIMAGETOOL env var).
#
# Usage (on Linux):
#   sh installers/linux/build-appimage.sh [version]

set -eu

VERSION="${1:-0.1.0}"
ROOT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)"
OUT_DIR="$ROOT_DIR/dist/installers"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

APPDIR="$WORK_DIR/ReadAloudServer.AppDir"
mkdir -p "$APPDIR/usr/bin" "$OUT_DIR"

cp "$ROOT_DIR/installers/linux/AppRun" "$APPDIR/AppRun"
cp "$ROOT_DIR/scripts/install.sh" "$APPDIR/usr/bin/install.sh"
cp "$ROOT_DIR/installers/linux/read-aloud-server.desktop" "$APPDIR/read-aloud-server.desktop"
cp "$ROOT_DIR/extension/icons/icon128.png" "$APPDIR/read-aloud-server.png"
chmod 755 "$APPDIR/AppRun" "$APPDIR/usr/bin/install.sh"

TOOL="${APPIMAGETOOL:-appimagetool}"
if ! command -v "$TOOL" >/dev/null 2>&1 && [ ! -x "$TOOL" ]; then
  echo "Error: appimagetool not found. Set APPIMAGETOOL or put it on PATH." >&2
  exit 1
fi

OUT_APPIMAGE="$OUT_DIR/ReadAloudServer-${VERSION}-x86_64.AppImage"
ARCH=x86_64 APPIMAGE_EXTRACT_AND_RUN=1 "$TOOL" "$APPDIR" "$OUT_APPIMAGE"
chmod 755 "$OUT_APPIMAGE"
echo "Built $OUT_APPIMAGE"
