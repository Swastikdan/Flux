// swift-tools-version: 6.4

import PackageDescription

let package = Package(
  name: "FluxNitro",
  platforms: [.macOS(.v13)],
  dependencies: [
    .package(path: "../.nitro/macos/NitroUIApp"),
  ],
  targets: [
    .executableTarget(
      name: "FluxNitro",
      dependencies: [
        .product(name: "NitroUIApp", package: "NitroUIApp"),
      ],
      swiftSettings: [
        .interoperabilityMode(.Cxx),
      ]
    ),
  ],
  cxxLanguageStandard: .cxx20
)
