import Foundation

public protocol LocalInferenceEngineProtocol {
    var isBackendLinked: Bool { get }
    var engineName: String { get }
    func loadModel(at url: URL, contextLength: Int) async throws
    func generate(prompt: String, maxTokens: Int) async throws -> String
    func unload()
}

/// Default honest bridge until llama.cpp XCFramework or MLX Swift is linked in Xcode.
public final class LlamaXCFrameworkEngine: LocalInferenceEngineProtocol {
    public var isBackendLinked: Bool {
        #if canImport(llama)
        return true
        #else
        return false
        #endif
    }

    public var engineName: String {
        isBackendLinked ? "llama.cpp Metal XCFramework" : "llama.cpp XCFramework (not yet linked)"
    }

    public init() {}

    public func loadModel(at url: URL, contextLength: Int) async throws {
        guard isBackendLinked else {
            throw NSError(
                domain: "HambakAiRuntimeIOS",
                code: 501,
                userInfo: [NSLocalizedDescriptionKey: "Link llama.cpp XCFramework or MLX Swift in Xcode before loading \(url.lastPathComponent)."]
            )
        }
    }

    public func generate(prompt: String, maxTokens: Int) async throws -> String {
        guard isBackendLinked else {
            throw NSError(
                domain: "HambakAiRuntimeIOS",
                code: 501,
                userInfo: [NSLocalizedDescriptionKey: "Native iOS inference engine is not linked in this build. Use Safari 18+ WebLLM or link llama.cpp XCFramework in Xcode."]
            )
        }
        return ""
    }

    public func unload() {}
}
