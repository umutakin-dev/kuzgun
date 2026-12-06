#!/bin/sh
# Double-clickable Finder helper to remove the Kuzgun local TTS server (000078, 000082).
set -eu

SUPPORT_DIR="$HOME/Library/Application Support/KuzgunServer"
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"

if [ -x "$SUPPORT_DIR/install.sh" ]; then
  "$SUPPORT_DIR/install.sh" --uninstall
else
  command -v kuzgun-server >/dev/null 2>&1 && kuzgun-server uninstall-service || true
  command -v uv >/dev/null 2>&1 && uv tool uninstall kuzgun-server || true
fi

rm -rf "$SUPPORT_DIR"
echo ""
echo "Kuzgun Local Server has been uninstalled."
echo "You can close this window."
