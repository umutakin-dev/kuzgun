#!/bin/sh
# One-line installer for the Read Aloud local Kokoro TTS server on macOS and Linux (000077).
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/umutakin-dev/read-aloud/main/scripts/install.sh | sh
#
# Options (pass after `sh -s --` when piped, or via READ_ALOUD_* env vars):
#   --all-languages   Include Japanese and Mandarin Chinese G2P packages
#   --cpu             Install the smaller CPU-only PyTorch wheel (skip CUDA)
#   --no-service      Install the CLI without registering the login service
#   --uninstall       Remove the login service and uninstall tts-server
#   --source <spec>   Override the package source (default: GitHub main)
#   -h, --help        Show this help

set -eu

DEFAULT_SOURCE="git+https://github.com/umutakin-dev/read-aloud#subdirectory=server"
SOURCE="${READ_ALOUD_SERVER_SOURCE:-$DEFAULT_SOURCE}"
ALL_LANGUAGES="${READ_ALOUD_ALL_LANGUAGES:-0}"
CPU_ONLY="${READ_ALOUD_CPU:-0}"
NO_SERVICE="${READ_ALOUD_NO_SERVICE:-0}"
UNINSTALL="${READ_ALOUD_UNINSTALL:-0}"
WAIT_SECONDS="${READ_ALOUD_WAIT_SECONDS:-15}"

usage() {
  cat <<'EOF'
Read Aloud local Kokoro TTS server installer (macOS / Linux)

Usage:
  install.sh [--all-languages] [--cpu] [--no-service] [--uninstall] [--source <spec>]

Options:
  --all-languages   Include Japanese and Mandarin Chinese G2P support
  --cpu             Use the smaller CPU-only PyTorch wheel instead of CUDA
  --no-service      Install the CLI without registering the start-at-login service
  --uninstall       Stop and remove the login service and uninstall tts-server
  --source <spec>   Package source passed to uv tool install
  -h, --help        Show this help
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --all-languages) ALL_LANGUAGES=1 ;;
    --cpu) CPU_ONLY=1 ;;
    --no-service) NO_SERVICE=1 ;;
    --uninstall) UNINSTALL=1 ;;
    --source)
      shift
      [ "$#" -gt 0 ] || { echo "Error: --source requires an argument" >&2; exit 2; }
      SOURCE="$1"
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
  shift
done

# Add uv's standard tool and binary locations so newly installed executables
# are reachable in the same shell without opening a new terminal.
add_path_if_missing() {
  dir="$1"
  case ":$PATH:" in
    *":$dir:"*) ;;
    *) PATH="$dir:$PATH" ;;
  esac
}

add_path_if_missing "$HOME/.local/bin"
add_path_if_missing "$HOME/.cargo/bin"
export PATH

find_uv() {
  if command -v uv >/dev/null 2>&1; then
    command -v uv
    return 0
  fi
  for candidate in "$HOME/.local/bin/uv" "$HOME/.cargo/bin/uv"; do
    if [ -x "$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

find_server_bin() {
  if command -v read-aloud-server >/dev/null 2>&1; then
    command -v read-aloud-server
    return 0
  fi
  for candidate in "$HOME/.local/bin/read-aloud-server" "$HOME/.cargo/bin/read-aloud-server"; do
    if [ -x "$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

ensure_uv() {
  if uv_bin="$(find_uv)"; then
    printf '%s\n' "$uv_bin"
    return 0
  fi

  echo "Installing uv (Python package and tool manager)..." >&2
  if [ -n "${READ_ALOUD_UV_INSTALL_CMD:-}" ]; then
    sh -c "$READ_ALOUD_UV_INSTALL_CMD"
  elif command -v curl >/dev/null 2>&1; then
    curl -LsSf https://astral.sh/uv/install.sh | sh
  elif command -v wget >/dev/null 2>&1; then
    wget -qO- https://astral.sh/uv/install.sh | sh
  else
    echo "Error: curl or wget is required to install uv." >&2
    exit 1
  fi

  add_path_if_missing "$HOME/.local/bin"
  add_path_if_missing "$HOME/.cargo/bin"
  export PATH

  if uv_bin="$(find_uv)"; then
    printf '%s\n' "$uv_bin"
    return 0
  fi
  echo "Error: uv was installed but could not be found on PATH. Open a new terminal and re-run." >&2
  exit 1
}

if [ "$UNINSTALL" = "1" ]; then
  if server_bin="$(find_server_bin)"; then
    echo "Removing login service..."
    "$server_bin" uninstall-service || true
  fi
  if uv_bin="$(find_uv)"; then
    echo "Uninstalling tts-server..."
    "$uv_bin" tool uninstall tts-server || true
  else
    echo "uv not found; nothing to uninstall."
  fi
  echo "Read Aloud local server removed."
  exit 0
fi

UV_BIN="$(ensure_uv)"

# Format the package spec cleanly for both git+ URLs and local paths.
PKG_SPEC="$SOURCE"
if [ "$ALL_LANGUAGES" = "1" ]; then
  case "$SOURCE" in
    git+*|http://*|https://*)
      PKG_SPEC="tts-server[all-languages] @ $SOURCE"
      ;;
    *)
      PKG_SPEC="${SOURCE}[all-languages]"
      ;;
  esac
fi

echo "Installing Read Aloud local Kokoro server..."
if [ "$CPU_ONLY" = "1" ]; then
  "$UV_BIN" tool install --upgrade --force --no-sources-package torch --torch-backend cpu "$PKG_SPEC"
else
  "$UV_BIN" tool install --upgrade --force "$PKG_SPEC"
fi

SERVER_BIN="$(find_server_bin || true)"
if [ -z "$SERVER_BIN" ]; then
  echo "Error: read-aloud-server was not found on PATH after installation." >&2
  echo "Ensure $HOME/.local/bin is on your PATH, then run: read-aloud-server install-service" >&2
  exit 1
fi

if [ "$NO_SERVICE" = "1" ]; then
  echo ""
  echo "Installed read-aloud-server at $SERVER_BIN."
  echo "Run it manually with: read-aloud-server"
  echo "Or register it at login with: read-aloud-server install-service"
  exit 0
fi

echo "Registering and starting the login service..."
"$SERVER_BIN" install-service

if [ "$WAIT_SECONDS" -gt 0 ] 2>/dev/null; then
  i=0
  while [ "$i" -lt "$WAIT_SECONDS" ]; do
    if "$SERVER_BIN" status >/dev/null 2>&1; then
      break
    fi
    i=$((i + 1))
    sleep 1
  done
fi

echo ""
"$SERVER_BIN" status || true
echo ""
echo "Done! Read Aloud in your browser will pick up the local Kokoro server automatically."
echo "The first sentence loads the Kokoro voice model once (takes a few seconds)."
echo "To remove later, run: read-aloud-server uninstall-service && uv tool uninstall tts-server"
