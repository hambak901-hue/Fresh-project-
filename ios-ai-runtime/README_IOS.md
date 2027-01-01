# HAMBAK iOS Local AI Runtime Companion (`ios-ai-runtime/`)

> **Build & Verification Status:** **Source Blueprint Ready — NOT Compiled or Signed.** Building an installable `.ipa` requires **macOS, Xcode 15+, and an Apple Developer signing identity / provisioning profile**, none of which are available in this Linux container.

## Immediate Browser Option (Works Today)
- Open HAMBAK Private AI Studio in **Safari 18+ (iOS 18+)** with **WebGPU enabled** to run local **WebLLM (MLC)** models directly in the browser with zero server GPU usage.

## Native Companion Architecture
- **`Sources/HambakAiCore/`**: Hardware profiler (physical RAM, thermal state, storage, battery), iOS jetsam-safe compatibility engine, Application Support `ModelManager` with `CryptoKit` SHA-256 verification, `LocalInferenceEngine` protocol + `LlamaXCFrameworkEngine` bridge, and `StudioSyncClient` posting `ios_local` heartbeats to `/api/node/v1/heartbeat`.
- **`Sources/HambakAiApp/`**: SwiftUI app displaying live device diagnostics, compatibility status, engine link state, and local model inventory.

## Building on macOS with Xcode
1. Generate the Xcode project with XcodeGen:
   ```bash
   brew install xcodegen
   cd ios-ai-runtime && xcodegen generate
   ```
2. Link a local inference backend:
   - **Option A (Recommended for GGUF):** Build or attach `llama.xcframework` with Metal GPU acceleration enabled (`GGML_METAL=ON`).
   - **Option B (Apple Silicon optimized):** Add the `mlx-swift` / `mlx-swift-examples` Swift Package.
3. Configure your Apple Developer Team ID, bundle identifier (`ng.com.hambaktech.airuntime.ios`), and provisioning profile for **TestFlight** or device deployment.
4. Keep `NSAllowsArbitraryLoads` set to `false` in `Info.plist` so external communication stays HTTPS-only.
