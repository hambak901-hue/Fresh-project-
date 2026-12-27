#!/usr/bin/env bash
# Reproducible, zero-secret-leak build & signing script for HAMBAKTECH Android APK (v1.0.2+).
# Keeps passwords out of process arguments (uses env:/interactive prompt) and strictly enforces
# that the signing certificate SHA-256 fingerprint matches the active release key (hambak-release-v2).
#
# Usage (recommended — passwords entered interactively without echo):
#   ANDROID_SDK_ROOT=/path/to/sdk \
#   KEYSTORE_PATH=/path/to/hambak-release-v2.p12 \
#   KEYSTORE_ALIAS=hambak-release-v2 \
#   bash android-app/build_apk.sh
set -euo pipefail

EXPECTED_CERT_SHA256="2A:1A:C0:0D:69:48:0B:7B:0A:99:FB:F5:82:27:25:A4:11:6C:6C:72:47:20:4A:16:75:CB:2F:73:62:56:24:0C"

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "$ROOT_DIR/.." && pwd)"
BUILD_DIR="$ROOT_DIR/build"
OUT_APK="$REPO_DIR/public/downloads/hambaktech-v1.0.2.apk"

: "${ANDROID_SDK_ROOT:?Set ANDROID_SDK_ROOT}"
: "${KEYSTORE_PATH:?Set KEYSTORE_PATH}"
if [ ! -f "$KEYSTORE_PATH" ]; then
  echo "ERROR: Keystore not found at $KEYSTORE_PATH" >&2
  exit 1
fi

if [ -z "${KEYSTORE_PASS:-}" ]; then
  read -r -s -p "Enter keystore password (hidden): " KEYSTORE_PASS
  echo ""
fi
export KEYSTORE_PASS
if [ -z "${KEY_PASS:-}" ]; then
  export KEY_PASS="$KEYSTORE_PASS"
else
  export KEY_PASS
fi

trap 'unset KEYSTORE_PASS KEY_PASS' EXIT

BUILD_TOOLS="$(ls -d "$ANDROID_SDK_ROOT"/build-tools/* | sort -V | tail -n1)"
PLATFORM_JAR="$(ls "$ANDROID_SDK_ROOT"/platforms/android-34/android.jar 2>/dev/null || ls "$ANDROID_SDK_ROOT"/platforms/android-*/android.jar | sort -V | tail -n1)"

if [ -z "${KEYSTORE_ALIAS:-}" ]; then
  echo "Listing keystore aliases..."
  keytool -list -keystore "$KEYSTORE_PATH" -storepass:env KEYSTORE_PASS | grep -E "PrivateKeyEntry|trustedCertEntry" || true
  read -r -p "Enter key alias: " KEYSTORE_ALIAS
fi

rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/gen" "$BUILD_DIR/classes" "$BUILD_DIR/dex" "$BUILD_DIR/compiled" "$BUILD_DIR/assets"

if [ -f "$REPO_DIR/public/offline.html" ]; then
  cp "$REPO_DIR/public/offline.html" "$BUILD_DIR/assets/offline.html"
fi

echo "1/7 Compiling resources with aapt2..."
"$BUILD_TOOLS/aapt2" compile --dir "$ROOT_DIR/res" -o "$BUILD_DIR/compiled/res.zip"

echo "2/7 Linking manifest & resources..."
"$BUILD_TOOLS/aapt2" link \
  -o "$BUILD_DIR/unsigned.apk" \
  -I "$PLATFORM_JAR" \
  --manifest "$ROOT_DIR/AndroidManifest.xml" \
  --java "$BUILD_DIR/gen" \
  -A "$BUILD_DIR/assets" \
  "$BUILD_DIR/compiled/res.zip"

echo "3/7 Compiling Java sources (MainActivity + R)..."
javac --release 8 -cp "$PLATFORM_JAR" -d "$BUILD_DIR/classes" \
  "$ROOT_DIR/src/ng/com/hambaktech/app/MainActivity.java" \
  "$BUILD_DIR/gen/ng/com/hambaktech/app/R.java"

echo "4/7 Converting bytecode to DEX with d8..."
"$BUILD_TOOLS/d8" --lib "$PLATFORM_JAR" --min-api 24 --output "$BUILD_DIR/dex" \
  $(find "$BUILD_DIR/classes" -name '*.class')

echo "5/7 Packaging classes.dex & zipaligning..."
if command -v zip >/dev/null 2>&1; then
  (cd "$BUILD_DIR/dex" && zip -u "$BUILD_DIR/unsigned.apk" classes.dex)
else
  python3 -c "import zipfile; z=zipfile.ZipFile('$BUILD_DIR/unsigned.apk','a',zipfile.ZIP_DEFLATED); z.write('$BUILD_DIR/dex/classes.dex','classes.dex'); z.close()"
fi
"$BUILD_TOOLS/zipalign" -f -p 4 "$BUILD_DIR/unsigned.apk" "$BUILD_DIR/aligned.apk"

echo "6/7 Signing release APK with apksigner (using env: vars — no password on CLI)..."
"$BUILD_TOOLS/apksigner" sign \
  --ks "$KEYSTORE_PATH" \
  --ks-key-alias "$KEYSTORE_ALIAS" \
  --ks-pass "env:KEYSTORE_PASS" \
  --key-pass "env:KEY_PASS" \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "$OUT_APK" \
  "$BUILD_DIR/aligned.apk"

echo "7/7 Verifying signature & certificate match against active release key..."
"$BUILD_TOOLS/apksigner" verify --verbose --print-certs "$OUT_APK"
ACTUAL_SHA256="$("$BUILD_TOOLS/apksigner" verify --print-certs "$OUT_APK" | awk -F': ' '/certificate SHA-256 digest/{print toupper($2); exit}' | sed 's/../&:/g; s/:$//')"
ACTUAL_CLEAN="$(echo "$ACTUAL_SHA256" | tr -d ':' | tr '[:lower:]' '[:upper:]')"
EXPECTED_CLEAN="$(echo "$EXPECTED_CERT_SHA256" | tr -d ':' | tr '[:lower:]' '[:upper:]')"

if [ "$ACTUAL_CLEAN" != "$EXPECTED_CLEAN" ]; then
  echo "FATAL: Certificate SHA-256 mismatch!" >&2
  echo "  Expected: $EXPECTED_CERT_SHA256" >&2
  echo "  Got     : $ACTUAL_SHA256" >&2
  rm -f "$OUT_APK"
  echo "Deleted mismatched APK. Do NOT upload." >&2
  exit 2
fi

echo "Certificate match VERIFIED."
"$BUILD_TOOLS/aapt2" dump badging "$OUT_APK" | head -n 30

APK_SHA256="$(sha256sum "$OUT_APK" | awk '{print $1}')"
APK_BYTES="$(wc -c < "$OUT_APK" | tr -d ' ')"
APK_KB="$(( (APK_BYTES + 1023) / 1024 )) KB"

cat > "$REPO_DIR/public/downloads/app-version.json" <<JSON
{
  "available": true,
  "android": {
    "available": true,
    "version_code": 3,
    "latest_version_code": 3,
    "min_version_code": 3,
    "version_name": "1.0.2",
    "download_url": "https://hambaktech.com.ng/downloads/hambaktech-v1.0.2.apk",
    "size_label": "${APK_KB}",
    "min_android": "Android 7.0+",
    "force_update": false,
    "reinstall_required": true,
    "cert_sha256": "${EXPECTED_CERT_SHA256}",
    "release_notes": "HAMBAKTECH v1.0.2: Full camera, microphone, speech dictation, notification, and media/file permission support on Android 7-15, improved offline recovery, and security hardening. One-time upgrade: uninstall the old app first, then install v1.0.2 and log back in (all server data & wallet balances remain safe).",
    "size_bytes": ${APK_BYTES},
    "sha256": "${APK_SHA256}"
  },
  "pwa": {
    "version": "1.0.3"
  }
}
JSON

echo "Generated: $REPO_DIR/public/downloads/app-version.json (force_update=false until live APK is verified)"
echo "APK SHA-256: $APK_SHA256 ($APK_BYTES bytes)"

