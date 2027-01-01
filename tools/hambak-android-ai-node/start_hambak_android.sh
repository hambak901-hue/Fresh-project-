#!/usr/bin/env bash
# HAMBAK Android Local AI Launcher & Persistent Supervised Lifecycle Manager — v1.2.2
set -euo pipefail

BASE_DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG_FILE="$BASE_DIR/config.json"
LOG_DIR="$BASE_DIR/logs"
LOG_FILE="$LOG_DIR/node.log"

mkdir -p "$LOG_DIR"
if [ -f "$CONFIG_FILE" ]; then
  chmod 600 "$CONFIG_FILE" 2>/dev/null || true
fi

# Canonical upstream b13870 layout: executable, core .so libs & CPU backends co-located in bin/.
LIB_PATHS="$BASE_DIR/bin:$BASE_DIR/lib"
if [ "${HAMBAK_ALLOW_TERMUX_LIBS:-0}" = "1" ] && [ -n "${PREFIX:-}" ] && [ -d "$PREFIX/lib" ]; then
  LIB_PATHS="$LIB_PATHS:$PREFIX/lib"
fi
export LD_LIBRARY_PATH="${LIB_PATHS}${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

# CRITICAL (llama.cpp b13870): GGML_BACKEND_PATH expects a single .so FILE path for dlopen(), NOT a directory.
if [ -n "${GGML_BACKEND_PATH:-}" ] && [ ! -f "$GGML_BACKEND_PATH" ]; then
  unset GGML_BACKEND_PATH
fi

redact_stream() {
  sed -E 's/hbk_node_[A-Za-z0-9_]+/hbk_node_[REDACTED]/g'
}

acquire_wake() {
  if command -v termux-wake-lock >/dev/null 2>&1; then
    termux-wake-lock >/dev/null 2>&1 || true
  fi
}

release_wake() {
  if command -v termux-wake-unlock >/dev/null 2>&1; then
    termux-wake-unlock >/dev/null 2>&1 || true
  fi
}

stop_all() {
  cd "$BASE_DIR"
  python3 "$BASE_DIR/hambak_android_node.py" stop || true
}

start_daemon() {
  cd "$BASE_DIR"
  export PYTHONUNBUFFERED=1
  acquire_wake
  python3 -u "$BASE_DIR/hambak_android_node.py" daemon
}

restart_daemon() {
  cd "$BASE_DIR"
  export PYTHONUNBUFFERED=1
  acquire_wake
  python3 -u "$BASE_DIR/hambak_android_node.py" restart
}

show_status() {
  cd "$BASE_DIR"
  python3 "$BASE_DIR/hambak_android_node.py" status
  if [ -f "$LOG_FILE" ]; then
    echo "--- recent log (redacted) ---"
    tail -n 12 "$LOG_FILE" 2>/dev/null | redact_stream || true
  fi
}

MODE="${1:-daemon}"
case "$MODE" in
  daemon|bg|--daemon)
    start_daemon
    ;;
  restart|--restart)
    restart_daemon
    ;;
  stop|--stop)
    stop_all
    release_wake
    ;;
  status|--status)
    show_status
    ;;
  battery-guide|battery)
    cd "$BASE_DIR"
    python3 "$BASE_DIR/hambak_android_node.py" battery-guide
    ;;
  enable-boot)
    shift || true
    cd "$BASE_DIR"
    python3 "$BASE_DIR/hambak_android_node.py" enable-boot "$@"
    ;;
  disable-boot)
    shift || true
    cd "$BASE_DIR"
    python3 "$BASE_DIR/hambak_android_node.py" disable-boot "$@"
    ;;
  boot-status)
    shift || true
    cd "$BASE_DIR"
    python3 "$BASE_DIR/hambak_android_node.py" boot-status "$@"
    ;;
  foreground|run|start|--foreground)
    shift || true
    cleanup() {
      release_wake
    }
    trap cleanup EXIT INT TERM
    stop_all
    acquire_wake
    cd "$BASE_DIR"
    export PYTHONUNBUFFERED=1
    python3 -u "$BASE_DIR/hambak_android_node.py" run "$@"
    ;;
  *)
    cleanup() {
      release_wake
    }
    trap cleanup EXIT INT TERM
    acquire_wake
    cd "$BASE_DIR"
    export PYTHONUNBUFFERED=1
    python3 -u "$BASE_DIR/hambak_android_node.py" run "$@"
    ;;
esac
