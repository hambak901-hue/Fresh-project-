#!/usr/bin/env bash
# HAMBAK Android Local AI Read-Only Diagnostics Collector — v1.2.0 (Zero secrets)
set -euo pipefail

BASE_DIR="$(cd "$(dirname "$0")" && pwd)"
echo "=== HAMBAK Android AI Diagnostics v1.2.0 ==="
python3 "$BASE_DIR/hambak_android_node.py" diag
echo ""
echo "=== Executable & Shared Library Inspection ==="
for p in "$BASE_DIR/bin/llama-server" "$HOME/hambak-build/build-android/bin/llama-server"; do
  if [ -f "$p" ]; then
    echo "FOUND: $p"
    ls -lh "$p"
    command -v file >/dev/null 2>&1 && file "$p" || true
    command -v readelf >/dev/null 2>&1 && (readelf -d "$p" 2>/dev/null | grep NEEDED || true)
    echo ""
  fi
done
echo "=== Bundled Libs ($BASE_DIR/lib) ==="
ls -lh "$BASE_DIR/lib" 2>/dev/null || echo "(none)"
