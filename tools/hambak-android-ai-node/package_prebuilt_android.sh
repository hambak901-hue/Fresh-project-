#!/usr/bin/env bash
# HAMBAK Android Runtime Packager — verifies & packages a compiled llama-server binary
# (e.g., TECNO KM6 Termux build at $HOME/hambak-build/build-android/bin/llama-server)
# together with any required non-system shared libraries and a SHA-256 manifest entry.
set -euo pipefail

BIN_PATH="${1:-$HOME/hambak-build/build-android/bin/llama-server}"
PROFILE_ID="${2:-android-arm64-v8.2-dotprod-fp16}"
OUT_DIR="${3:-./dist-runtime/$PROFILE_ID}"
VERSION="${4:-1.3.0-dev}"

if [ ! -f "$BIN_PATH" ]; then
  echo "[ERROR] Executable not found: $BIN_PATH" >&2
  echo "Usage: bash package_prebuilt_android.sh <path-to-llama-server> [profile_id] [out_dir] [version]" >&2
  exit 1
fi

mkdir -p "$OUT_DIR/pkg/bin" "$OUT_DIR/pkg/lib"
cp -f "$BIN_PATH" "$OUT_DIR/pkg/bin/llama-server"
chmod 755 "$OUT_DIR/pkg/bin/llama-server"

BIN_DIR="$(cd "$(dirname "$BIN_PATH")" && pwd)"
DEPS_FILE="$OUT_DIR/needed_libs.txt"
: > "$DEPS_FILE"

if command -v readelf >/dev/null 2>&1; then
  readelf -d "$BIN_PATH" 2>/dev/null | awk -F'[][]' '/NEEDED/{print $2}' > "$DEPS_FILE" || true
elif command -v ldd >/dev/null 2>&1; then
  ldd "$BIN_PATH" 2>/dev/null | awk '{print $1}' > "$DEPS_FILE" || true
fi

# System Android Bionic libraries provided by every Android device (do not bundle)
SYSTEM_LIBS_RE='^(libc\.so|libm\.so|libdl\.so|liblog\.so|libandroid\.so|libz\.so|libvulkan\.so|libOpenCL\.so|ld-android\.so)'
COPIED_LIBS=0

if [ -s "$DEPS_FILE" ]; then
  while IFS= read -r lib; do
    [ -z "$lib" ] && continue
    if echo "$lib" | grep -Eq "$SYSTEM_LIBS_RE"; then
      continue
    fi
    for search_dir in "$BIN_DIR" "$BIN_DIR/../lib" "${PREFIX:-/data/data/com.termux/files/usr}/lib" "/usr/local/lib"; do
      if [ -f "$search_dir/$lib" ]; then
        cp -L -f "$search_dir/$lib" "$OUT_DIR/pkg/lib/$lib"
        chmod 755 "$OUT_DIR/pkg/lib/$lib"
        COPIED_LIBS=$((COPIED_LIBS + 1))
        break
      fi
    done
  done < "$DEPS_FILE"
fi

# Self-test version on matching host (non-fatal if cross-packaging)
VER_OUT="$("$OUT_DIR/pkg/bin/llama-server" --version 2>&1 | head -n 5 || echo 'skipped-cross-host')"
echo "$VER_OUT" > "$OUT_DIR/version_check.txt"

ARCHIVE_NAME="llama-server-${PROFILE_ID}.tar.gz"
ARCHIVE_PATH="$OUT_DIR/$ARCHIVE_NAME"
tar -C "$OUT_DIR/pkg" -czf "$ARCHIVE_PATH" bin lib

SIZE_BYTES="$(wc -c < "$ARCHIVE_PATH" | tr -d ' ')"
if command -v sha256sum >/dev/null 2>&1; then
  SHA256="$(sha256sum "$ARCHIVE_PATH" | awk '{print $1}')"
else
  SHA256="$(python3 -c "import hashlib,sys;print(hashlib.sha256(open(sys.argv[1],'rb').read()).hexdigest())" "$ARCHIVE_PATH")"
fi

python3 - "$PROFILE_ID" "$VERSION" "$ARCHIVE_NAME" "$SIZE_BYTES" "$SHA256" "$COPIED_LIBS" "$DEPS_FILE" "$OUT_DIR/runtime-manifest-entry.json" <<'PY'
import json, sys, pathlib
profile_id, version, archive, size_b, sha256, copied_libs, deps_path, out_path = sys.argv[1:9]
deps = [l.strip() for l in pathlib.Path(deps_path).read_text(encoding="utf-8", errors="ignore").splitlines() if l.strip()]
entry = {
    "id": profile_id,
    "version": version,
    "platform": "android",
    "abi": "arm64-v8a",
    "cpu_arch": "arm64",
    "filename": archive,
    "download_url": f"/downloads/runtimes/{profile_id}/{archive}",
    "size_bytes": int(size_b),
    "sha256": sha256,
    "shared_libs_bundled": int(copied_libs) > 0,
    "bundled_lib_count": int(copied_libs),
    "needed_libs": deps,
    "status": "ready",
    "inference_verified": False,
}
pathlib.Path(out_path).write_text(json.dumps(entry, indent=2) + "\n", encoding="utf-8")
print(f"[OK] Packaged {archive} ({size_b} bytes, sha256={sha256[:16]}..., bundled_libs={copied_libs})")
print(f"[OK] Manifest entry written to {out_path}")
PY
