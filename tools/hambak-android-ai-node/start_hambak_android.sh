#!/usr/bin/env bash
# HAMBAK Android Local AI Launcher & Persistent Lifecycle Manager — v1.2.2
set -euo pipefail

BASE_DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG_FILE="$BASE_DIR/config.json"
LOG_DIR="$BASE_DIR/logs"
LOG_FILE="$LOG_DIR/node.log"
NODE_PID_FILE="$LOG_DIR/node.pid"
LLAMA_PID_FILE="$LOG_DIR/llama.pid"

mkdir -p "$LOG_DIR"
if [ -f "$CONFIG_FILE" ]; then
  chmod 600 "$CONFIG_FILE" 2>/dev/null || true
fi

# Canonical upstream b13870 layout: executable, core .so libs & CPU backends co-located in bin/.
# Keep lib/ as a fallback for legacy installs, and never mix Termux $PREFIX/lib into pure-Bionic runtime.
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
  if [ -f "$NODE_PID_FILE" ]; then
    OLD_PID="$(tr -cd '0-9' < "$NODE_PID_FILE" 2>/dev/null || true)"
    if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
      kill -TERM "$OLD_PID" 2>/dev/null || true
      for _ in 1 2 3 4 5 6 7 8; do
        kill -0 "$OLD_PID" 2>/dev/null || break
        sleep 0.5
      done
      kill -KILL "$OLD_PID" 2>/dev/null || true
    fi
    rm -f "$NODE_PID_FILE"
  fi
  pkill -TERM -f '[h]ambak_android_node\.py run' 2>/dev/null || true
  sleep 0.4
  if [ -f "$LLAMA_PID_FILE" ]; then
    OLD_LLAMA="$(tr -cd '0-9' < "$LLAMA_PID_FILE" 2>/dev/null || true)"
    if [ -n "$OLD_LLAMA" ] && kill -0 "$OLD_LLAMA" 2>/dev/null; then
      kill -TERM "$OLD_LLAMA" 2>/dev/null || true
      sleep 0.8
      kill -KILL "$OLD_LLAMA" 2>/dev/null || true
    fi
    rm -f "$LLAMA_PID_FILE"
  fi
  pkill -TERM -f "$BASE_DIR/bin/[l]lama-server" 2>/dev/null || true
  sleep 0.3
  pkill -KILL -f "$BASE_DIR/bin/[l]lama-server" 2>/dev/null || true
}

start_daemon() {
  stop_all
  # Rotate log if > 5 MB so phone storage stays lean
  if [ -f "$LOG_FILE" ]; then
    LOG_SIZE="$(wc -c < "$LOG_FILE" 2>/dev/null | tr -d ' ' || echo 0)"
    if [ "${LOG_SIZE:-0}" -gt 5242880 ]; then
      mv -f "$LOG_FILE" "${LOG_FILE}.prev" 2>/dev/null || true
    fi
  fi
  acquire_wake
  cd "$BASE_DIR"
  export PYTHONUNBUFFERED=1
  if command -v setsid >/dev/null 2>&1; then
    nohup setsid python3 -u "$BASE_DIR/hambak_android_node.py" run </dev/null >>"$LOG_FILE" 2>&1 &
  else
    nohup python3 -u "$BASE_DIR/hambak_android_node.py" run </dev/null >>"$LOG_FILE" 2>&1 &
  fi
  NEW_PID=$!
  echo "$NEW_PID" > "$NODE_PID_FILE"

  # Wait briefly and verify the persistent Python agent stays alive
  sleep 4
  if ! kill -0 "$NEW_PID" 2>/dev/null; then
    echo "[ERROR] Persistent node agent exited prematurely. Last log lines:" >&2
    tail -n 25 "$LOG_FILE" 2>/dev/null | redact_stream >&2 || true
    exit 1
  fi
  echo "[OK] Persistent HAMBAK Android node running (pid=$NEW_PID, log=$LOG_FILE)."
}

show_status() {
  cd "$BASE_DIR"
  python3 "$BASE_DIR/hambak_android_node.py" status
  if [ -f "$LOG_FILE" ]; then
    echo "--- recent log (redacted) ---"
    tail -n 12 "$LOG_FILE" 2>/dev/null | redact_stream || true
  fi
}

MODE="${1:-foreground}"
case "$MODE" in
  daemon|bg|--daemon)
    start_daemon
    ;;
  stop|--stop)
    stop_all
    release_wake
    echo "[OK] Stopped HAMBAK Android node & llama-server."
    ;;
  restart|--restart)
    start_daemon
    ;;
  status|--status)
    show_status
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
