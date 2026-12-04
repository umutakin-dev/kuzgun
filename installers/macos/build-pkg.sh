#!/bin/sh
# Builds a per-user macOS .pkg installer for the Read Aloud local TTS server (000078).
#
# Installs into ~/Library/Application Support/ReadAloudServer with no admin
# password required, runs scripts/install.sh in postinstall, and leaves a
# double-clickable uninstall.command helper alongside it.
#
# Usage (on macOS):
#   sh installers/macos/build-pkg.sh [version]

set -eu

VERSION="${1:-0.1.0}"
ROOT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)"
OUT_DIR="$ROOT_DIR/dist/installers"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

PAYLOAD="$WORK_DIR/payload/Library/Application Support/ReadAloudServer"
SCRIPTS="$WORK_DIR/scripts"
mkdir -p "$PAYLOAD" "$SCRIPTS" "$OUT_DIR"

cp "$ROOT_DIR/scripts/install.sh" "$PAYLOAD/install.sh"
cp "$ROOT_DIR/installers/macos/uninstall.command" "$PAYLOAD/uninstall.command"
cp "$ROOT_DIR/installers/macos/scripts/postinstall" "$SCRIPTS/postinstall"
chmod 755 "$PAYLOAD/install.sh" "$PAYLOAD/uninstall.command" "$SCRIPTS/postinstall"

COMPONENT_PKG="$WORK_DIR/ReadAloudServer-component.pkg"
pkgbuild \
  --root "$WORK_DIR/payload" \
  --scripts "$SCRIPTS" \
  --identifier "io.github.umutakin-dev.read-aloud-server" \
  --version "$VERSION" \
  --install-location "/" \
  "$COMPONENT_PKG"

cat > "$WORK_DIR/distribution.xml" <<EOF
<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="2">
  <title>Read Aloud Local Server ${VERSION}</title>
  <options customize="never" require-scripts="false" hostArchitectures="arm64,x86_64" />
  <domains enable_anywhere="false" enable_currentUserHome="true" enable_localSystem="false" />
  <choices-outline>
    <line choice="default">
      <line choice="io.github.umutakin-dev.read-aloud-server" />
    </line>
  </choices-outline>
  <choice id="default" />
  <choice id="io.github.umutakin-dev.read-aloud-server" visible="false">
    <pkg-ref id="io.github.umutakin-dev.read-aloud-server" />
  </choice>
  <pkg-ref id="io.github.umutakin-dev.read-aloud-server" version="${VERSION}" onConclusion="none">ReadAloudServer-component.pkg</pkg-ref>
</installer-gui-script>
EOF

OUT_PKG="$OUT_DIR/ReadAloudServer-${VERSION}.pkg"
productbuild \
  --distribution "$WORK_DIR/distribution.xml" \
  --package-path "$WORK_DIR" \
  "$OUT_PKG"

echo "Built $OUT_PKG"
