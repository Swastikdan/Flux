// swift-tools-version: 6.4

import PackageDescription

let package = Package(
  name: "FluxNitro",
  platforms: [.macOS(.v13)],
  dependencies: [
    .package(path: "../.nitro/macos/NitroUIApp"),
    .package(path: "../.nitro/macos/native/app-fluxlibrary"),
  ],
  targets: [
    .executableTarget(
      name: "FluxNitro",
      dependencies: [
        .product(name: "NitroUIApp", package: "NitroUIApp"),
        .product(name: "FluxLibrary", package: "app-fluxlibrary"),
      ],
      swiftSettings: [
        .interoperabilityMode(.Cxx),
      ]
    ),
  ],
  cxxLanguageStandard: .cxx20
)
