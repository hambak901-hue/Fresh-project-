# HAMBAK Always-On Private AI Server (Ubuntu Linux VPS)

This kit deploys a **24/7, laptop-independent** `llama.cpp` inference server owned and controlled by HAMBAK.
Once running, your **Android phone**, **HP laptop**, and **Toshiba laptop** all run AI inference even when both laptops are completely switched off.

## Why shared cPanel cannot run this
The existing `hambaktech.com.ng` cPanel server (PHP 8.3 + MySQL 8.0) is designed as the **control plane**, model registry, authentication gateway, and pull queue. Shared hosting cannot run persistent `llama-server` daemons with gigabytes of RAM or CPU threads.

## Recommended VPS Tiers (No VPS is purchased automatically)
| Tier | Specs | Typical Models | Est. Cost |
| --- | --- | --- | --- |
| Starter CPU VPS | 4 vCPU, 8 GB RAM, 80 GB NVMe | SmolLM2 135M, 1B–3B Q4_K_M | $6–$18 / month |
| Recommended CPU VPS | 8 vCPU, 16–32 GB RAM, 160 GB NVMe | Qwen2.5-Coder 3B–7B, Llama 3.2 3B–8B Q4_K_M | $18–$45 / month |
| Dedicated GPU VPS | 1× L4 / A4000 / RTX 4090 (16–24 GB VRAM) | Fast multi-user 7B–14B, up to 32B quantized | $120–$350 / month |

## Security Architecture
- **Zero inbound ports:** `llama-server` listens only on `127.0.0.1:8089`. The connector polls `https://hambaktech.com.ng/api/node/v1/*` outbound over HTTPS with a dedicated `hbk_node_` token.
- **No paid cloud AI fallback:** All inference runs strictly on your own open-weight `.gguf` files.
- **Dedicated unprivileged user:** Runs as `hambak-ai` with systemd sandboxing (`ProtectSystem=strict`, `NoNewPrivileges=true`, `PrivateTmp=true`).

## Quick Setup
1. Provision an Ubuntu 22.04 or 24.04 LTS VPS (see tiers above).
2. Copy both `tools/hambak-always-on-server/` and `tools/hambak-private-ai-node/hambak_node.py` to the VPS.
3. Run the installer:
   ```bash
   sudo bash tools/hambak-always-on-server/install_ubuntu_llama.sh
   ```
4. In **Private AI Studio → Devices & runtimes**, register a new **Always-On HAMBAK Server** node and copy its one-time token.
5. Edit `/etc/hambak-ai/config.json` (root-owned, mode `0640`) and paste the token into `"node_token"`.
6. Download or copy a standalone text `.gguf` model into `/var/lib/hambak-ai/models/`.
   You can pull directly from your private Model Library using the authenticated node endpoint:
   ```bash
   curl -L -H "Authorization: Bearer YOUR_HBK_NODE_TOKEN" \
     "https://hambaktech.com.ng/api/node/v1/models/mdl_a132d0dee8122f8c/download" \
     -o /var/lib/hambak-ai/models/SmolLM2-135M-Instruct-Q2_K.gguf
   ```
   *(Do NOT load `mmproj-DeepSeek-*.gguf` as the active chat model — it is a CLIP vision projector, not a standalone text LLM.)*
7. Start the service:
   ```bash
   sudo systemctl enable --now hambak-ai-node
   sudo journalctl -u hambak-ai-node -f
   ```
8. Verify in **Private AI Studio → Devices & runtimes** that **Always-On HAMBAK Server** shows **Online / Accepting tasks**.

## Optional Android On-Device Runtime (Advanced)
- Do **NOT** run the Windows kit (`setup_windows.ps1` / `.bat`) on Android.
- Recommended Android mode: use the HAMBAK mobile web interface / PWA connected to the Always-On Server above.
- Optional local mode: Termux + `llama.cpp` ARM64 running `hambak_node.py` with `HAMBAK_DEVICE_CLASS=android_local` (requires 6–8+ GB RAM for small 135M–1B Q4 models).
