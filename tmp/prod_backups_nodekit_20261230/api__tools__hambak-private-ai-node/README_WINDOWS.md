# HAMBAK Private AI Node — Windows CPU Guide

Run your own private LLMs on your **existing Windows PC (CPU-only)** with **zero GPU purchase**, **zero paid AI APIs**, and **no open router ports**. Both your **laptop browser** and your **Android phone** use the same running PC automatically via `https://hambaktech.com.ng`.

## 1. Quick Start (5 Minutes)
1. Install **Python 3.9+** if not already installed.
2. Right-click `setup_windows.ps1` → **Run with PowerShell**.
   - Checks your CPU, free RAM, and free disk space.
   - Guides you to extract `llama-server.exe` (official `llama.cpp` Windows CPU build: `win-avx2-x64` for most modern Intel/AMD CPUs, or `win-noavx-x64` for older CPUs) into `.\bin\`.
3. In **Private AI Studio → Model management → Runtime nodes**:
   - Register a new node with adapter **HAMBAK Private AI Node (Windows CPU Pull Queue)**.
   - Copy the one-time `hbk_node_...` credential into `config.json` as `"node_token"`.
4. Place your first small test model into `.\models\`:
   - Start with **`SmolLM2-135M-Instruct-Q2_K.gguf`** (~84 MB) — fast CPU smoke test.
   - Once working, switch `"active_model_file"` to **`qwen2.5-coder-3b-instruct-q5_0.gguf`** (~2.22 GB) for coding & real answers (use `context_size: 2048` on 8 GB RAM PCs).
5. Double-click **`start_hambak_node.bat`**.
   - Open `http://127.0.0.1:8090` to view live online/offline state, CPU/RAM, active model, heartbeat, and tok/s.
   - Open **https://hambaktech.com.ng** on your laptop or Android phone → Private AI Studio → chat streams directly from your PC!

## 2. Existing Models Assessment
| Model | Size | Type | Notes |
| --- | --- | --- | --- |
| `SmolLM2 135M Instruct Q2_K` | ~84 MB | Complete text LLM | **Best first CPU smoke test.** Very low RAM, fast response. Apache 2.0. |
| `qwen2.5-coder-3b-instruct-q5_0` | ~2.22 GB | Complete coding LLM | **Primary coding/Studio model.** Good CPU quality with 8+ GB RAM. Check Qwen Research/Apache license. |
| `mmproj-DeepSeek-V4.1-Flash-1017-BF16` | ~927 MB | **Vision projector (`mmproj`)** | **NOT a standalone LLM.** Cannot answer chat/coding prompts by itself. `hambak_node.py` blocks loading it directly. |

## 3. Runtime Assessment (`llama.cpp` vs `Ollama` vs `vLLM`)
- **`llama.cpp` (Recommended — Primary):** Best CPU-only Windows compatibility, zero background service bloat, direct `.gguf` loading, tiny memory footprint.
- **`Ollama` (Optional Alternative):** Convenient wrapper over `llama.cpp` for Windows if you prefer `ollama pull`. Requires Ollama Windows installer.
- **`vLLM` (Not Suitable Here):** Requires Linux/WSL2 + dedicated NVIDIA CUDA GPU. Do not use on CPU-only Windows.

## 4. Security Guarantees
- **No inbound public port** — your PC only makes outbound HTTPS requests to `https://hambaktech.com.ng/api/node/v1/*`.
- **No secrets exposed** — production `.env`, customer PII, and wallet tables are never sent to the node.
- **No silent cloud fallback** — when your PC is off (no heartbeat for >60s), the website honestly reports **Offline**.
