#!/usr/bin/env bash
# HAMBAK Android Local AI Launcher — v1.2.2
set -euo pipefail

BASE_DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG_FILE="$BASE_DIR/config.json"

if [ -f "$CONFIG_FILE" ]; then
  chmod 600 "$CONFIG_FILE" 2>/dev/null || true
fi

# Canonical layout: executable in bin/, shared libraries & CPU backends in lib/.
# Do NOT mix Termux $PREFIX/lib into pure-Bionic standalone llama.cpp LD_LIBRARY_PATH
# (ABI/libc++ conflicts cause hard dynamic-linker failures on Android 12–15).
LIB_PATHS="$BASE_DIR/lib:$BASE_DIR/bin"
if [ "${HAMBAK_ALLOW_TERMUX_LIBS:-0}" = "1" ] && [ -n "${PREFIX:-}" ] && [ -d "$PREFIX/lib" ]; then
  LIB_PATHS="$LIB_PATHS:$PREFIX/lib"
fi
export LD_LIBRARY_PATH="${LIB_PATHS}${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

if ls "$BASE_DIR/lib"/libggml-cpu-*.so >/dev/null 2>&1; then
  export GGML_BACKEND_PATH="$BASE_DIR/lib"
elif ls "$BASE_DIR/bin"/libggml-cpu-*.so >/dev/null 2>&1; then
  export GGML_BACKEND_PATH="$BASE_DIR/bin"
fi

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
