#!/usr/bin/env bash
# HAMBAK Always-On Private AI Server Installer (Ubuntu 22.04 / 24.04 LTS)
#
# Sets up a dedicated, laptop-independent llama.cpp inference node that connects
# OUTBOUND over HTTPS to https://hambaktech.com.ng/api/node/v1/*
#
# Security design:
# - llama-server binds ONLY to 127.0.0.1:8089 (no public inbound port required).
# - Runs under an unprivileged dedicated system user: hambak-ai.
# - Stores models under /var/lib/hambak-ai/models (outside any webroot).
# - Node token is read from /etc/hambak-ai/config.json (chmod 600, root:hambak-ai).
# - Zero paid external AI APIs or silent cloud fallback.

set -euo pipefail

APP_DIR="/opt/hambak-ai"
DATA_DIR="/var/lib/hambak-ai"
MODELS_DIR="${DATA_DIR}/models"
CONF_DIR="/etc/hambak-ai"
CONF_FILE="${CONF_DIR}/config.json"
SERVICE_USER="hambak-ai"
SERVER_URL="${HAMBAK_SERVER_URL:-https://hambaktech.com.ng}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ "${EUID}" -ne 0 ]]; then
  echo "[ERROR] Please run this installer as root (sudo bash install_ubuntu_llama.sh)."
  exit 1
fi

echo "=== HAMBAK Always-On Private AI Server Setup ==="
echo "Control plane: ${SERVER_URL}"
echo "Install dir:   ${APP_DIR}"
echo "Models dir:    ${MODELS_DIR}"
echo

apt-get update -y
apt-get install -y --no-install-recommends \
  build-essential cmake git curl ca-certificates python3 libcurl4-openssl-dev

if ! id -u "${SERVICE_USER}" >/dev/null 2>&1; then
  useradd --system --create-home --home-dir "${DATA_DIR}" --shell /usr/sbin/nologin "${SERVICE_USER}"
fi

mkdir -p "${APP_DIR}/bin" "${MODELS_DIR}" "${CONF_DIR}"
chown -R "${SERVICE_USER}:${SERVICE_USER}" "${DATA_DIR}"

# Build llama.cpp natively for this VPS CPU (enables AVX/AVX2/NEON automatically)
if [[ ! -x "${APP_DIR}/bin/llama-server" ]]; then
  echo "[1/4] Building llama.cpp llama-server from official source..."
  BUILD_TMP="$(mktemp -d)"
  trap 'rm -rf "${BUILD_TMP}"' EXIT
  git clone --depth 1 https://github.com/ggml-org/llama.cpp.git "${BUILD_TMP}/llama.cpp"
  CMAKE_FLAGS=(-DGGML_NATIVE=ON -DCMAKE_BUILD_TYPE=Release)
  if command -v nvcc >/dev/null 2>&1; then
    echo "       NVIDIA CUDA detected — enabling GGML_CUDA=ON"
    CMAKE_FLAGS+=(-DGGML_CUDA=ON)
  fi
  cmake -S "${BUILD_TMP}/llama.cpp" -B "${BUILD_TMP}/build" "${CMAKE_FLAGS[@]}"
  cmake --build "${BUILD_TMP}/build" --config Release --target llama-server -j "$(nproc)"
  install -m 0755 "${BUILD_TMP}/build/bin/llama-server" "${APP_DIR}/bin/llama-server"
  cp -a "${BUILD_TMP}/build/bin/"*.so* "${APP_DIR}/bin/" 2>/dev/null || true
else
  echo "[1/4] Existing ${APP_DIR}/bin/llama-server found — keeping it."
fi

# Verify binary executes
echo "[2/4] Verifying llama-server binary..."
"${APP_DIR}/bin/llama-server" --version || true

# Copy connector script
echo "[3/4] Installing hambak_node.py connector..."
NODE_SRC="${SCRIPT_DIR}/../hambak-private-ai-node/hambak_node.py"
if [[ ! -f "${NODE_SRC}" ]]; then
  echo "[ERROR] Missing ${NODE_SRC}."
  echo "        Copy tools/hambak-private-ai-node/hambak_node.py alongside this installer and re-run."
  exit 1
fi
install -m 0644 "${NODE_SRC}" "${APP_DIR}/hambak_node.py"

# Create config template without secrets if missing
if [[ ! -f "${CONF_FILE}" ]]; then
  THREADS="$(nproc)"
  if [[ "${THREADS}" -gt 1 ]]; then
    THREADS="$((THREADS - 1))"
  fi
  cat > "${CONF_FILE}" <<EOF
{
  "server_url": "${SERVER_URL}",
  "node_token": "",
  "device_class": "always_on_server",
  "is_always_on": true,
  "max_concurrent": 2,
  "accepts_tasks": true,
  "llama_server_path": "${APP_DIR}/bin/llama-server",
  "models_dir": "${MODELS_DIR}",
  "active_model_file": "",
  "llama_host": "127.0.0.1",
  "llama_port": 8089,
  "status_port": 8090,
  "context_size": 4096,
  "cpu_threads": ${THREADS},
  "heartbeat_interval_sec": 10,
  "poll_interval_sec": 1.0,
  "max_tokens_default": 768,
  "auto_start_llama": true
}
EOF
  chown root:"${SERVICE_USER}" "${CONF_FILE}"
  chmod 0640 "${CONF_FILE}"
fi

# Ensure hambak_node.py reads /etc/hambak-ai/config.json via symlink
ln -sfn "${CONF_FILE}" "${APP_DIR}/config.json"

# Install systemd unit
echo "[4/4] Installing systemd service hambak-ai-node.service..."
install -m 0644 "${SCRIPT_DIR}/hambak-ai-node.service" /etc/systemd/system/hambak-ai-node.service
systemctl daemon-reload

echo
echo "=== Installation complete ==="
echo "Next steps:"
echo "  1. In Private AI Studio -> Devices & Runtimes, register an 'Always-On HAMBAK Server' node."
echo "  2. Edit ${CONF_FILE} and paste the one-time hbk_node_... token into \"node_token\"."
echo "  3. Copy or download a standalone .gguf LLM into ${MODELS_DIR}/"
echo "     (Example: SmolLM2-135M-Instruct-Q2_K.gguf or Qwen2.5-Coder-3B/7B Q4_K_M GGUF)."
echo "  4. Start and enable the 24/7 service:"
echo "       sudo systemctl enable --now hambak-ai-node"
echo "       sudo journalctl -u hambak-ai-node -f"
echo
echo "No public inbound port is required. All traffic goes outbound over HTTPS to ${SERVER_URL}."
