import Foundation

public struct IOSCompatibilityVerdict: Codable, Sendable {
    public let compatible: Bool
    public let status: String
    public let recommendedEngine: String
    public let recommendedModels: String
    public let reason: String
}

public enum CompatibilityEngine {
    public static func evaluate(_ profile: IOSHardwareProfile) -> IOSCompatibilityVerdict {
        if profile.cpuArch != "arm64" {
            return IOSCompatibilityVerdict(
                compatible: false,
                status: "unsupported_arch",
                recommendedEngine: "safari_webllm_or_remote",
                recommendedModels: "Use Always-On HAMBAK Server",
                reason: "Native Metal inference requires ARM64 Apple Silicon."
            )
        }
        let ram = profile.physicalRamGb
        if ram < 3.5 {
            return IOSCompatibilityVerdict(
                compatible: false,
                status: "insufficient_ram",
                recommendedEngine: "remote_only",
                recommendedModels: "Use Always-On HAMBAK Server",
                reason: String(format: "Only %.1f GB physical RAM detected; iOS jetsam limits prevent safe local GGUF loading.", ram)
            )
        }
        let models: String
        if ram >= 7.5 {
            models = "3B–4B Q4_K_M (Metal GPU / MLX or llama.cpp XCFramework)"
        } else if ram >= 5.5 {
            models = "1.5B–3B Q4_K_M"
        } else {
            models = "0.5B–1.5B Q4_K_M"
        }
        let status = profile.thermalState == "critical" ? "paused_thermal" : (profile.freeStorageGb < 2.0 ? "low_storage" : "compatible")
        return IOSCompatibilityVerdict(
            compatible: true,
            status: status,
            recommendedEngine: "metal_llama_cpp_or_mlx",
            recommendedModels: models,
            reason: String(format: "%.1f GB physical RAM, %.1f GB free storage, thermal=%@.", ram, profile.freeStorageGb, profile.thermalState)
        )
    }
}
