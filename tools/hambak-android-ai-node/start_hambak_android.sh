#!/usr/bin/env bash
# Launch HAMBAK Android Local AI Runtime cleanly with Termux wake-lock.
set -euo pipefail

APP_DIR="${HOME}/hambak-ai"
if [[ ! -f "${APP_DIR}/hambak_android_node.py" ]]; then
  APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi

cd "${APP_DIR}"
exec python3 "${APP_DIR}/hambak_android_node.py" run
