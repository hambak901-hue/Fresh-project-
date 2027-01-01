#!/usr/bin/env bash
# HAMBAK Android Local AI Clean Uninstaller — v1.2.0 (preserves models by default)
set -euo pipefail
BASE_DIR="$(cd "$(dirname "$0")" && pwd)"
exec python3 "$BASE_DIR/hambak_android_node.py" uninstall "$@"
