import Foundation

public final class StudioSyncClient {
    private let serverBaseURL: URL
    private let nodeToken: String

    public init?(serverBaseURL: String, nodeToken: String) {
        guard let url = URL(string: serverBaseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))) else {
            return nil
        }
        self.serverBaseURL = url
        self.nodeToken = nodeToken
    }

    public func sendHeartbeat(
        profile: IOSHardwareProfile,
        verdict: IOSCompatibilityVerdict,
        loadedModels: [String],
        localModels: [LocalIOSModel]
    ) async -> Bool {
        let endpoint = serverBaseURL.appendingPathComponent("api/node/v1/heartbeat")
        var req = URLRequest(url: endpoint)
        req.httpMethod = "POST"
        req.setValue("Bearer \(nodeToken)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")

        let availableModels: [[String: Any]] = localModels.map { m in
            [
                "filename": m.filename,
                "size_mb": m.sizeBytes / (1024 * 1024),
                "standalone_llm": true,
                "lifecycle_state": loadedModels.contains(m.filename) ? "currently_loaded" : "ready_to_load"
            ]
        }

        let body: [String: Any] = [
            "runtime_version": "native-ios-1.2.0",
            "loaded_models": loadedModels,
            "queue_depth": 0,
            "hardware": [
                "device_class": "ios_local",
                "os_platform": "ios",
                "device_model": profile.deviceModel,
                "cpu_arch": profile.cpuArch,
                "cpu_cores": profile.cpuCores,
                "ram_total_gb": profile.physicalRamGb,
                "disk_free_gb": profile.freeStorageGb,
                "thermal_status": profile.thermalState,
                "battery_pct": profile.batteryPct as Any,
                "compatibility_status": verdict.status,
                "recommended_models": verdict.recommendedModels,
                "available_models": availableModels
            ]
        ]

        guard let data = try? JSONSerialization.data(withJSONObject: body) else {
            return false
        }
        req.httpBody = data

        do {
            let (_, resp) = try await URLSession.shared.data(for: req)
            if let http = resp as? HTTPURLResponse {
                return (200...299).contains(http.statusCode)
            }
            return false
        } catch {
            return false
        }
    }
}
