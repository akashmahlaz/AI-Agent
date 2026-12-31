// swift-tools-version:5.10
// lovecode for Mac. Built by ../build.sh, which first builds the Rust engine
// (../core) into lovecoreFFI.xcframework and writes Sources/Lovecore/lovecore.swift.
import PackageDescription

let package = Package(
    name: "Lovecode",
    platforms: [.macOS(.v14)],
    targets: [
        .binaryTarget(name: "lovecoreFFI", path: "build/lovecoreFFI.xcframework"),
        // The Swift side of the bridge, written by UniFFI.
        .target(name: "Lovecore", dependencies: ["lovecoreFFI"], path: "Sources/Lovecore", exclude: ["README.md"]),
        .executableTarget(
            name: "Lovecode",
            dependencies: ["Lovecore"],
            path: "Sources/Lovecode",
            swiftSettings: [.unsafeFlags(["-Osize"], .when(configuration: .release))]
        ),
    ],
    swiftLanguageVersions: [.v5]
)
