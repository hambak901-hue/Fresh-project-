// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "HambakAiRuntimeIOS",
    platforms: [
        .iOS(.v17),
        .macOS(.v14)
    ],
    products: [
        .library(name: "HambakAiCore", targets: ["HambakAiCore"])
    ],
    targets: [
        .target(
            name: "HambakAiCore",
            path: "Sources/HambakAiCore"
        )
    ]
)
