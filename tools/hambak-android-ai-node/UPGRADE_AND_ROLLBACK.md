# Upgrade & Rollback Guide (v1.2.x → v1.2.2)

## Upgrading Safely
1. Stop any running `hambak_android_node.py` or `llama-server` process (`Ctrl+C`).
2. Extract the v1.2.2 kit and run `install_android_termux.sh`:
   - Existing `~/hambak-ai/config.json` (including your `node_token`) is **preserved** and locked to `0600`.
   - Existing `~/hambak-ai/models/*.gguf` files are **preserved**.
   - All 6 core `.so` libs and 7 `libggml-cpu-android_*.so` backends are installed **co-located in `~/hambak-ai/bin/`** (matching upstream `llama.cpp` b13870 so `ggml_backend_load_all()` discovers them). Stale split `.so` copies in `lib/` are automatically migrated/cleaned.
   - Any separate `$HOME/hambak-build/build-android/bin/llama-server` build is **never overwritten or substituted**.
3. Previous `bin/`, `lib/`, and agent scripts/manifests are automatically backed up to `~/hambak-ai/backups/runtime-prev/` (including `agent/`).

## Rolling Back a Prebuilt Runtime Binary
```bash
cd ~/hambak-ai
rm -rf bin lib && cp -a backups/runtime-prev/bin ./bin && cp -a backups/runtime-prev/lib ./lib
[ -d backups/runtime-prev/agent ] && cp -a backups/runtime-prev/agent/. ./
python3 hambak_android_node.py verify-runtime
```

## Clean Uninstall
- Keep downloaded `.gguf` models (default):
  ```bash
  bash ~/hambak-ai/uninstall_android.sh
  ```
- Remove everything including models:
  ```bash
  bash ~/hambak-ai/uninstall_android.sh --purge-models
  ```
