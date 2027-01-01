import SwiftUI

struct ContentView: View {
    @State private var profile = HardwareProfiler.probe()
    @State private var models: [LocalIOSModel] = []
    private let modelManager = ModelManager()
    private let engine = LlamaXCFrameworkEngine()

    var body: some View {
        NavigationStack {
            DiagnosticsView(
                profile: profile,
                verdict: CompatibilityEngine.evaluate(profile),
                engineName: engine.engineName,
                backendLinked: engine.isBackendLinked,
                models: models,
                onRefresh: {
                    profile = HardwareProfiler.probe()
                    models = modelManager.listModels()
                }
            )
            .navigationTitle("HAMBAK AI Runtime")
            .onAppear {
                models = modelManager.listModels()
            }
        }
    }
}
