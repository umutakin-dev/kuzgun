#!/bin/sh
# Builds a per-user macOS .pkg installer for the Kuzgun local TTS server (000078, 000082).
#
# Installs into ~/Library/Application Support/KuzgunServer with no admin
# password required, installs kuzgun-server, and offers "Start automatically
# at login" as an opt-out Customize choice (checked by default) alongside a
# double-clickable uninstall.command helper (000070).
#
# Usage (on macOS):
#   sh installers/macos/build-pkg.sh [version]

set -eu

VERSION="${1:-0.1.0}"
ROOT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)"
OUT_DIR="$ROOT_DIR/dist/installers"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

PAYLOAD="$WORK_DIR/payload/Library/Application Support/KuzgunServer"
CORE_SCRIPTS="$WORK_DIR/scripts-core"
AUTOSTART_SCRIPTS="$WORK_DIR/scripts-autostart"
mkdir -p "$PAYLOAD" "$CORE_SCRIPTS" "$AUTOSTART_SCRIPTS" "$OUT_DIR"

cp "$ROOT_DIR/scripts/install.sh" "$PAYLOAD/install.sh"
cp "$ROOT_DIR/installers/macos/uninstall.command" "$PAYLOAD/uninstall.command"
cp "$ROOT_DIR/installers/macos/scripts/postinstall" "$CORE_SCRIPTS/postinstall"
cp "$ROOT_DIR/installers/macos/scripts/autostart-postinstall" "$AUTOSTART_SCRIPTS/postinstall"
chmod 755 "$PAYLOAD/install.sh" "$PAYLOAD/uninstall.command" \
  "$CORE_SCRIPTS/postinstall" "$AUTOSTART_SCRIPTS/postinstall"

COMPONENT_PKG="$WORK_DIR/KuzgunServer-component.pkg"
pkgbuild \
  --root "$WORK_DIR/payload" \
  --scripts "$CORE_SCRIPTS" \
  --identifier "io.github.umutakin-dev.kuzgun-server" \
  --version "$VERSION" \
  --install-location "/" \
  "$COMPONENT_PKG"

AUTOSTART_PKG="$WORK_DIR/KuzgunServer-autostart.pkg"
pkgbuild \
  --nopayload \
  --scripts "$AUTOSTART_SCRIPTS" \
  --identifier "io.github.umutakin-dev.kuzgun-server.autostart" \
  --version "$VERSION" \
  "$AUTOSTART_PKG"

cat > "$WORK_DIR/distribution.xml" <<EOF
<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="2">
  <title>Kuzgun Local Server ${VERSION}</title>
  <options customize="allow" require-scripts="false" hostArchitectures="arm64,x86_64" />
  <domains enable_anywhere="false" enable_currentUserHome="true" enable_localSystem="false" />
  <choices-outline>
    <line choice="core" />
    <line choice="autostart" />
  </choices-outline>
  <choice id="core"
          title="Kuzgun Local Server"
          description="Installs uv and the local Kokoro TTS server CLI (kuzgun-server) into your home folder."
          start_selected="true"
          enabled="false">
    <pkg-ref id="io.github.umutakin-dev.kuzgun-server" />
  </choice>
  <choice id="autostart"
          title="Start automatically at login"
          description="Registers a per-user launchd agent so the server starts when you log in and starts it now. Uncheck to start the server manually with kuzgun-server."
          start_selected="true"
          enabled="true">
    <pkg-ref id="io.github.umutakin-dev.kuzgun-server.autostart" />
  </choice>
  <pkg-ref id="io.github.umutakin-dev.kuzgun-server" version="${VERSION}" onConclusion="none">KuzgunServer-component.pkg</pkg-ref>
  <pkg-ref id="io.github.umutakin-dev.kuzgun-server.autostart" version="${VERSION}" onConclusion="none">KuzgunServer-autostart.pkg</pkg-ref>
</installer-gui-script>
EOF

OUT_PKG="$OUT_DIR/KuzgunServer-${VERSION}.pkg"
productbuild \
  --distribution "$WORK_DIR/distribution.xml" \
  --package-path "$WORK_DIR" \
  "$OUT_PKG"

echo "Built $OUT_PKG"
