#!/usr/bin/env bash
# HAMBAK Universal Android Local AI Runtime Installer (Termux + ARM64 llama.cpp)
#
# Device-independent installer for compatible ARM64 Android phones and tablets.
# Detects Android version, ABI, CPU architecture/ISA, physical RAM (excluding
# extended/virtual swap), free storage, SoC, and thermal state before building.
# Zero root, VPS, OpenAI, Gemini, paid APIs, or laptop dependency required.

set -euo pipefail

APP_DIR="${HOME}/hambak-ai"
MODELS_DIR="${APP_DIR}/models"
BIN_DIR="${APP_DIR}/bin"
CONF_FILE="${APP_DIR}/config.json"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "=== HAMBAK Universal Android AI Runtime Setup (Termux) ==="
echo "Install folder: ${APP_DIR}"
echo

# 1. Install minimal Python first so we can run the structured compatibility report
if ! command -v python3 >/dev/null 2>&1; then
  if command -v pkg >/dev/null 2>&1; then
    echo "[0/4] Installing python for hardware & compatibility check..."
    pkg update -y
    pkg install -y python
  else
    echo "[ERROR] python3 is required to run the hardware compatibility check."
    exit 1
  fi
fi

# 2. Pre-install compatibility report (stops cleanly on unsupported devices!)
echo "[1/4] Running pre-install hardware & compatibility report..."
COMPAT_JSON="$(mktemp)"
trap 'rm -f "${COMPAT_JSON}"' EXIT

if ! python3 "${SCRIPT_DIR}/hambak_android_node.py" check --json > "${COMPAT_JSON}"; then
  echo
  python3 "${SCRIPT_DIR}/hambak_android_node.py" check || true
  echo
  echo "[STOPPED] Installation aborted safely because this device is not supported for local llama.cpp."
  echo "          No build files or large packages were downloaded."
  exit 2
fi
python3 "${SCRIPT_DIR}/hambak_android_node.py" check

# Parse detected adaptive build & runtime settings from JSON
read -r MARCH_FLAG FALLBACK_MARCH CMAKE_NATIVE THREADS CTX_SIZE MAX_TOK ABI PROFILE_LABEL < <(
  python3 - "${COMPAT_JSON}" << 'PYEOF'
import json, sys
d = json.load(open(sys.argv[1]))
bp = d.get("build_profile") or {}
def clean(v, default="NONE"):
    s = str(v or "").strip()
    return s if s else default
print(
    clean(bp.get("march_flag")),
    clean(bp.get("fallback_march_flag")),
    "1" if bp.get("cmake_native") else "0",
    int(d.get("recommended_threads") or 2),
    int(d.get("recommended_context") or 1024),
    int(d.get("recommended_max_tokens") or 256),
    clean(d.get("abi") or d.get("cpu_arch"), "arm64-v8a"),
    clean(bp.get("profile_id"), "arm64_v8_0_baseline"),
)
PYEOF
)

echo
echo "Selected build profile: ${PROFILE_LABEL} (threads=${THREADS}, ctx=${CTX_SIZE}, max_tokens=${MAX_TOK})"
echo

# 3. Install Termux compiler/build dependencies
echo "[2/4] Installing Termux build dependencies (clang, cmake, git, curl, make)..."
if command -v pkg >/dev/null 2>&1; then
  pkg install -y clang cmake git curl make
  echo "      Tip: For live battery % and temperature telemetry, install 'Termux:API' from F-Droid and run: pkg install termux-api"
else
  echo "[WARN] 'pkg' not found — assuming clang, cmake, git, curl, make are installed."
fi

mkdir -p "${APP_DIR}" "${MODELS_DIR}" "${BIN_DIR}"
cp -f "${SCRIPT_DIR}/hambak_android_node.py" "${APP_DIR}/hambak_android_node.py"
chmod 0755 "${APP_DIR}/hambak_android_node.py"
if [[ -f "${SCRIPT_DIR}/start_hambak_android.sh" ]]; then
  cp -f "${SCRIPT_DIR}/start_hambak_android.sh" "${APP_DIR}/start.sh"
  chmod 0755 "${APP_DIR}/start.sh"
fi

# Generate adaptive config without overwriting an existing user config
if [[ ! -f "${CONF_FILE}" ]]; then
  cat > "${CONF_FILE}" <<EOF
{
  "server_url": "https://hambaktech.com.ng",
  "node_token": "",
  "device_class": "android_local",
  "is_always_on": false,
  "max_concurrent": 1,
  "accepts_tasks": true,
  "llama_server_path": "${BIN_DIR}/llama-server",
  "models_dir": "${MODELS_DIR}",
  "active_model_file": "",
  "llama_host": "127.0.0.1",
  "llama_port": 8089,
  "status_port": 8090,
  "context_size": ${CTX_SIZE},
  "cpu_threads": ${THREADS},
  "heartbeat_interval_sec": 12,
  "poll_interval_sec": 1.8,
  "max_tokens_default": ${MAX_TOK},
  "auto_start_llama": true,
  "wake_lock": true
}
EOF
  chmod 0600 "${CONF_FILE}"
fi

# 4. Build llama.cpp llama-server using detected ARM64 flags, with safe baseline fallback
build_llama() {
  local src_dir="$1"
  local out_dir="$2"
  local march="$3"
  local use_native="$4"
  rm -rf "${out_dir}"
  local flags=(-DCMAKE_BUILD_TYPE=Release -DLLAMA_CURL=OFF -DBUILD_SHARED_LIBS=OFF)
  if [[ "${use_native}" == "1" ]]; then
    flags+=(-DGGML_NATIVE=ON)
  else
    flags+=(-DGGML_NATIVE=OFF)
    if [[ "${march}" != "NONE" && -n "${march}" ]]; then
      flags+=(-DCMAKE_C_FLAGS="${march}" -DCMAKE_CXX_FLAGS="${march}")
    fi
  fi
  cmake -S "${src_dir}" -B "${out_dir}" "${flags[@]}"
  cmake --build "${out_dir}" --config Release --target llama-server -j "${THREADS}"
}

if [[ ! -x "${BIN_DIR}/llama-server" ]]; then
  echo "[3/4] Compiling llama.cpp natively for ${ABI} (${PROFILE_LABEL})..."
  echo "      (First build can take 5–15 minutes depending on SoC. Keep Termux open and device cool.)"
  BUILD_TMP="$(mktemp -d)"
  trap 'rm -rf "${COMPAT_JSON}" "${BUILD_TMP}"' EXIT
  git clone --depth 1 https://github.com/ggml-org/llama.cpp.git "${BUILD_TMP}/llama.cpp"

  if ! build_llama "${BUILD_TMP}/llama.cpp" "${BUILD_TMP}/build" "${MARCH_FLAG}" "${CMAKE_NATIVE}"; then
    echo "[WARN] Optimized build (${PROFILE_LABEL}) failed on this compiler/SoC — retrying portable baseline..."
    build_llama "${BUILD_TMP}/llama.cpp" "${BUILD_TMP}/build_fallback" "${FALLBACK_MARCH}" "0"
    cp -f "${BUILD_TMP}/build_fallback/bin/llama-server" "${BIN_DIR}/llama-server"
  else
    cp -f "${BUILD_TMP}/build/bin/llama-server" "${BIN_DIR}/llama-server"
  fi
  chmod 0755 "${BIN_DIR}/llama-server"
else
  echo "[3/4] Existing ${BIN_DIR}/llama-server found — keeping it."
fi

echo "[4/4] Final verification probe..."
python3 "${APP_DIR}/hambak_android_node.py" probe

echo
echo "=== Setup Complete ==="
echo "Next steps:"
echo "  1. (Optional for Studio sync) Register an 'Android Local AI Device' in HAMBAK Private AI Studio"
echo "     and paste its one-time hbk_node_ token into ${CONF_FILE} (field: \"node_token\")."
echo "  2. List & download a model sized for THIS device's physical RAM:"
echo "       cd ${APP_DIR}"
echo "       python3 hambak_android_node.py models"
echo "       python3 hambak_android_node.py download 1"
echo "  3. Start the runtime (works online or completely offline):"
echo "       bash ${APP_DIR}/start.sh"
echo "  4. Open http://127.0.0.1:8090 in your phone/tablet browser for direct offline chat."
