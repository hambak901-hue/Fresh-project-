# HAMBAK Universal Android Local AI Runtime (Termux + ARM64 llama.cpp)

Turn **any compatible ARM64 Android phone or tablet** into an **independent personal AI computer** alongside your HP and Toshiba laptops — running your own `.gguf` models directly on-device with **no root, no VPS, no OpenAI/Gemini/paid APIs, and no laptop dependency**.

> **Honest Compatibility Note:** Android hardware varies widely across SoCs (Snapdragon, Dimensity, Helio, Exynos, Tensor, Unisoc, Kirin), RAM sizes, and OEM battery managers. Always run the built-in **pre-install compatibility check** (`python3 hambak_android_node.py check`) first — do not assume every Android device supports local LLM inference or hits the same speed. Real on-device testing is still required on each physical device model.

## Supported, Limited & Unsupported Devices

### Supported (Recommended)
- **Architecture / ABI:** 64-bit ARM64 (`arm64-v8a` / `aarch64`)
- **Android Version:** Android 8.0+ (API/SDK 26+)
- **Physical RAM:** 6 GB+ physical RAM (8–16+ GB ideal for phones & tablets)
- **Free Storage:** 5+ GB free internal storage (more if storing multiple models)
- **Form Factors:** Phones, foldables, and tablets (responsive offline chat UI adapts to screen width)
- **Source of Termux:** F-Droid build (not the outdated Play Store build)
- **Examples (not exhaustive):** Modern Qualcomm Snapdragon, MediaTek Dimensity/Helio ARM64, Samsung Exynos, Google Tensor, Unisoc T-series ARM64, and HiSilicon Kirin ARM64 devices meeting the RAM/storage requirements (e.g., Tecno Spark 40 Pro 5G is one test target, **not** required).

### Limited (Usable With Smaller Models)
- **Android 7.0 / 7.1 (SDK 24–25):** Minimum supported API level; newer Termux builds generally prefer Android 8.0+.
- **3–4 GB Physical RAM:** Ultra-tiny models only (`135M–1B Q4_K_M / Q2_K`, context `1024`).
- **Older ARMv8.0 CPUs** (without `DOTPROD` / `FP16` / `I8MM`): Installer automatically falls back to portable `armv8-a+simd`; generation will be slower.
- **2–5 GB Free Storage:** Enough for 1 small model only; keep at least 1.5 GB free for Android stability.
- **Aggressive OEM Battery Killers:** Set Battery Optimization for Termux to **Unrestricted** and keep wake-lock active.

### Unsupported (Blocked Cleanly by Installer)
- **32-bit Android** (`armeabi-v7a`, `armeabi`) or `x86` emulators/devices
- **Android 6.0 or older** (SDK `<24`)
- **Less than 2.5 GB physical RAM**
- **Less than 2 GB free internal storage**
- **Wear OS watches** or devices requiring GPU/CUDA/vLLM runtimes
- **iOS devices** (Termux/ARM64 binary kit is Android-only)

## Physical RAM vs Extended / Virtual RAM
Many Android brands market combined RAM using flash swap:
- **Samsung RAM Plus**, **Tecno/Infinix MemFusion**, **Xiaomi Memory Extension**, **OPPO/Realme DRE**, **Vivo Extended RAM**, etc.

**Extended/virtual RAM is swap on flash storage — NOT physical RAM.** HAMBAK automatically separates `MemTotal` (physical RAM) from `SwapTotal` (extended swap) and sizes models strictly using **physical RAM**:

| Physical RAM | Recommended GGUF Tier | Auto Context | Auto Threads | Auto Max Tokens |
| --- | --- | --- | --- | --- |
| `<2.5 GB` | Unsupported locally (use Studio + server) | — | — | — |
| `3–4 GB` | `135M–1B Q4_K_M / Q2_K` | `1024` | `2–3` | `256` |
| `6 GB` | `1B–3B Q4_K_M` | `2048` | `4` | `384` |
| `8 GB` | `1.5B–3B Q4_K_M` (`4B Q4` tight) | `2048` | `4` | `384` |
| `12 GB` | `3B–7B Q4_K_M` (watch thermals) | `4096` | `4–6` | `512` |
| `16+ GB` | `7B–8B Q4_K_M` (`14B Q3` tight) | `4096` | `4–6` | `512` |

## Quick Setup (Any Supported Android Phone or Tablet)
1. Install **Termux** from **F-Droid** (optionally **Termux:API** from F-Droid for live battery/temperature telemetry).
2. Download `hambak-android-ai-node.zip` from **HAMBAK Private AI Studio → Devices & Runtimes** (or **Models → Runtime Nodes**).
3. In Termux, extract and run the pre-install compatibility check or full installer:
   ```bash
   termux-setup-storage   # only needed once if ~/storage isn't linked
   pkg install -y unzip python
   mkdir -p ~/hambak-android-kit && unzip ~/storage/downloads/hambak-android-ai-node.zip -d ~/hambak-android-kit
   python3 ~/hambak-android-kit/hambak-android-ai-node/hambak_android_node.py check
   bash ~/hambak-android-kit/hambak-android-ai-node/install_android_termux.sh
   ```
   The installer inspects your device **first**, stops cleanly if unsupported, and automatically picks compatible ARM64 compiler flags (`I8MM+DOTPROD+FP16`, `DOTPROD+FP16`, `DOTPROD`, or portable `ARMv8-A+SIMD` fallback).
4. Set Android **Battery Optimization** for Termux to **Unrestricted**.
5. *(Optional for Studio sync)* In **HAMBAK Private AI Studio → Devices & Runtimes**, click **Register** on **Android Local AI Device** and paste the one-time `hbk_node_...` token into `~/hambak-ai/config.json` (`"node_token"`).
6. List & download a `.gguf` model sized for **your device's physical RAM** (verified by SHA-256):
   ```bash
   cd ~/hambak-ai
   python3 hambak_android_node.py models
   python3 hambak_android_node.py download 1
   ```
7. Start your device's independent AI runtime:
   ```bash
   bash ~/hambak-ai/start.sh
   ```

## Two Ways to Use It
- **100% Offline (no internet, no laptops, no VPS):** Open `http://127.0.0.1:8090` in Chrome/Firefox on your phone or tablet.
- **Synced with HAMBAK Private AI Studio:** Pick your registered **Android Local AI Device** in the chat runtime selector.

## Security
- `llama-server` binds strictly to `127.0.0.1:8089` (no open inbound port).
- All Studio communication is outbound HTTPS to `https://hambaktech.com.ng/api/node/v1/*` with a revocable `hbk_node_...` token.
- `config.json` is created with `chmod 600` inside Termux home storage.
- Corrupt or truncated downloads fail SHA-256 verification and are deleted immediately.
