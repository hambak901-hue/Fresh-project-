# HAMBAK Universal Android & iOS Local AI Runtime — Release v1.2.0

## 1. Security Notice
**Rotate any previously exposed cPanel / SFTP password immediately.** Never paste live hosting passwords into chat, commit them to source control, or embed them in configuration files. Use environment variables (`CPANEL_*`, `SFTP_*`) only when running `scripts/deploy_to_cpanel.mjs`.

## 2. Deliverables Included in v1.2.0

### Ready-to-Download Android Runtime Packages
- **Complete All-in-One Bundle (Recommended):**
  - File: `public/downloads/hambak-android-ai-runtime-complete-v1.2.0-arm64.tar.gz`
  - Size: `79,877,309` bytes (`76.2 MB`)
  - SHA-256: `569ef850ca01f7feeb33ea8f6fb8ba2598df11de676d654fefe619cbe881b81b`
  - Contains all 11 v1.2.0 kit files **plus** the complete prebuilt official `ggml-org/llama.cpp` `b13870` Android ARM64 runtime (15 files in `bin/`: `llama-server`, `LICENSE`, core `.so` libraries, and all 7 runtime-dispatched ARM64 CPU ISA backends covering ARMv8.0 through ARMv9.2).
  - Compiled by official upstream CI with Android NDK r29, Clang 21.0.0, LLD 21.0.0, API 28+ (Android 9.0+). Self-contained Bionic dependencies only (zero `libc++_shared.so`, zero Termux-specific paths).
- **Standalone Hosted Engine Archive:**
  - ID: `android-arm64-universal-b13870`
  - File: `public/downloads/runtimes/android-arm64-universal-b13870/llama-server-android-arm64-universal-b13870.tar.gz`
  - Endpoint: `GET /api/node/v1/runtime/download/android-arm64-universal-b13870` (HTTP `Range` `206`, `X-Hambak-SHA256`)
  - Size: `79,840,765` bytes (`76.1 MB`)
  - SHA-256: `4dc26f5aadaa51e31c548126242dd6932e6144f2521c9bea64ca4fb4e5f34444`
- **Lightweight Management Kit ZIP (for devices already hosting `llama-server`):**
  - File: `public/downloads/hambak-android-ai-node-v1.2.0.zip`
  - Size: `34,266` bytes (`34.3 KB`)
  - SHA-256: `12ab80bffa7cba3c5976db88e98432746c86fa557a86d283874c13cd7a113c39`
- **Release Manifest:** `public/downloads/RELEASE_MANIFEST_v1.2.0.json`

### Kit, Backend & UI Features
- **Android AI Kit (`tools/hambak-android-ai-node/`):**
  - Installs bundled `bin/*` directly with no compilation or download required; falls back to existing `$HOME/hambak-build/build-android/bin/llama-server` or automatic `install-runtime` (with upstream fallback URL + SHA-256 verification).
  - Interactive first-time token prompt writes `config.json` with `0600` permissions (no manual JSON editing).
  - Physical-RAM-only model sizing (ignores swap/virtual RAM), resumable HTTP `Range` downloads with SHA-256 verification, model-mismatch refusal, thermal throttle/pause, battery and storage floors, crash backoff, and an offline local chat UI at `http://127.0.0.1:8090`.
- **Versioned Runtime Distribution & APIs:**
  - PHP backend (`RuntimeBinaryCatalogService.php`, `RuntimeRouterService.php`) aligned with Express preview parity (`server/routes/privateAiStudio.ts`, `server.ts`) for `/api/admin/ai/{devices,runtime/select,runtime/binaries,android-kit/download}` and `/api/node/v1/*`.
  - Note: PHP CLI (`php -l`) is unavailable in the build sandbox, so PHP syntax checks must be confirmed on the target server or local PHP environment before production rollout.
- **Private AI Studio UI (`StudioDevicesView.tsx`, `StudioChatView.tsx`):**
  - Primary **Complete Runtime + Engine (76 MB)** download button, secondary **Kit Only (.zip)** button, direct engine archive download links for available catalogue artifacts, `ios_local` slot, and clear local vs. remote inference labels.
- **Native Projects (Status & Honest Limitations):**
  - `android-ai-runtime/`: Native APK is **not built** (Android SDK/NDK unavailable in sandbox). Earlier `android-ai-runtime/app/` source files were deleted in an external workspace session. Existing `android-app/` and signed wrapper APKs (`hambaktech-v1.0.0.apk`–`v1.0.2.apk`) remain untouched.
  - `ios-ai-runtime/`: Source blueprint only (requires macOS, Xcode, and Apple signing to produce an IPA). Browser-based Safari 18+ WebLLM remains available immediately.

## 3. Verification Status
- **Verified in sandbox:**
  - Official `b13870` Android ARM64 archive SHA-256 and all 14 ELF binaries/libraries checked with `file`/`readelf` (self-contained Bionic + bundled sibling `.so` only).
  - Complete bundle, standalone engine archive, and kit ZIP SHA-256 checksums verified.
  - Installer layout, permissions (`0600` config, `0755` binaries), and ELF architecture detection tested on x86_64 host.
  - Automated simulation tests (`scripts/tests/test_android_kit_v1_2.py`, `scripts/tests/test_runtime_distribution.mjs`), Express live HTTP `Range` `206` check, TypeScript lint, and production Vite build.
- **Pending physical-device / external verification:**
  - Real ARM64 execution of `llama-server`, GGUF model download, local token generation, and airplane-mode chat on the TECNO KM6 (`gguf_inference_physically_verified: false`).
  - Native Android APK build, iOS IPA build, PHP CLI `php -l`, and live cPanel deployment.

## 4. Simple Physical-Device Testing Guide (No Compiling, No Config Editing)
1. **Download:** Open Private AI Studio → Devices & Runtimes and tap **Complete Runtime + Engine (76 MB)**.
2. **Install:** In Termux, run the installer from the extracted package (`tar -xzf ~/storage/downloads/hambak-android-ai-runtime-complete-v1.2.0-arm64.tar.gz && cd hambak-android-ai-runtime && bash install_android_termux.sh`). No CMake, compiling, or file moving is required.
3. **Connect:** When prompted during installation, paste the node token from Private AI Studio (or press Enter to skip for offline-only testing).
4. **Download a Model:** Open `http://127.0.0.1:8090` in your phone browser after starting the node (`bash ~/hambak-ai/start.sh`) and pick a recommended small GGUF model that fits your physical RAM (e.g., 1B–3B `Q4_K_M`).
5. **Test AI Locally:** Send a short prompt in the local chat page at `http://127.0.0.1:8090` and verify a reply is generated alongside local speed/RAM stats.
6. **Test Offline:** Turn on Airplane Mode, send another prompt at `http://127.0.0.1:8090`, and confirm it still responds without internet access.
7. **If Anything Fails:** Send a screenshot of the error message, the output shown in Private AI Studio → Devices & Runtimes, and your Android/model info so we can fix it immediately.

## 5. Deploying to Production cPanel (After Approval)
1. Build locally: `npm run build`.
2. Preview safely: `node scripts/deploy_to_cpanel.mjs --dry-run`.
3. Provide `SFTP_*` / `CPANEL_*` via environment variables only (never hardcoded) and deploy.
4. Confirm live endpoints: `GET /api/node/v1/runtime/manifest`, `GET /api/admin/ai/runtime/binaries`, `GET /api/admin/ai/devices`, and `GET /api/admin/ai/android-kit/download`.

## 6. Rollback Procedure
- **Android Kit:** Keep previous `config.json` and `models/`; restore previous kit files from `~/hambak-ai/backups/`. Runtime updates automatically roll back from `bin.bak/` if the `--version` self-test fails.
- **Server:** Restore previous PHP files and `public/downloads/runtimes/manifest.json` from cPanel backup; no destructive database migrations were introduced.
