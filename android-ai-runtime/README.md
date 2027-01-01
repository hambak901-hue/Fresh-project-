# HAMBAK Universal Android AI Runtime (Native Kotlin + llama.cpp JNI Scaffold)

This is the standalone native Android app scaffold for running **local `.gguf` models directly on compatible ARM64 Android phones and tablets** with `llama.cpp` JNI — no root, no VPS, no OpenAI/Gemini/paid APIs, and no laptop dependency.

> **Important Build Note:** Compiling a signed APK / `libllama.so` requires **Android Studio, JDK 17, Android SDK 34, and Android NDK (r26+)**, which are not installed in this web environment. To run AI on any compatible Android phone or tablet **today**, use the universal Termux kit at `tools/hambak-android-ai-node/` (downloadable from Private AI Studio → Devices & Runtimes).

## How to Build the APK (Android Studio or CI)
1. Clone `llama.cpp` into the native dependency folder:
   ```bash
   git clone --depth 1 https://github.com/ggml-org/llama.cpp.git android-ai-runtime/app/src/main/cpp/third_party/llama.cpp
   ```
2. Open `android-ai-runtime/` in **Android Studio** (JDK 17, NDK r26+, CMake 3.22+).
3. Let Gradle sync, then build:
   ```bash
   ./gradlew assembleRelease
   ```
4. Sign with your release keystore stored safely outside source control (never commit keystores or passwords).

## Universal Hardware Sizing Rule (All Android OEMs)
- Minimum target: **ARM64 (`arm64-v8a`)**, **Android 8.0+ (SDK 26+)**, **≥2.5 GB physical RAM** (6 GB+ recommended), **≥2 GB free storage** (5 GB+ recommended).
- Always count **physical RAM only** — ignore OEM extended/virtual RAM (Samsung RAM Plus, Tecno/Infinix MemFusion, Xiaomi Memory Extension, OPPO/Realme DRE, Vivo Extended RAM).
- Store downloaded `.gguf` files in app-scoped storage (`getExternalFilesDir("models")`) with SHA-256 verification before loading.
