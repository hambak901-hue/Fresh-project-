import SwiftUI

struct DiagnosticsView: View {
    let profile: IOSHardwareProfile
    let verdict: IOSCompatibilityVerdict
    let engineName: String
    let backendLinked: Bool
    let models: [LocalIOSModel]
    let onRefresh: () -> Void

    var body: some View {
        List {
            Section("Hardware Profile") {
                LabeledContent("Device", value: profile.deviceModel)
                LabeledContent("OS", value: profile.osVersion)
                LabeledContent("Arch / Cores", value: "\(profile.cpuArch) · \(profile.cpuCores)")
                LabeledContent("Physical RAM", value: String(format: "%.1f GB", profile.physicalRamGb))
                LabeledContent("Free Storage", value: String(format: "%.1f GB", profile.freeStorageGb))
                LabeledContent("Thermal", value: profile.thermalState)
            }

            Section("Compatibility & Engine") {
                LabeledContent("Status", value: verdict.status)
                LabeledContent("Recommended Models", value: verdict.recommendedModels)
                LabeledContent("Engine", value: engineName)
                LabeledContent("Backend Linked", value: backendLinked ? "Yes" : "No (link XCFramework in Xcode)")
            }

            Section("Local GGUF Models (\(models.count))") {
                if models.isEmpty {
                    Text("No local models downloaded yet.")
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(models) { model in
                        LabeledContent(model.filename, value: "\(model.sizeBytes / (1024 * 1024)) MB")
                    }
                }
            }

            Section {
                Button("Refresh Diagnostics", action: onRefresh)
            }
        }
    }
}
