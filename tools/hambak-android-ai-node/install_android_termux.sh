#!/usr/bin/env bash
# HAMBAK Universal Android Local AI Installer — v1.2.0
# Installs the complete local AI runtime with zero compilation and zero manual JSON editing.
set -euo pipefail

KIT_DIR="$(cd "$(dirname "$0")" && pwd)"
INSTALL_DIR="${HAMBAK_INSTALL_DIR:-$HOME/hambak-ai}"
CONFIG_FILE="$INSTALL_DIR/config.json"

echo "=== HAMBAK Universal Android AI Installer v1.2.0 ==="

if ! command -v python3 >/dev/null 2>&1; then
  if command -v pkg >/dev/null 2>&1; then
    echo "[SETUP] Installing python..."
    pkg update -y && pkg install -y python curl unzip
  else
    echo "[ERROR] python3 is required." >&2
    exit 1
  fi
fi

# 1. Hardware, ABI, ISA, physical RAM (excluding extended RAM/swap), storage & compatibility check
echo "[1/6] Running hardware & compatibility check..."
if ! python3 "$KIT_DIR/hambak_android_node.py" check; then
  echo "[STOP] Device failed minimum compatibility checks. No changes made." >&2
  exit 2
fi

# 2. Prepare install directory & copy kit files safely (preserve existing config/models)
echo "[2/6] Preparing $INSTALL_DIR..."
mkdir -p "$INSTALL_DIR/bin" "$INSTALL_DIR/lib" "$INSTALL_DIR/models" "$INSTALL_DIR/logs"
for f in hambak_android_node.py start_hambak_android.sh diagnostics_android.sh uninstall_android.sh package_prebuilt_android.sh config.android.example.json runtime_manifest.json README_ANDROID_TERMUX.md UPGRADE_AND_ROLLBACK.md TROUBLESHOOTING.md; do
  if [ -f "$KIT_DIR/$f" ]; then
    cp -f "$KIT_DIR/$f" "$INSTALL_DIR/$f"
  fi
done
chmod 755 "$INSTALL_DIR/start_hambak_android.sh" "$INSTALL_DIR/diagnostics_android.sh" "$INSTALL_DIR/uninstall_android.sh" "$INSTALL_DIR/package_prebuilt_android.sh" 2>/dev/null || true

# 3. Create private config.json if missing (never overwrite existing node_token)
if [ ! -f "$CONFIG_FILE" ]; then
  cp "$INSTALL_DIR/config.android.example.json" "$CONFIG_FILE"
  chmod 600 "$CONFIG_FILE"
  echo "[3/6] Created $CONFIG_FILE (chmod 600)."
else
  chmod 600 "$CONFIG_FILE"
  echo "[3/6] Preserved existing $CONFIG_FILE (chmod 600)."
fi

# 4. Install bundled prebuilt llama-server & .so libs (all-in-one package), reuse local build, or download automatically
echo "[4/6] Setting up ARM64 llama-server runtime engine..."
KM6_BIN="$HOME/hambak-build/build-android/bin/llama-server"
if [ -f "$KIT_DIR/bin/llama-server" ] && [ "$KIT_DIR" != "$INSTALL_DIR" ]; then
  echo "[BUNDLE] Installing bundled prebuilt llama-server & ARM64 CPU libraries..."
  cp -f "$KIT_DIR/bin/"* "$INSTALL_DIR/bin/"
  chmod 755 "$INSTALL_DIR/bin/llama-server" "$INSTALL_DIR/bin/"*.so 2>/dev/null || true
elif [ -f "$INSTALL_DIR/bin/llama-server" ]; then
  echo "[OK] Existing runtime binary found at $INSTALL_DIR/bin/llama-server"
elif [ -f "$KM6_BIN" ]; then
  echo "[IMPORT] Found existing local build at $KM6_BIN — copying into $INSTALL_DIR/bin/ (original untouched)..."
  cp -f "$KM6_BIN" "$INSTALL_DIR/bin/llama-server"
  chmod 755 "$INSTALL_DIR/bin/llama-server"
  if command -v readelf >/dev/null 2>&1; then
    for lib in $(readelf -d "$KM6_BIN" 2>/dev/null | awk -F'[][]' '/NEEDED/{print $2}' || true); do
      case "$lib" in
        libc.so*|libm.so*|libdl.so*|liblog.so*|libandroid.so*|libz.so*|libvulkan.so*|ld-android.so*) continue ;;
      esac
      for sdir in "$(dirname "$KM6_BIN")" "$(dirname "$KM6_BIN")/../lib" "${PREFIX:-/data/data/com.termux/files/usr}/lib"; do
        if [ -f "$sdir/$lib" ]; then
          cp -L -f "$sdir/$lib" "$INSTALL_DIR/lib/$lib"
          chmod 755 "$INSTALL_DIR/lib/$lib"
          break
        fi
      done
    done
  fi
else
  echo "[DOWNLOAD] Downloading verified universal ARM64 llama-server runtime..."
  if ! python3 "$INSTALL_DIR/hambak_android_node.py" install-runtime; then
    echo "[ERROR] Automatic runtime download failed. Check your internet connection and re-run install_android_termux.sh." >&2
    exit 3
  fi
fi

# Optional one-step connection to Private AI Studio (no manual JSON editing)
if [ "${HAMBAK_NONINTERACTIVE:-0}" != "1" ] && [ -t 0 ]; then
  printf "\nPaste your HAMBAK Private AI Studio node token (or press Enter for offline-only mode): "
  read -r INPUT_TOKEN || true
  if [ -n "${INPUT_TOKEN:-}" ]; then
    HAMBAK_INPUT_TOKEN="$INPUT_TOKEN" python3 - "$CONFIG_FILE" <<'PY'
import json, os, sys
from pathlib import Path
cfg_path = Path(sys.argv[1])
cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
cfg["node_token"] = os.environ["HAMBAK_INPUT_TOKEN"].strip()
cfg_path.write_text(json.dumps(cfg, indent=2) + "\n", encoding="utf-8")
cfg_path.chmod(0o600)
print("[OK] Saved node token securely to config.json (chmod 600).")
PY
  fi
fi

# Convenience launcher script
cat > "$INSTALL_DIR/start.sh" <<'EOF'
#!/usr/bin/env bash
exec bash "$(cd "$(dirname "$0")" && pwd)/start_hambak_android.sh" "$@"
EOF
chmod 755 "$INSTALL_DIR/start.sh"

# 5. Self-test runtime binary
echo "[5/6] Running runtime self-test..."
python3 "$INSTALL_DIR/hambak_android_node.py" runtime-info || true

echo "[6/6] Installation complete."
echo "  Install dir : $INSTALL_DIR"
echo "  Config      : $CONFIG_FILE (chmod 600)"
echo "  Models dir  : $INSTALL_DIR/models"
echo "  Start node  : bash $INSTALL_DIR/start.sh"
echo "  Offline UI  : http://127.0.0.1:8090"
echo "  Diagnostics : bash $INSTALL_DIR/diagnostics_android.sh"
