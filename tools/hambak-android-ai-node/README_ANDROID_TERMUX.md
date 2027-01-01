# HAMBAK Universal Android Local AI Runtime v1.2.2

Turn any compatible ARM64 Android phone or tablet into an independent local AI node running `.gguf` models directly on-device — no root, no VPS, no paid cloud APIs, and no laptop dependency.

> **Honest Compatibility Notice:** Physical-device verification of GGUF token generation is still pending on **TECNO KM6** (Android 15 SDK 35, MediaTek MT6789, ~7.5 GB physical RAM). The bundled standalone universal `llama.cpp` b13870 runtime (`1.3.0-dev`, NDK r29, pure Bionic) passed `--version` and `--help` on-device. In v1.2.2, all 6 core `.so` libs and 7 `libggml-cpu-android_*.so` backends are co-located in `~/hambak-ai/bin/` (matching upstream b13870) and `GGML_BACKEND_PATH` is no longer set to a directory. Separate Termux-linked custom builds are never auto-substituted.

## Quick Install (Termux)

```bash
termux-setup-storage
pkg install -y unzip python
mkdir -p ~/hambak-android-kit
unzip ~/storage/downloads/hambak-android-ai-node-v1.2.2.zip -d ~/hambak-android-kit
bash ~/hambak-android-kit/hambak-android-ai-node/install_android_termux.sh
```

What the installer does automatically:
1. Detects Android version, SDK, ABI, CPU architecture, and ARM64 ISA (`NEON`, `DOTPROD`, `FP16`, `I8MM`).
2. Measures **physical RAM** separately from OEM extended/virtual RAM (MemFusion, RAM Plus, Memory Extension, DRE).
3. Checks free storage and runtime compatibility before changing anything.
4. Copies kit files to `~/hambak-ai` (preserving existing `config.json` and `models/`).
5. Enforces `chmod 600` on `config.json`.
6. Installs the standalone universal ARM64 `llama-server`, 6 core `.so` libraries, and all 7 multi-ISA `libggml-cpu-android_*.so` backends **co-located in `~/hambak-ai/bin/`** (migrating any stale split `.so` copies out of `lib/`).
7. Runs `verify-runtime` (checksums, ELF arch, `NEEDED` resolution, co-location check, `--version`, `--help`, and `--list-devices` backend probe) and creates `~/hambak-ai/start.sh`.

## Start & Run in Background

```bash
bash ~/hambak-ai/start.sh daemon          # Start supervised background service (default)
bash ~/hambak-ai/start.sh status          # Check supervisor, agent, llama-server, wake-lock & auth
bash ~/hambak-ai/start.sh restart         # Clean restart
bash ~/hambak-ai/start.sh stop            # Stop supervisor, agent, llama-server & release wake-lock
bash ~/hambak-ai/start.sh battery-guide   # Device-specific Android battery optimization steps
```

- **Runs while Termux is minimized:** An independent single-instance supervisor (`logs/supervisor.lock`) keeps the agent running, refreshes `termux-wake-lock`, displays an ongoing notification (when `Termux:API` is installed), and restarts the agent automatically on unexpected exit while **keeping a healthy loaded GGUF model warm**.
- **Required Android battery setting:** Set Termux → Battery → **Unrestricted**, disable *Pause app activity if unused*, and lock Termux in Recent Apps. On Android 12+, if OEM/Phantom Process Killer still terminates Termux, run `bash ~/hambak-ai/start.sh battery-guide`.
- **Optional Boot Recovery (opt-in only):** If you install **Termux:Boot** and explicitly want auto-start after reboot, run `python3 ~/hambak-ai/hambak_android_node.py enable-boot` (remove with `disable-boot`).
- **100% Offline Local Chat:** Open `http://127.0.0.1:8090` in Chrome/Firefox on the device. Local inference continues even if Studio is temporarily unreachable.
- **HAMBAK Private AI Studio Sync:** Rotate/copy a full `hbk_node_...` key in Studio → Devices → **New Key**, then save it atomically with immediate hot-reload (no model unload):
  ```bash
  python3 ~/hambak-ai/hambak_android_node.py set-token
  ```
- **Resumable Model Download (HTTP Range + SHA-256):**
  ```bash
  cd ~/hambak-ai
  python3 hambak_android_node.py models
  python3 hambak_android_node.py download 1
  ```
- **Local GGUF Inference Test:**
  ```bash
  cd ~/hambak-ai && python3 hambak_android_node.py test-local
  ```
- **Diagnostics (Zero Secrets):**
  ```bash
  bash ~/hambak-ai/diagnostics_android.sh
  ```

## Supported, Limited & Unsupported Devices
- **Supported:** ARM64 (`arm64-v8a` / `aarch64`), Android 8.0+ (SDK 26+), 6+ GB physical RAM, 5+ GB free storage.
- **Limited:** Android 7.x (SDK 24–25), 3–4 GB physical RAM (ultra-tiny 135M–1B models), 2–5 GB free storage.
- **Unsupported:** 32-bit ARM/x86, Android <7.0, <2.5 GB physical RAM, <2 GB free storage, Wear OS.

## Security
- `llama-server` binds strictly to `127.0.0.1:8089`; local UI binds strictly to `127.0.0.1:8090`.
- Studio sync uses outbound HTTPS only with a revocable `hbk_node_...` token.
- `config.json` is locked to owner-only permissions (`chmod 600`).
- Corrupt downloads fail SHA-256 verification and are deleted immediately.
