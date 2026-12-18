#!/usr/bin/env bash
set -euo pipefail

# Refresh HAMBAK HOCOS Knowledge Package and preserve prior snapshot in _history/
# Usage:
#   ./scripts/refresh_hocos_knowledge.sh [optional_live_audit_json]

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LIVE_JSON="${1:-}"

if [[ -n "$LIVE_JSON" && -f "$LIVE_JSON" ]]; then
  python3 "$SCRIPT_DIR/generate_hocos_knowledge.py" --live-audit "$LIVE_JSON" --env-label "production+workspace"
else
  python3 "$SCRIPT_DIR/generate_hocos_knowledge.py" --env-label "workspace-refresh"
fi
