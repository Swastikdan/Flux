internal import Foundation
internal import Network
internal import NitroModules
#if os(macOS)
internal import AppKit
internal import CoreServices
internal import UniformTypeIdentifiers
#else
internal import UIKit
#endif

final class HybridFluxLibrary: HybridFluxLibrarySpec {
  private static var pendingPick: (any Promise<String>)?
  private static let scopeLock = NSLock()
  private static var activeScopes = Set<URL>()

  private static func retainAccess(to url: URL) {
    scopeLock.lock()
    defer { scopeLock.unlock() }
    if !activeScopes.contains(url), url.startAccessingSecurityScopedResource() {
      activeScopes.insert(url)
    }
  }

  #if os(macOS)
  private static let maxBackupBytes = 32 * 1024 * 1024
  private static var backupPanelOpen = false

  private static var videoFolders: [URL] {
    [.moviesDirectory, .downloadsDirectory].compactMap {
      FileManager.default.urls(for: $0, in: .userDomainMask).first
    }
  }

  // Listing a folder is what makes macOS ask for access to it.
  func requestVideoAccess() throws -> any Promise<String> {
    Promise_swift__String.parallel(.global(qos: .userInitiated)) {
      let readable = Self.videoFolders.filter {
        (try? FileManager.default.contentsOfDirectory(atPath: $0.path)) != nil
      }
      return readable.isEmpty ? "denied" : "full"
    }
  }

  func deviceVideos(token: String) throws -> any Promise<String> {
    Promise_swift__String.parallel(.global(qos: .userInitiated)) {
      let folders = Self.videoFolders
      let current = folders.map { Self.fingerprint(uri: $0.absoluteString) }.joined(separator: "|")
      var response: [String: Any] = ["access": "full", "token": current]
      if current != token {
        response["files"] = folders.flatMap { root in
          Self.videoFiles(in: root).map { file -> [String: Any] in
            var file = file
            let url = URL(string: file["uri"] as? String ?? "")
            let item = url.flatMap { MDItemCreateWithURL(nil, $0 as CFURL) }
            let seconds = item.flatMap { MDItemCopyAttribute($0, kMDItemDurationSeconds) as? Double }
            file["volume"] = root.lastPathComponent
            file["durationMs"] = Int((seconds ?? 0) * 1000)
            return file
          }
        }
      }
      return String(decoding: try JSONSerialization.data(withJSONObject: response), as: UTF8.self)
    }
  }

  func libraryBackup(action: String, data: String) throws -> any Promise<String> {
    guard action == "save" || action == "restore" else { throw RuntimeError("Unknown backup action.") }
    guard !Self.backupPanelOpen else { throw RuntimeError("Backup picker already open.") }
    guard data.utf8.count <= Self.maxBackupBytes else { throw RuntimeError("Backup exceeds 32 MB.") }
    Self.backupPanelOpen = true
    let promise = Promise_swift__String.pending()
    DispatchQueue.main.async {
      let saving = action == "save"
      let panel = saving ? NSSavePanel() : NSOpenPanel()
      panel.allowedContentTypes = [.json]
      if saving { panel.nameFieldStringValue = "Flux-library.json" }
      panel.begin { result in
        Self.backupPanelOpen = false
        guard result == .OK, let url = panel.url else { return promise.resolve(result: "") }
        do {
          if saving {
            try Data(data.utf8).write(to: url, options: .atomic)
            return promise.resolve(result: "saved")
          }
          let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
          guard size <= Self.maxBackupBytes else { throw RuntimeError("Backup exceeds 32 MB.") }
          let json = try String(contentsOf: url, encoding: .utf8)
          guard !json.isEmpty else { throw RuntimeError("Empty backup.") }
          promise.resolve(result: json)
        } catch {
          promise.reject(error: error)
        }
      }
    }
    return promise
  }
  #else
  func requestVideoAccess() throws -> any Promise<String> {
    throw RuntimeError("Video discovery is available on Android only.")
  }

  func deviceVideos(token: String) throws -> any Promise<String> {
    throw RuntimeError("Video discovery is available on Android only.")
  }

  func libraryBackup(action: String, data: String) throws -> any Promise<String> {
    throw RuntimeError("Library backup is available on Android only.")
  }
  #endif

  func pickFolder() throws -> any Promise<String> {
    guard Self.pendingPick == nil else {
      throw RuntimeError("Another folder picker is already open.")
    }
    let promise = Promise_swift__String.pending()
    Self.pendingPick = promise
    let finish: (String) -> Void = { value in
      if let url = URL(string: value), url.isFileURL { Self.retainAccess(to: url) }
      Self.pendingPick = nil
      promise.resolve(result: value)
    }
    #if os(macOS)
    DispatchQueue.main.async {
      let panel = NSOpenPanel()
      panel.canChooseDirectories = true
      panel.canChooseFiles = false
      panel.allowsMultipleSelection = false
      panel.begin { result in
        finish(result == .OK ? panel.url?.absoluteString ?? "" : "")
      }
    }
    #else
    let picker = FluxFolderPicker()
    FluxFolderPicker.current = picker
    guard let presenter = Self.topViewController() else {
      Self.pendingPick = nil
      FluxFolderPicker.current = nil
      promise.resolve(result: "")
      return promise
    }
    picker.pick(from: presenter, completion: finish)
    #endif
    return promise
  }

  func scanFolder(uri: String) throws -> any Promise<String> {
    Promise_swift__String.parallel(.global(qos: .userInitiated)) {
      Self.scan(uri: uri)
    }
  }

  func folderFingerprint(uri: String) throws -> any Promise<String> {
    Promise_swift__String.parallel(.global(qos: .userInitiated)) {
      #if os(macOS)
      guard let root = URL(string: uri), root.isFileURL else { return "" }
      Self.retainAccess(to: root)
      return FluxFolderWatch.fingerprint(root: root) { Self.fingerprint(uri: uri) }
      #else
      return Self.fingerprint(uri: uri)
      #endif
    }
  }

  func deleteVideo(rootUri: String, fileUri: String) throws -> any Promise<String> {
    Promise_swift__String.parallel(.global(qos: .userInitiated)) {
      guard let root = URL(string: rootUri), root.isFileURL, let file = URL(string: fileUri), file.isFileURL,
            file.resolvingSymlinksInPath().path.hasPrefix(root.resolvingSymlinksInPath().path + "/"),
            Self.isVideo(file.lastPathComponent),
            let values = try? file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]),
            values.isRegularFile == true, values.isSymbolicLink == false else {
        throw RuntimeError("This file cannot be deleted.")
      }
      #if os(macOS)
      try FileManager.default.trashItem(at: file, resultingItemURL: nil)
      #else
      try FileManager.default.removeItem(at: file)
      #endif
      return fileUri
    }
  }

  func deleteEmptyFolders(rootUri: String, relativePathsJson: String) throws -> any Promise<String> {
    Promise_swift__String.parallel(.global(qos: .userInitiated)) {
      guard let root = URL(string: rootUri), root.isFileURL else {
        throw RuntimeError("Choose a media folder again.")
      }
      let rootPath = root.resolvingSymlinksInPath().path
      guard let data = relativePathsJson.data(using: .utf8),
            let rawPaths = try? JSONSerialization.jsonObject(with: data) as? [String] else {
        return "[]"
      }
      var seen = Set<String>()
      var paths: [[String]] = []
      for raw in rawPaths where !raw.isEmpty && !raw.contains("\\") {
        let segments = raw.split(separator: "/").map(String.init)
        guard !segments.isEmpty, !segments.contains("."), !segments.contains("..") else { continue }
        let key = segments.joined(separator: "/")
        if seen.insert(key).inserted {
          paths.append(segments)
        }
      }
      paths.sort { $0.count > $1.count }
      var deleted: [String] = []
      let fm = FileManager.default
      for segments in paths {
        let folder = segments.reduce(root) { $0.appendingPathComponent($1, isDirectory: true) }
        guard let values = try? folder.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey]),
              values.isDirectory == true,
              values.isSymbolicLink != true else {
          continue
        }
        let resolved = folder.resolvingSymlinksInPath().path
        guard resolved.hasPrefix(rootPath + "/") else { continue }
        guard let entries = try? fm.contentsOfDirectory(
          at: folder,
          includingPropertiesForKeys: [.isDirectoryKey],
          options: []
        ) else {
          continue
        }
        #if os(macOS)
        guard entries.allSatisfy({ $0.lastPathComponent == ".DS_Store" }) else { continue }
        do {
          try fm.trashItem(at: folder, resultingItemURL: nil)
          deleted.append(segments.joined(separator: "/"))
        } catch { continue }
        #else
        let empty = entries.allSatisfy { entry in
          let entryValues = try? entry.resourceValues(forKeys: [.isDirectoryKey])
          return entryValues?.isDirectory != true && entry.lastPathComponent.hasPrefix(".")
        }
        guard empty else { continue }
        if (try? fm.removeItem(at: folder)) != nil {
          deleted.append(segments.joined(separator: "/"))
        }
        #endif
      }
      let encoded = (try? JSONSerialization.data(withJSONObject: deleted)) ?? Data("[]".utf8)
      return String(data: encoded, encoding: .utf8) ?? "[]"
    }
  }

  func discoverServers() throws -> any Promise<String> {
    #if os(macOS)
    let promise = Promise_swift__String.pending()
    DispatchQueue.main.async {
      ServerDiscovery().scan { promise.resolve(result: $0) }
    }
    return promise
    #else
    return Promise_swift__String.parallel(.global()) { "[]" }
    #endif
  }

  func serverCertificate(address: String) throws -> any Promise<String> {
    #if os(macOS)
    let promise = Promise_swift__String.pending()
    ServerTrust.inspect(address) { promise.settle($0) }
    return promise
    #else
    throw RuntimeError("Server certificate confirmation is available on Android and Mac.")
    #endif
  }

  func trustServer(address: String, fingerprint: String) throws -> any Promise<String> {
    #if os(macOS)
    let promise = Promise_swift__String.pending()
    ServerTrust.trust(address, fingerprint) { promise.settle($0) }
    return promise
    #else
    throw RuntimeError("Server certificate confirmation is available on Android and Mac.")
    #endif
  }

  func requestServer(address: String, options: String) throws -> any Promise<String> {
    #if os(macOS)
    guard let url = URL(string: address), url.user == nil, url.scheme == "https" || url.scheme == "http",
      let fields = try JSONSerialization.jsonObject(with: Data(options.utf8)) as? [String: Any]
    else { throw RuntimeError("Invalid server request.") }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
    request.httpMethod = fields["method"] as? String ?? "GET"
    request.allHTTPHeaderFields = fields["headers"] as? [String: String]
    request.httpBody = (fields["body"] as? String).map { Data($0.utf8) }
    let promise = Promise_swift__String.pending()
    Self.authenticatedSession.dataTask(with: request) { data, response, error in
      promise.settle(Result {
        if let error { throw error }
        guard let response = response as? HTTPURLResponse else { throw RuntimeError("The server did not answer.") }
        return try ServerTrust.json([
          "status": response.statusCode, "body": String(decoding: data ?? Data(), as: UTF8.self),
        ])
      })
    }.resume()
    return promise
    #else
    throw RuntimeError("The Android server transport is unavailable.")
    #endif
  }

  // Authenticated artwork must never use the shared URL-only disk cache or
  // follow a redirect to an origin outside the selected server.
  private static let authenticatedSession = URLSession(
    configuration: {
      let config = URLSessionConfiguration.ephemeral
      config.urlCache = nil
      config.httpCookieStorage = nil
      config.urlCredentialStorage = nil
      return config
    }(), delegate: FluxServerDelegate(), delegateQueue: nil
  )

  // A relative path would land in the folder the Mac app was started from.
  private static let artworkCache = URLCache(
    memoryCapacity: 0, diskCapacity: 192 * 1024 * 1024,
    directory: FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      .appendingPathComponent(Bundle.main.bundleIdentifier ?? "app.flux")
      .appendingPathComponent("flux-artwork")
  )

  private static let network: NWPathMonitor = {
    let monitor = NWPathMonitor()
    monitor.start(queue: DispatchQueue(label: "flux.connectivity"))
    return monitor
  }()

  func queueDownload(key: String, url: String, token: String, name: String, filename: String, certification: String, wifiOnly: Bool) throws -> any Promise<String> {
    throw RuntimeError("Offline downloads are available on Android.")
  }

  func listDownloads() throws -> any Promise<String> {
    throw RuntimeError("Offline downloads are available on Android.")
  }

  func pauseDownload(key: String) throws -> any Promise<String> {
    throw RuntimeError("Offline downloads are available on Android.")
  }

  func resumeDownload(key: String) throws -> any Promise<String> {
    throw RuntimeError("Offline downloads are available on Android.")
  }

  func removeDownload(key: String) throws -> any Promise<String> {
    throw RuntimeError("Offline downloads are available on Android.")
  }


  func startCast(uri: String, title: String, seconds: Double) throws -> any Promise<String> {
    throw RuntimeError("Google Cast is available on Android.")
  }

  func castStatus() throws -> any Promise<String> {
    throw RuntimeError("Google Cast is available on Android.")
  }

  func tvShare(action: String, data: String) throws -> any Promise<String> {
    throw RuntimeError("TV sharing is available on Android.")
  }

  func castCommand(command: String, seconds: Double) throws -> any Promise<String> {
    throw RuntimeError("Google Cast is available on Android.")
  }

  func isWifi() throws -> Bool { Self.network.currentPath.usesInterfaceType(.wifi) }

  func isOnline() throws -> Bool {
    Self.network.currentPath.status == .satisfied
  }

  func requestServerArtwork(address: String, token: String) throws -> any Promise<ArrayBuffer> {
    guard let url = URL(string: address), url.scheme == "https",
          url.host != nil, url.user == nil, url.password == nil else {
      throw RuntimeError("Invalid artwork address.")
    }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 12)
    request.setValue("image/*", forHTTPHeaderField: "Accept")
    if !token.isEmpty { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
    let promise = Promise_ArrayBuffer.pending()
    if token.isEmpty, let cached = Self.artworkCache.cachedResponse(for: request) {
      promise.resolve(result: try ArrayBuffer.copy(data: cached.data))
      return promise
    }
    let artworkRequest = request
    let session = token.isEmpty ? URLSession.shared : Self.authenticatedSession
    session.dataTask(with: artworkRequest) { data, response, error in
      do {
        if let error { throw error }
        guard let response = response as? HTTPURLResponse, (200..<300).contains(response.statusCode),
              let data, !data.isEmpty, data.count <= 12 * 1024 * 1024 else {
          throw RuntimeError("Artwork request failed.")
        }
        if token.isEmpty, response.mimeType?.hasPrefix("image/") == true {
          Self.artworkCache.storeCachedResponse(CachedURLResponse(response: response, data: data), for: artworkRequest)
        }
        promise.resolve(result: try ArrayBuffer.copy(data: data))
      } catch {
        promise.reject(error: error)
      }
    }.resume()
    return promise
  }

  func installedVersion() throws -> String {
    #if os(macOS)
    if let update = MacBundles.shared?.running { return update.version }
    #endif
    return (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? ""
  }

  func installedBuild() throws -> Double {
    #if os(macOS)
    if let update = MacBundles.shared?.running { return Double(update.build) }
    #endif
    return Double(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "") ?? 0
  }

  func installUpdate(url: String, sha256: String, atQuit: Bool) throws -> any Promise<String> {
    #if os(macOS)
    Promise_swift__String.parallel(.global(qos: .userInitiated)) {
      try MacUpdate.shared.install(url: url, sha256: sha256, atQuit: atQuit)
      if atQuit { return "staged" }
      // Leaves time for the page to show the result before the app quits.
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { NSApplication.shared.terminate(nil) }
      return "restarting"
    }
    #else
    throw RuntimeError("APK updates require Android.")
    #endif
  }

  func updateProgress() throws -> Double {
    #if os(macOS)
    MacUpdate.shared.progress
    #else
    -1
    #endif
  }

  func haptic(style: String) throws {
    DispatchQueue.main.async {
      #if os(macOS)
      NSHapticFeedbackManager.defaultPerformer.perform(
        style == "selection" ? .alignment : .generic, performanceTime: .now
      )
      #else
      switch style {
      case "selection", "toggleOff":
        UISelectionFeedbackGenerator().selectionChanged()
      case "medium", "longPress", "toggleOn":
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
      case "success":
        UINotificationFeedbackGenerator().notificationOccurred(.success)
      case "error":
        UINotificationFeedbackGenerator().notificationOccurred(.error)
      default:
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
      }
      #endif
    }
  }

  private static func scan(uri: String) -> String {
    guard let root = URL(string: uri), root.isFileURL else { return "{}" }
    retainAccess(to: root)
    let payload: [String: Any] = [
      "name": root.lastPathComponent.isEmpty ? "Media folder" : root.lastPathComponent,
      "uri": uri,
      "files": videoFiles(in: root),
    ]
    guard let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
          let text = String(data: data, encoding: .utf8) else {
      return "{}"
    }
    return text
  }

  #if os(macOS)
  // Compile each directory's rules once per walk. A trailing slash matches directories only.
  private struct IgnoreRule {
    let pattern: NSRegularExpression
    let source: String

    init?(_ line: Substring, source: String) {
      let glob = line.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !glob.isEmpty, !glob.hasPrefix("#") else { return nil }
      var rest = glob[...]
      if rest.last == "/" { rest.removeLast() }
      guard !rest.isEmpty else { return nil }
      var regex = rest.contains("/") ? "^" : "^(?:.*/)?"
      if rest.first == "/" { rest.removeFirst() }
      while !rest.isEmpty {
        if rest.hasPrefix("**/") { regex += "(?:.*/)?"; rest.removeFirst(3) }
        else if rest.hasPrefix("**") { regex += ".*"; rest.removeFirst(2) }
        else if rest.first == "*" { regex += "[^/]*"; rest.removeFirst() }
        else if rest.first == "?" { regex += "[^/]"; rest.removeFirst() }
        else { regex += NSRegularExpression.escapedPattern(for: String(rest.removeFirst())) }
      }
      regex += glob.hasSuffix("/") ? "/" : "(?:/|$)"
      guard let pattern = try? NSRegularExpression(pattern: regex, options: .caseInsensitive) else { return nil }
      self.pattern = pattern
      self.source = source
    }
  }

  private static func ignoreRules(in directory: URL) -> [IgnoreRule] {
    var rules: [IgnoreRule] = []
    for source in ["emby", "plex"] {
      let file = directory.appendingPathComponent(".\(source)ignore")
      guard let info = try? file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]),
            info.isRegularFile == true, info.isSymbolicLink != true,
            let contents = try? String(contentsOf: file, encoding: .utf8) else { continue }
      rules += contents.split(whereSeparator: \.isNewline).compactMap { IgnoreRule($0, source: source) }
    }
    return rules
  }
  #endif

  private static func videoFiles(in root: URL) -> [[String: Any]] {
    let keys: [URLResourceKey] = [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey, .contentModificationDateKey]
    guard let enumerator = FileManager.default.enumerator(
      at: root,
      includingPropertiesForKeys: keys,
      options: [.skipsHiddenFiles, .skipsPackageDescendants]
    ) else { return [] }
    let rootPath = root.standardizedFileURL.path
    var files: [[String: Any]] = []
    #if os(macOS)
    var rules: [String: [IgnoreRule]] = [:]
    #endif
    for case let file as URL in enumerator {
      if files.count >= 5000 { break }
      let values = try? file.resourceValues(forKeys: Set(keys))
      guard values?.isRegularFile == true, values?.isSymbolicLink != true else { continue }
      let name = file.lastPathComponent
      guard isVideo(name) else { continue }
      let relative = String(file.standardizedFileURL.path.dropFirst(rootPath.count).drop(while: { $0 == "/" }))
      var row: [String: Any] = [
        "uri": file.absoluteString,
        "name": name,
        "relativePath": relative,
        "size": values?.fileSize ?? 0,
        "modifiedAt": values?.contentModificationDate.map { Int($0.timeIntervalSince1970 * 1000) } ?? 0,
      ]
      #if os(macOS)
      var directory = root
      var remaining = relative[...]
      while true {
        let key = directory.path
        if rules[key] == nil { rules[key] = ignoreRules(in: directory) }
        let path = String(remaining)
        for rule in rules[key] ?? [] where rule.pattern.firstMatch(in: path, range: NSRange(path.startIndex..., in: path)) != nil {
          if row["ignored"] as? String != "emby" { row["ignored"] = rule.source }
        }
        guard let slash = remaining.firstIndex(of: "/") else { break }
        directory.appendPathComponent(String(remaining[..<slash]))
        remaining = remaining[remaining.index(after: slash)...]
      }
      #endif
      files.append(row)
    }
    return files
  }

  private static func fingerprint(uri: String) -> String {
    guard let root = URL(string: uri), root.isFileURL else { return "" }
    retainAccess(to: root)
    let keys: [URLResourceKey] = [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey, .contentModificationDateKey]
    guard let enumerator = FileManager.default.enumerator(
      at: root,
      includingPropertiesForKeys: keys,
      options: [.skipsHiddenFiles, .skipsPackageDescendants]
    ) else { return "" }
    let rootPath = root.standardizedFileURL.path
    var count = 0
    var maxModified = 0
    var sumHash: UInt32 = 0
    var xorHash: UInt32 = 0
    for case let file as URL in enumerator {
      if count >= 5000 { break }
      let values = try? file.resourceValues(forKeys: Set(keys))
      guard values?.isRegularFile == true, values?.isSymbolicLink != true else { continue }
      let name = file.lastPathComponent
      guard isVideo(name) else { continue }
      let relative = String(file.standardizedFileURL.path.dropFirst(rootPath.count).drop(while: { $0 == "/" }))
      let size = values?.fileSize ?? 0
      let modified = values?.contentModificationDate.map { Int($0.timeIntervalSince1970 * 1000) } ?? 0
      let hash = fnv1a32("\(relative)\u{0}\(size)\u{0}\(modified)")
      count += 1
      sumHash = sumHash &+ hash
      xorHash ^= hash
      if modified > maxModified { maxModified = modified }
    }
    return "\(count):\(maxModified):\(String(sumHash, radix: 16)):\(String(xorHash, radix: 16))"
  }

  private static func fnv1a32(_ value: String) -> UInt32 {
    var hash: UInt32 = 0x811c9dc5
    for unit in value.utf16 {
      hash ^= UInt32(unit)
      hash = hash &* 16777619
    }
    return hash
  }

  #if !os(macOS)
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
  #endif

  private static func isVideo(_ name: String) -> Bool {
    let extensionName = (name as NSString).pathExtension.lowercased()
    return ["mp4", "m4v", "mov", "mkv", "webm", "avi", "ts", "m2ts", "wmv", "flv"].contains(extensionName)
  }
}

private final class FluxServerDelegate: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }

  #if os(macOS)
  func urlSession(
    _ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    let (disposition, credential) = ServerTrust.answer(challenge)
    completionHandler(disposition, credential)
  }
  #endif
}

#if os(macOS)
private extension Promise_swift__String {
  func settle(_ result: Result<String, Error>) {
    switch result {
    case .success(let value): resolve(result: value)
    case .failure(let error): reject(error: error)
    }
  }
}
#endif

#if os(macOS)
private final class ServerDiscovery: NSObject, NetServiceBrowserDelegate, NetServiceDelegate {
  private let browser = NetServiceBrowser()
  private var services: [NetService] = []
  private var localID: String?

  func scan(completion: @escaping (String) -> Void) {
    // A server on this Mac can be running with LAN sharing disabled.
    let local = "http://127.0.0.1:8765"
    if let url = URL(string: local + "/api/server/status") {
      let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 1)
      URLSession.shared.dataTask(with: request) { [weak self] data, response, _ in
        guard let http = response as? HTTPURLResponse, http.statusCode == 200, http.url == url,
              let data, let status = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let id = status["serverId"] as? String, status["version"] is String else { return }
        DispatchQueue.main.async { self?.localID = id }
      }.resume()
    }
    browser.delegate = self
    browser.searchForServices(ofType: "_flux._tcp.", inDomain: "local.")
    // Keep the browser and its resolving services alive for one bounded scan.
    DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [self] in
      browser.stop()
      var servers: [[String: String]] = []
      if localID != nil {
        servers.append(["name": "This Mac", "address": local])
      }
      for service in services {
        defer { service.stop() }
        guard service.port > 0, let ip = Self.ipv4(service),
              let txt = service.txtRecordData() else { continue }
        let fields = NetService.dictionary(fromTXTRecord: txt)
        guard fields["tls"] == Data("1".utf8) else { continue }
        if let localID, fields["id"] == Data(localID.utf8) { continue }
        let address = "https://\(ip):\(service.port)"
        if !servers.contains(where: { $0["address"] == address }) {
          servers.append(["name": service.name, "address": address])
        }
      }
      let data = try? JSONEncoder().encode(servers)
      completion(data.map { String(decoding: $0, as: UTF8.self) } ?? "[]")
    }
  }

  func netServiceBrowser(_ browser: NetServiceBrowser, didFind service: NetService, moreComing: Bool) {
    services.append(service)
    service.delegate = self
    service.resolve(withTimeout: 3)
  }

  func netServiceBrowser(_ browser: NetServiceBrowser, didRemove service: NetService, moreComing: Bool) {
    services.removeAll { $0 == service }
  }

  private static func ipv4(_ service: NetService) -> String? {
    for data in service.addresses ?? [] where data.count >= MemoryLayout<sockaddr_in>.size {
      var address = data.withUnsafeBytes { $0.loadUnaligned(as: sockaddr_in.self) }
      guard address.sin_family == AF_INET else { continue }
      var buffer = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
      if inet_ntop(AF_INET, &address.sin_addr, &buffer, socklen_t(INET_ADDRSTRLEN)) != nil {
        return String(cString: buffer)
      }
    }
    return nil
  }
}
#endif
