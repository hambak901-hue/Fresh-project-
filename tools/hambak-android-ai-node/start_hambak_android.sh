#!/usr/bin/env bash
# HAMBAK Android Local AI Launcher — v1.2.0
set -euo pipefail

BASE_DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG_FILE="$BASE_DIR/config.json"

if [ -f "$CONFIG_FILE" ]; then
  chmod 600 "$CONFIG_FILE" 2>/dev/null || true
fi

# Prepend sibling lib/ & Termux lib/ so dynamically linked llama-server builds load cleanly
LIB_PATHS="$BASE_DIR/lib:$BASE_DIR/bin"
if [ -n "${PREFIX:-}" ] && [ -d "$PREFIX/lib" ]; then
  LIB_PATHS="$LIB_PATHS:$PREFIX/lib"
fi
export LD_LIBRARY_PATH="${LIB_PATHS}${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

cleanup() {
  if command -v termux-wake-unlock >/dev/null 2>&1; then
    termux-wake-unlock >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT INT TERM

if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock >/dev/null 2>&1 || true
fi

cd "$BASE_DIR"
exec python3 "$BASE_DIR/hambak_android_node.py" run "$@"
