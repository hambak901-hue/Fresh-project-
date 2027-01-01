#!/usr/bin/env bash
# HAMBAK Universal Android Local AI Installer — v1.2.2
# Canonical flat layout: executable, core .so libs & CPU backends co-located together in bin/.
# Strictly verifies SHA-256 checksums, ELF arch, shared-library resolution, --version, and --help startup.
# Automatically backs up previous bin/, lib/, and agent scripts and rolls back on verification failure.
set -euo pipefail

KIT_DIR="$(cd "$(dirname "$0")" && pwd)"
INSTALL_DIR="${HAMBAK_INSTALL_DIR:-$HOME/hambak-ai}"
CONFIG_FILE="$INSTALL_DIR/config.json"
BACKUP_DIR="$INSTALL_DIR/backups/runtime-prev"

echo "=== HAMBAK Universal Android AI Installer v1.2.2 ==="

if ! command -v python3 >/dev/null 2>&1; then
  if command -v pkg >/dev/null 2>&1; then
    echo "[SETUP] Installing python..."
    pkg update -y && pkg install -y python curl unzip
  else
    echo "[ERROR] python3 is required." >&2
    exit 1
  fi
fi

# 1. Device-independent hardware, ABI, ISA, physical RAM (excluding extended RAM/swap) & storage check
echo "[1/7] Running hardware & compatibility check..."
if ! python3 "$KIT_DIR/hambak_android_node.py" check; then
  echo "[STOP] Device failed minimum compatibility checks. No changes made." >&2
  exit 2
fi

# 2. Prepare install directory, snapshot previous agent scripts & config.json (chmod 600), & copy kit files safely
echo "[2/7] Preparing $INSTALL_DIR..."
mkdir -p "$INSTALL_DIR/bin" "$INSTALL_DIR/lib" "$INSTALL_DIR/models" "$INSTALL_DIR/logs" "$INSTALL_DIR/backups"
if [ -f "$CONFIG_FILE" ]; then
  CFG_BAK="$INSTALL_DIR/backups/config-prev-$(date +%Y%m%d%H%M%S).json"
  cp -f "$CONFIG_FILE" "$CFG_BAK"
  chmod 600 "$CFG_BAK" 2>/dev/null || true
fi
if [ "${HAMBAK_AUTO_START:-0}" = "1" ]; then
  if [ -f "$INSTALL_DIR/start_hambak_android.sh" ] && grep -q 'start_daemon()' "$INSTALL_DIR/start_hambak_android.sh" 2>/dev/null; then
    bash "$INSTALL_DIR/start_hambak_android.sh" stop >/dev/null 2>&1 || true
  fi
  if [ -f "$INSTALL_DIR/logs/node.pid" ]; then
    OLD_NODE_PID="$(tr -cd '0-9' < "$INSTALL_DIR/logs/node.pid" 2>/dev/null || true)"
    [ -n "$OLD_NODE_PID" ] && kill -TERM "$OLD_NODE_PID" 2>/dev/null || true
  fi
  pkill -TERM -f '[h]ambak_android_node\.py run' 2>/dev/null || true
  pkill -TERM -f "$INSTALL_DIR/bin/[l]lama-server" 2>/dev/null || true
  sleep 1
  pkill -KILL -f "$INSTALL_DIR/bin/[l]lama-server" 2>/dev/null || true
fi
if [ -f "$INSTALL_DIR/hambak_android_node.py" ]; then
  mkdir -p "$BACKUP_DIR/agent"
  for bf in hambak_android_node.py start_hambak_android.sh diagnostics_android.sh uninstall_android.sh package_prebuilt_android.sh runtime_manifest.json runtime_checksums.json; do
    if [ -f "$INSTALL_DIR/$bf" ]; then
      cp -f "$INSTALL_DIR/$bf" "$BACKUP_DIR/agent/$bf"
    fi
  done
fi
for f in hambak_android_node.py start_hambak_android.sh diagnostics_android.sh uninstall_android.sh package_prebuilt_android.sh config.android.example.json runtime_manifest.json runtime_checksums.json README_ANDROID_TERMUX.md UPGRADE_AND_ROLLBACK.md TROUBLESHOOTING.md; do
  if [ -f "$KIT_DIR/$f" ]; then
    cp -f "$KIT_DIR/$f" "$INSTALL_DIR/$f"
  fi
done
chmod 755 "$INSTALL_DIR/start_hambak_android.sh" "$INSTALL_DIR/diagnostics_android.sh" "$INSTALL_DIR/uninstall_android.sh" "$INSTALL_DIR/package_prebuilt_android.sh" 2>/dev/null || true

# 3. Create or non-destructively migrate private config.json (never overwrite node_token or user choices)
if [ ! -f "$CONFIG_FILE" ]; then
  cp "$INSTALL_DIR/config.android.example.json" "$CONFIG_FILE"
  chmod 600 "$CONFIG_FILE"
  echo "[3/7] Created $CONFIG_FILE (chmod 600)."
else
  python3 - "$CONFIG_FILE" "$INSTALL_DIR/config.android.example.json" <<'PY'
import json, sys
from pathlib import Path
cfg_path, ex_path = Path(sys.argv[1]), Path(sys.argv[2])
try:
    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    ex = json.loads(ex_path.read_text(encoding="utf-8"))
    added = []
    for k, v in ex.items():
        if k not in cfg:
            cfg[k] = v
            added.append(k)
    if added:
        cfg_path.write_text(json.dumps(cfg, indent=2) + "\n", encoding="utf-8")
        print(f"[3/7] Preserved existing config.json and migrated {len(added)} new default key(s).")
    else:
        print("[3/7] Preserved existing config.json (chmod 600).")
    cfg_path.chmod(0o600)
except Exception as exc:
    print(f"[WARN] Could not migrate config.json cleanly (kept untouched): {exc}")
PY
fi

# 4. Snapshot previous bin/ & lib/ for automatic rollback on upgrade failure
HAD_PREV_RUNTIME=0
if [ -f "$INSTALL_DIR/bin/llama-server" ]; then
  HAD_PREV_RUNTIME=1
  rm -rf "$BACKUP_DIR/bin" "$BACKUP_DIR/lib"
  mkdir -p "$BACKUP_DIR/bin" "$BACKUP_DIR/lib"
  cp -a "$INSTALL_DIR/bin/." "$BACKUP_DIR/bin/" 2>/dev/null || true
  cp -a "$INSTALL_DIR/lib/." "$BACKUP_DIR/lib/" 2>/dev/null || true
  echo "[4/7] Backed up previous runtime to $BACKUP_DIR."
else
  echo "[4/7] Fresh installation (no previous runtime to back up)."
fi

rollback_runtime() {
  if [ "$HAD_PREV_RUNTIME" -eq 1 ] && [ -d "$BACKUP_DIR/bin" ]; then
    echo "[ROLLBACK] Restoring previous runtime from $BACKUP_DIR..." >&2
    rm -rf "$INSTALL_DIR/bin" "$INSTALL_DIR/lib"
    mkdir -p "$INSTALL_DIR/bin" "$INSTALL_DIR/lib"
    cp -a "$BACKUP_DIR/bin/." "$INSTALL_DIR/bin/" 2>/dev/null || true
    cp -a "$BACKUP_DIR/lib/." "$INSTALL_DIR/lib/" 2>/dev/null || true
    chmod 755 "$INSTALL_DIR/bin/llama-server" "$INSTALL_DIR/bin/"*.so "$INSTALL_DIR/lib/"*.so 2>/dev/null || true
    echo "[ROLLBACK] Previous runtime restored." >&2
  fi
  if [ -d "$BACKUP_DIR/agent" ]; then
    cp -a "$BACKUP_DIR/agent/." "$INSTALL_DIR/" 2>/dev/null || true
    chmod 755 "$INSTALL_DIR/start_hambak_android.sh" "$INSTALL_DIR/diagnostics_android.sh" "$INSTALL_DIR/uninstall_android.sh" "$INSTALL_DIR/package_prebuilt_android.sh" 2>/dev/null || true
    echo "[ROLLBACK] Previous agent scripts restored." >&2
  fi
}

# 5. Install bundled executable + ALL core & CPU backend .so libraries together into bin/ (or download verified universal runtime)
#    CRITICAL: Official llama.cpp b13870 ggml_backend_load_all() only scans /proc/self/exe dir (bin/) and cwd.
echo "[5/7] Installing ARM64 llama-server executable & shared libraries into bin/..."
if [ -f "$KIT_DIR/bin/llama-server" ] && [ "$KIT_DIR" != "$INSTALL_DIR" ]; then
  cp -f "$KIT_DIR/bin/llama-server" "$INSTALL_DIR/bin/llama-server"
  chmod 755 "$INSTALL_DIR/bin/llama-server"
  if [ -f "$KIT_DIR/bin/LICENSE" ]; then
    cp -f "$KIT_DIR/bin/LICENSE" "$INSTALL_DIR/bin/LICENSE"
    chmod 644 "$INSTALL_DIR/bin/LICENSE"
  fi
  # Copy ALL bundled .so libraries into canonical bin/ (supports both flat bin/ and legacy split lib/ source bundles)
  SO_COUNT=0
  if ls "$KIT_DIR/bin/"*.so >/dev/null 2>&1; then
    for so in "$KIT_DIR/bin/"*.so; do
      cp -f "$so" "$INSTALL_DIR/bin/$(basename "$so")"
      chmod 755 "$INSTALL_DIR/bin/$(basename "$so")"
      SO_COUNT=$((SO_COUNT + 1))
    done
  fi
  if ls "$KIT_DIR/lib/"*.so >/dev/null 2>&1; then
    for so in "$KIT_DIR/lib/"*.so; do
      cp -f "$so" "$INSTALL_DIR/bin/$(basename "$so")"
      chmod 755 "$INSTALL_DIR/bin/$(basename "$so")"
      SO_COUNT=$((SO_COUNT + 1))
    done
  fi
  if [ "$SO_COUNT" -eq 0 ]; then
    echo "[ERROR] Bundle contains no shared libraries (.so). Refusing incomplete installation." >&2
    rollback_runtime
    exit 4
  fi
  # Remove stale split .so copies left inside lib/ from earlier v1.2.2 installs so GGML loads cleanly from bin/
  rm -f "$INSTALL_DIR/lib/"*.so 2>/dev/null || true
  echo "[BUNDLE] Installed bin/llama-server and $SO_COUNT shared libraries together in $INSTALL_DIR/bin/."
elif [ -f "$INSTALL_DIR/bin/llama-server" ] && ls "$INSTALL_DIR/bin/"*.so >/dev/null 2>&1; then
  echo "[OK] Existing co-located runtime binary & shared libraries found in $INSTALL_DIR/bin/."
elif [ -f "$INSTALL_DIR/bin/llama-server" ] && ls "$INSTALL_DIR/lib/"*.so >/dev/null 2>&1; then
  echo "[MIGRATE] Moving legacy split .so libraries from $INSTALL_DIR/lib/ into $INSTALL_DIR/bin/..."
  for so in "$INSTALL_DIR/lib/"*.so; do
    cp -f "$so" "$INSTALL_DIR/bin/$(basename "$so")"
    chmod 755 "$INSTALL_DIR/bin/$(basename "$so")"
  done
  rm -f "$INSTALL_DIR/lib/"*.so 2>/dev/null || true
  echo "[OK] Migrated shared libraries into $INSTALL_DIR/bin/."
else
  echo "[DOWNLOAD] Downloading verified universal ARM64 llama-server runtime (never substitutes Termux-linked custom builds)..."
  if ! python3 "$INSTALL_DIR/hambak_android_node.py" install-runtime --force; then
    echo "[ERROR] Automatic runtime download/install failed." >&2
    rollback_runtime
    exit 3
  fi
fi

# Optional one-step connection to Private AI Studio (skip prompt if a node_token is already registered)
HAS_TOKEN="$(python3 -c 'import json,sys; print("1" if (json.loads(open(sys.argv[1],encoding="utf-8").read()).get("node_token") or "").strip() else "0")' "$CONFIG_FILE" 2>/dev/null || echo "0")"
if [ "$HAS_TOKEN" = "1" ]; then
  echo "[OK] Existing node_token & device registration preserved in config.json."
elif [ "${HAMBAK_NONINTERACTIVE:-0}" != "1" ] && [ -t 0 ]; then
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

# 6. Strict verification (NO || true!): checksums, ELF arch, NEEDED resolution, co-location, --version, --help & backend probe
echo "[6/7] Verifying installed runtime integrity, co-located backends, and engine startup..."
if ! python3 "$INSTALL_DIR/hambak_android_node.py" verify-runtime; then
  echo "[ERROR] Installed runtime FAILED strict verification!" >&2
  rollback_runtime
  exit 5
fi

echo "[7/7] Installation verified and complete."
echo "  Install dir : $INSTALL_DIR"
echo "  Runtime dir : $INSTALL_DIR/bin/ (llama-server + 6 core .so libs + 7 ARM64 CPU backends)"
echo "  Config      : $CONFIG_FILE (chmod 600, preserved)"
echo "  Models dir  : $INSTALL_DIR/models (all models preserved)"
echo "  Daemon      : bash $INSTALL_DIR/start.sh daemon | status | stop | restart"
echo "  Studio UI   : https://hambaktech.com.ng/admin/private-ai (primary UI)"
echo "  Offline UI  : http://127.0.0.1:8090 (local diagnostics & offline chat)"

if [ "${HAMBAK_AUTO_START:-0}" = "1" ]; then
  echo "[AUTO-START] Launching persistent HAMBAK Android v1.2.2 node daemon..."
  bash "$INSTALL_DIR/start.sh" daemon
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
    if [ -f "$INSTALL_DIR/logs/node.log" ] && grep -qE '\[SYNC\] Studio heartbeat OK|\[AUTH\] HTTP 401' "$INSTALL_DIR/logs/node.log" 2>/dev/null; then
      break
    fi
    sleep 2
  done
  bash "$INSTALL_DIR/start.sh" status
fi
