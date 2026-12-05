internal import Foundation
internal import NitroModules
internal import UIKit

final class HybridFluxLibrary: HybridFluxLibrarySpec {
  private static var pendingPick: (any Promise<String>)?
  private static var activeScopes: [URL] = []

  func pickFolder() throws -> any Promise<String> {
    let promise = Promise_swift__String.pending()
    if let pending = Self.pendingPick {
      pending.reject(error: RuntimeError("Another folder picker is already open."))
    }
    Self.pendingPick = promise
    let picker = FluxFolderPicker()
    FluxFolderPicker.current = picker
    guard let presenter = Self.topViewController() else {
      Self.pendingPick = nil
      FluxFolderPicker.current = nil
      promise.resolve(result: "")
      return promise
    }
    picker.pick(from: presenter) { [weak self] value in
      guard self != nil else { return }
      if let url = URL(string: value), url.isFileURL,
         url.startAccessingSecurityScopedResource(),
         !Self.activeScopes.contains(url) {
        Self.activeScopes.append(url)
      }
      Self.pendingPick?.resolve(result: value)
      Self.pendingPick = nil
    }
    return promise
  }

  func scanFolder(uri: String) throws -> any Promise<String> {
    Promise_swift__String.parallel(.global(qos: .userInitiated)) {
      Self.scan(uri: uri)
    }
  }

  func deleteVideo(rootUri: String, fileUri: String) throws -> any Promise<String> {
    Promise_swift__String.parallel(.global(qos: .userInitiated)) {
      guard let root = URL(string: rootUri), root.isFileURL, let file = URL(string: fileUri), file.isFileURL,
            file.resolvingSymlinksInPath().path.hasPrefix(root.resolvingSymlinksInPath().path + "/"),
            Self.isVideo(file.lastPathComponent),
            try file.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
        throw RuntimeError("This file cannot be deleted.")
      }
      try FileManager.default.removeItem(at: file)
      return fileUri
    }
  }

  func discoverServers() throws -> any Promise<String> {
    Promise_swift__String.parallel(.global()) { "[]" }
  }

  func serverCertificate(address: String) throws -> any Promise<String> {
    throw RuntimeError("Server certificate confirmation is available on Android.")
  }

  func trustServer(address: String, fingerprint: String) throws -> any Promise<String> {
    throw RuntimeError("Server certificate confirmation is available on Android.")
  }

  func requestServer(address: String, options: String) throws -> any Promise<String> {
    throw RuntimeError("The Android server transport is unavailable.")
  }

  func requestServerArtwork(address: String, token: String) throws -> any Promise<ArrayBuffer> {
    throw RuntimeError("The Android server transport is unavailable.")
  }

  func installedBuild() throws -> Double {
    Double(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "") ?? 0
  }

  func installUpdate(url: String, sha256: String) throws -> any Promise<String> {
    throw RuntimeError("APK updates require Android.")
  }

  func movyCredentials() throws -> any Promise<String> {
    throw RuntimeError("Online downloads require Android.")
  }

  func checkDownloadFolder(uri: String) throws -> any Promise<String> {
    throw RuntimeError("Online downloads require Android.")
  }

  func enqueueVideo(url: String, name: String, wifiOnly: Bool) throws -> any Promise<String> {
    throw RuntimeError("Online downloads require Android.")
  }

  func videoDownloadStatus(id: String) throws -> any Promise<String> {
    throw RuntimeError("Online downloads require Android.")
  }

  func saveVideoDownload(id: String, folderUri: String, relativePath: String) throws -> any Promise<String> {
    throw RuntimeError("Online downloads require Android.")
  }

  func removeVideoDownload(id: String) throws -> any Promise<String> {
    throw RuntimeError("Online downloads require Android.")
  }

  private static func scan(uri: String) -> String {
    guard let root = URL(string: uri), root.isFileURL else { return "{}" }
    if root.startAccessingSecurityScopedResource() && !activeScopes.contains(root) {
      activeScopes.append(root)
    }
    let keys: [URLResourceKey] = [.isDirectoryKey, .fileSizeKey, .contentModificationDateKey]
    guard let enumerator = FileManager.default.enumerator(
      at: root,
      includingPropertiesForKeys: keys,
      options: [.skipsHiddenFiles, .skipsPackageDescendants]
    ) else { return "{}" }
    let rootPath = root.standardizedFileURL.path
    var files: [[String: Any]] = []
    for case let file as URL in enumerator {
      if files.count >= 5000 { break }
      let values = try? file.resourceValues(forKeys: Set(keys))
      if values?.isDirectory == true { continue }
      let name = file.lastPathComponent
      guard isVideo(name) else { continue }
      let relative = file.standardizedFileURL.path
        .replacingOccurrences(of: rootPath, with: "")
        .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
      files.append([
        "uri": file.absoluteString,
        "name": name,
        "relativePath": relative,
        "size": values?.fileSize ?? 0,
        "modifiedAt": Int((values?.contentModificationDate ?? Date()).timeIntervalSince1970 * 1000),
      ])
    }
    let payload: [String: Any] = [
      "name": root.lastPathComponent.isEmpty ? "Media folder" : root.lastPathComponent,
      "uri": uri,
      "files": files,
    ]
    guard let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
          let text = String(data: data, encoding: .utf8) else {
      return "{}"
    }
    return text
  }

  private static func topViewController() -> UIViewController? {
    let scene = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .first { $0.activationState == .foregroundActive }
    var controller = scene?.windows.first(where: { $0.isKeyWindow })?.rootViewController
    while let presented = controller?.presentedViewController {
      controller = presented
    }
    return controller
  }

  private static func isVideo(_ name: String) -> Bool {
    let extensionName = (name as NSString).pathExtension.lowercased()
    return ["mp4", "m4v", "mov", "mkv", "webm", "avi", "ts", "m2ts", "wmv", "flv"].contains(extensionName)
  }
}
