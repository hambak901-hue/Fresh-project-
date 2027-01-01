# Upgrade & Rollback Guide (v1.1.0 → v1.2.0)

## Upgrading Safely
1. Stop any running `hambak_android_node.py` or `llama-server` process (`Ctrl+C`).
2. Extract the v1.2.0 kit and run `install_android_termux.sh`:
   - Existing `~/hambak-ai/config.json` (including your `node_token`) is **preserved** and locked to `0600`.
   - Existing `~/hambak-ai/models/*.gguf` files are **preserved**.
   - Existing `$HOME/hambak-build/build-android/bin/llama-server` is **copied, never deleted or modified**.
3. If upgrading a prebuilt binary via `python3 hambak_android_node.py install-runtime --force`, the previous `bin/` folder is automatically backed up to `~/hambak-ai/bin.bak/`.

## Rolling Back a Prebuilt Runtime Binary
```bash
cd ~/hambak-ai
rm -rf bin && mv bin.bak bin
python3 hambak_android_node.py runtime-info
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
