# Troubleshooting — HAMBAK Android AI v1.2.0

## `llama-server` Not Found
- Check `python3 ~/hambak-ai/hambak_android_node.py runtime-info`.
- Confirm `$HOME/hambak-build/build-android/bin/llama-server` or `~/hambak-ai/bin/llama-server` exists, or set `"llama_server_path"` in `~/hambak-ai/config.json`.

## Missing Shared Library (`CANNOT LINK EXECUTABLE`)
- Run `bash ~/hambak-ai/diagnostics_android.sh` to see `readelf -d` `NEEDED` libraries.
- Always launch through `bash ~/hambak-ai/start.sh` so `LD_LIBRARY_PATH` includes `~/hambak-ai/lib` and `$PREFIX/lib`.

## `Illegal Instruction (SIGILL)`
- An optimized `DOTPROD+FP16` or `I8MM` binary was placed on an older ARMv8.0 CPU.
- Switch to the portable `android-arm64-v8.0-neon` build profile.

## Startup Timeout / OOM Killed
- Check `~/hambak-ai/logs/llama-server.log`.
- Close background apps and pick a smaller model sized to **physical RAM** (ignore MemFusion/RAM Plus).
- Lower `context_size` to `1024` in `config.json`.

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
