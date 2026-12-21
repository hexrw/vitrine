// swift-tools-version: 6.0
// The iPhone shell's rules as pure code (Foundation only), tested on the Mac with `swift test`.
import PackageDescription

let package = Package(
    name: "VitrineKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "VitrineKit", targets: ["VitrineKit"])],
    targets: [
        .target(name: "VitrineKit"),
        .testTarget(name: "VitrineKitTests", dependencies: ["VitrineKit"]),
    ]
)
