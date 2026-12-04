#!/bin/sh
# Double-clickable Finder helper to remove the Read Aloud local TTS server (000078).
set -eu

SUPPORT_DIR="$HOME/Library/Application Support/ReadAloudServer"
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"

if [ -x "$SUPPORT_DIR/install.sh" ]; then
  "$SUPPORT_DIR/install.sh" --uninstall
else
  command -v read-aloud-server >/dev/null 2>&1 && read-aloud-server uninstall-service || true
  command -v uv >/dev/null 2>&1 && uv tool uninstall tts-server || true
fi

rm -rf "$SUPPORT_DIR"
echo ""
echo "Read Aloud Local Server has been uninstalled."
echo "You can close this window."
