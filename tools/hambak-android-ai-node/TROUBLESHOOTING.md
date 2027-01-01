# Troubleshooting — HAMBAK Android AI v1.2.2

## `no backends are loaded` / `no CPU backend found`
- This is **not** a corrupt GGUF file. In `llama.cpp` b13870, `ggml_backend_load_all()` only scans the directory containing `llama-server` (`~/hambak-ai/bin/`), and `GGML_BACKEND_PATH` expects a **single `.so` file**, not a directory.
- Confirm all 7 `libggml-cpu-android_*.so` files and 6 core `.so` libs live in `~/hambak-ai/bin/` alongside `llama-server`.
- Run `bash install_android_termux.sh` (it migrates any stale split `.so` files from `lib/` into `bin/`), then run `unset GGML_BACKEND_PATH`.
- Verify with `python3 ~/hambak-ai/hambak_android_node.py verify-runtime`.

## Port `8090` Already In Use
- Another `hambak_android_node.py` agent instance is already running. Stop it (`pkill -f hambak_android_node.py` or `Ctrl+C` in its Termux session) before running `bash ~/hambak-ai/start.sh`.

## `llama-server` Not Found
- Check `python3 ~/hambak-ai/hambak_android_node.py verify-runtime`.
- Confirm `~/hambak-ai/bin/llama-server` exists, or run `python3 ~/hambak-ai/hambak_android_node.py install-runtime --force`.

## Missing Shared Library (`CANNOT LINK EXECUTABLE`)
- Run `bash ~/hambak-ai/diagnostics_android.sh` to inspect `bin/` and `readelf -d` `NEEDED` libraries.
- Always launch through `bash ~/hambak-ai/start.sh` so `LD_LIBRARY_PATH` puts `~/hambak-ai/bin` first.

## `Illegal Instruction (SIGILL)`
- An optimized `DOTPROD+FP16` or `I8MM` binary was placed on an older ARMv8.0 CPU.
- Ensure the official multi-ISA universal runtime is installed in `bin/` so GGML auto-selects the safest backend.

## Startup Timeout / OOM Killed
- Check `~/hambak-ai/logs/llama-server.log`.
- Close background apps and pick a smaller model sized to **free physical RAM** (ignore MemFusion/RAM Plus extended RAM).
- For 7.5 GB physical RAM phones with ~2.8 GB free, validate first with `0.5B–1.5B Q4_K_M` or lower `context_size` to `1024` in `config.json`.

## Thermal Pause or Low Battery Pause
- At `>= 42°C`, threads automatically throttle to `2`.
- At `>= 49°C` (or `<= 12%` unplugged), new jobs pause automatically to protect the device.

## Download Interrupted
- Simply re-run `python3 hambak_android_node.py download <id>`; partial `.part` files resume automatically via HTTP `Range`.

## Packaging the Verified TECNO KM6 Build
```bash
bash ~/hambak-ai/package_prebuilt_android.sh "$HOME/hambak-build/build-android/bin/llama-server" android-arm64-v8.2-dotprod-fp16
```
Upload the generated archive to `public/downloads/runtimes/android-arm64-v8.2-dotprod-fp16/` and merge `runtime-manifest-entry.json` into `public/downloads/runtimes/manifest.json`.

## Node Goes Offline When Termux Is Minimized / Screen Off
- Start via the supervised daemon: `bash ~/hambak-ai/start.sh daemon` (keeps `supervisor.lock`, refreshes `termux-wake-lock`, and shows an ongoing notification when `Termux:API` is installed).
- Run `python3 ~/hambak-ai/hambak_android_node.py status` — if `last_stop_reason` reports *Unexpected stop detected*, Android Force Stop, Low Memory Killer, or OEM battery optimization terminated Termux.
- Run `python3 ~/hambak-ai/hambak_android_node.py battery-guide` and configure **Unrestricted** battery, disable *Pause app activity if unused*, and allow Termux in your OEM Auto-start manager (e.g., TECNO/Infinix Phone Master → Auto-start & Battery Lab).
- On Android 12+, if child processes are still killed, enable Developer Options → **Disable child process restrictions** (Android 14+).
- Android **Force Stop** or swiping Termux away with strict OEM cleaners always terminates non-system apps until reopened; optional `Termux:Boot` recovery can be enabled with `python3 ~/hambak-ai/hambak_android_node.py enable-boot`.

## HTTP 401 / Auth Required (Local Model Still Works)
- In Studio → Devices → **New Key → Copy API Key**, copy the **full** `hbk_node_...` key (never the masked `…` prefix hint).
- Run `python3 ~/hambak-ai/hambak_android_node.py set-token` — it writes `config.json` atomically (`chmod 600`) and triggers immediate hot-reload without stopping `llama-server` or unloading your GGUF model.
