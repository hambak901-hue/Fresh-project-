#!/usr/bin/env bash
# HAMBAK Android Local AI Read-Only Diagnostics Collector — v1.2.2 (Zero secrets)
set -euo pipefail

BASE_DIR="$(cd "$(dirname "$0")" && pwd)"
echo "=== HAMBAK Android AI Diagnostics v1.2.2 ==="
python3 "$BASE_DIR/hambak_android_node.py" diag
echo ""
echo "=== Runtime Files, Core Libs & CPU Backends ($BASE_DIR/bin) ==="
ls -lh "$BASE_DIR/bin" 2>/dev/null || echo "(none)"
echo ""
echo "=== Legacy lib/ Folder Check ($BASE_DIR/lib — should be empty for canonical v1.2.2) ==="
ls -lh "$BASE_DIR/lib" 2>/dev/null || echo "(none)"
echo ""
if [ -f "$BASE_DIR/bin/llama-server" ]; then
  echo "=== Backend Device Probe (--list-devices, no dir GGML_BACKEND_PATH) ==="
  (unset GGML_BACKEND_PATH; LD_LIBRARY_PATH="$BASE_DIR/bin:$BASE_DIR/lib" "$BASE_DIR/bin/llama-server" --list-devices 2>&1 || true)
  echo ""
fi
echo "=== Executable ELF & Dependency Inspection ==="
for p in "$BASE_DIR/bin/llama-server" "$HOME/hambak-build/build-android/bin/llama-server"; do
  if [ -f "$p" ]; then
    if [ "$p" = "$HOME/hambak-build/build-android/bin/llama-server" ]; then
      echo "SEPARATE CUSTOM TERMUX BUILD (NOT used by standalone bundle): $p"
    else
      echo "INSTALLED RUNTIME: $p"
    fi
    ls -lh "$p"
    command -v file >/dev/null 2>&1 && file "$p" || true
    command -v readelf >/dev/null 2>&1 && (readelf -d "$p" 2>/dev/null | grep NEEDED || true)
    echo ""
  fi
done
echo "=== Background Service Diagnostics (Zero Secrets) ==="
python3 "$BASE_DIR/hambak_android_node.py" status || true
echo ""
python3 "$BASE_DIR/hambak_android_node.py" boot-status || true
if [ -f "$BASE_DIR/logs/lifecycle_events.jsonl" ]; then
  echo "--- recent lifecycle events ---"
  tail -n 12 "$BASE_DIR/logs/lifecycle_events.jsonl" 2>/dev/null || true
fi
