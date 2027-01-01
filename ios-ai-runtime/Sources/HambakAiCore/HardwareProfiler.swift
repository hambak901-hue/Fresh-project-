import Foundation
#if canImport(UIKit)
import UIKit
#endif

public struct IOSHardwareProfile: Codable, Sendable {
    public let deviceModel: String
    public let osVersion: String
    public let cpuArch: String
    public let cpuCores: Int
    public let physicalRamGb: Double
    public let freeStorageGb: Double
    public let thermalState: String
    public let batteryPct: Int?
    public let metalSupported: Bool
}

public enum HardwareProfiler {
    public static func probe() -> IOSHardwareProfile {
        let info = ProcessInfo.processInfo
        let ramGb = Double(info.physicalMemory) / (1024.0 * 1024.0 * 1024.0)
        let cores = max(1, info.processorCount)

        let thermal: String
        switch info.thermalState {
        case .nominal: thermal = "nominal"
        case .fair: thermal = "fair"
        case .serious: thermal = "serious"
        case .critical: thermal = "critical"
        @unknown default: thermal = "unknown"
        }

        let freeStorageGb: Double = {
            let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
            guard let url,
                  let values = try? url.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]),
                  let bytes = values.volumeAvailableCapacityForImportantUsage else {
                return 0.0
            }
            return Double(bytes) / (1024.0 * 1024.0 * 1024.0)
        }()

        #if canImport(UIKit)
        UIDevice.current.isBatteryMonitoringEnabled = true
        let rawBatt = UIDevice.current.batteryLevel
        let batteryPct: Int? = rawBatt >= 0 ? Int(rawBatt * 100.0) : nil
        let deviceModel = UIDevice.current.model
        let osVersion = "\(UIDevice.current.systemName) \(UIDevice.current.systemVersion)"
        #else
        let batteryPct: Int? = nil
        let deviceModel = "macOS Host"
        let osVersion = info.operatingSystemVersionString
        #endif

        #if arch(arm64)
        let cpuArch = "arm64"
        #else
        let cpuArch = "x86_64"
        #endif

        return IOSHardwareProfile(
            deviceModel: deviceModel,
            osVersion: osVersion,
            cpuArch: cpuArch,
            cpuCores: cores,
            physicalRamGb: ramGb,
            freeStorageGb: freeStorageGb,
            thermalState: thermal,
            batteryPct: batteryPct,
            metalSupported: true
        )
    }
}
