#if os(macOS)
internal import AppKit
internal import CryptoKit
internal import Foundation

/// Downloads a release DMG, checks it, then swaps the app bundle once this process has exited.
/// The swap happens right away with a relaunch, or the next time the app closes.
final class MacUpdate: NSObject, URLSessionDownloadDelegate {
  static let shared = MacUpdate()

  /// Nitro passes an error's description to the page.
  struct Failure: Error, CustomStringConvertible {
    let description: String
    init(_ message: String) { description = message }
  }

  private static let releases = "https://github.com/Swastikdan/Flux/releases/download/v"

  private let lock = NSLock()
  private var percent = -1.0
  private var finish: ((Result<URL, Error>) -> Void)?
  private var image: URL?
  private var downloadLimit = Int64.max
  private var ready: (sha256: String, next: URL, target: URL)?
  private var swapping = false
  private var observer: NSObjectProtocol?

  var progress: Double {
    lock.lock()
    defer { lock.unlock() }
    return percent
  }

  private func set(_ value: Double) {
    lock.lock()
    percent = value
    lock.unlock()
  }

  /// Blocks until the new app is staged. Call it off the main thread.
  func install(url: String, sha256: String, atQuit: Bool, over target: URL = Bundle.main.bundleURL) throws {
    guard url.hasPrefix(Self.releases), let source = URL(string: url),
      sha256.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil
    else { throw Failure("This update has no valid download.") }
    guard progress < 0 else { throw Failure("The update is already downloading.") }
    set(0)
    defer { set(-1) }
    if url.hasSuffix("/mac.txt"), let store = MacBundles.shared {
      try stageUI(source, sha256: sha256, store: store)
      if !atQuit {
        let restart = Process()
        restart.executableURL = URL(fileURLWithPath: "/bin/sh")
        restart.arguments = ["-c", #"while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; open "$2""#,
                             "flux", String(ProcessInfo.processInfo.processIdentifier), target.path]
        try restart.run()
      }
      return
    }
    guard url.hasSuffix(".dmg") else { throw Failure("This update has no valid download.") }
    let files = FileManager.default
    guard target.pathExtension == "app", !target.path.hasPrefix("/Volumes/"),
      !target.path.contains("/AppTranslocation/"),
      files.isWritableFile(atPath: target.deletingLastPathComponent().path)
    else { throw Failure("Move Flux to the Applications folder, then update again.") }
    let current = held()
    if current?.sha256 != sha256 || !files.fileExists(atPath: current?.next.path ?? "") {
      let next = try stage(source, sha256: sha256, replacing: target)
      hold((sha256, next, target))
      if let current { try? files.removeItem(at: current.next.deletingLastPathComponent()) }
    }
    if atQuit {
      DispatchQueue.main.async { self.swapAtQuit() }
    } else {
      try swap(relaunch: true)
    }
  }

  private func held() -> (sha256: String, next: URL, target: URL)? {
    lock.lock()
    defer { lock.unlock() }
    return ready
  }

  private func hold(_ value: (sha256: String, next: URL, target: URL)) {
    lock.lock()
    ready = value
    lock.unlock()
  }

  private func swapAtQuit() {
    guard observer == nil else { return }
    // A sudden termination would skip the notification.
    ProcessInfo.processInfo.disableSuddenTermination()
    observer = NotificationCenter.default.addObserver(
      forName: NSApplication.willTerminateNotification, object: nil, queue: nil
    ) { [weak self] _ in try? self?.swap(relaunch: false) }
  }

  func swap(relaunch: Bool) throws {
    lock.lock()
    let update = swapping ? nil : ready
    if update != nil { swapping = true }
    lock.unlock()
    guard let update else { return }
    do {
      let script = update.next.deletingLastPathComponent().appendingPathComponent("install.sh")
      try Self.swapScript.write(to: script, atomically: true, encoding: .utf8)
      let process = Process()
      process.executableURL = URL(fileURLWithPath: "/bin/bash")
      process.arguments = [
        script.path, update.next.path, update.target.path,
        String(ProcessInfo.processInfo.processIdentifier), relaunch ? "relaunch" : "",
      ]
      try process.run()
    } catch {
      lock.lock()
      swapping = false
      lock.unlock()
      throw error
    }
  }

  private func stage(_ source: URL, sha256: String, replacing target: URL) throws -> URL {
    let files = FileManager.default
    let work = files.temporaryDirectory.appendingPathComponent("flux-update-\(UUID().uuidString)")
    try files.createDirectory(at: work, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    var staged = false
    defer { if !staged { try? files.removeItem(at: work) } }

    let dmg = work.appendingPathComponent("update.dmg")
    try download(source, to: dmg)
    let digest = SHA256.hash(data: try Data(contentsOf: dmg, options: .mappedIfSafe))
    guard digest.map({ String(format: "%02x", $0) }).joined() == sha256 else {
      throw Failure("The download did not match the release. Try again.")
    }
    let next = try unpack(dmg, in: work, replacing: target)
    try? files.removeItem(at: dmg)
    staged = true
    return next
  }

  private func stageUI(_ source: URL, sha256: String, store: MacBundles) throws {
    let files = FileManager.default
    let work = files.temporaryDirectory.appendingPathComponent("flux-ui-\(UUID().uuidString)")
    try files.createDirectory(at: work, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    defer { try? files.removeItem(at: work) }
    let manifest = work.appending(path: "mac.txt")
    try download(source, to: manifest, limit: 16_384)
    let data = try Data(contentsOf: manifest)
    let update = try store.verify(data)
    guard MacBundles.hash(data) == sha256, source.absoluteString == update.base + "mac.txt",
      let url = URL(string: update.base + "Flux-Mac.hbc")
    else { throw Failure("The UI update did not match the release.") }
    let bundle = work.appending(path: "main.hbc")
    try download(url, to: bundle, limit: 16 * 1024 * 1024)
    try store.stage(data, bundle: Data(contentsOf: bundle))
  }

  private func download(_ source: URL, to destination: URL, limit: Int64 = .max) throws {
    downloadLimit = limit
    let done = DispatchSemaphore(value: 0)
    var outcome: Result<URL, Error> = .failure(Failure("The download stopped."))
    image = destination
    finish = { result in
      outcome = result
      done.signal()
    }
    let session = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: nil)
    session.downloadTask(with: source).resume()
    done.wait()
    session.finishTasksAndInvalidate()
    finish = nil
    _ = try outcome.get()
  }

  private func unpack(_ dmg: URL, in work: URL, replacing target: URL) throws -> URL {
    let mount = work.appendingPathComponent("mount")
    try FileManager.default.createDirectory(at: mount, withIntermediateDirectories: false)
    try Self.run("/usr/bin/hdiutil", "attach", "-nobrowse", "-readonly", "-mountpoint", mount.path, dmg.path)
    defer { try? Self.run("/usr/bin/hdiutil", "detach", mount.path, "-force") }
    let contents = try FileManager.default.contentsOfDirectory(at: mount, includingPropertiesForKeys: nil)
    guard let source = contents.first(where: { $0.pathExtension == "app" }),
      let identifier = Bundle(url: source)?.bundleIdentifier, identifier == Bundle(url: target)?.bundleIdentifier
    else { throw Failure("The download did not contain this app.") }
    let next = work.appendingPathComponent(source.lastPathComponent)
    try Self.run("/usr/bin/ditto", source.path, next.path)
    try Self.run("/usr/bin/codesign", "--verify", "--deep", "--strict", next.path)
    return next
  }

  private static func run(_ tool: String, _ arguments: String...) throws {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: tool)
    process.arguments = arguments
    process.standardOutput = FileHandle.nullDevice
    process.standardError = FileHandle.nullDevice
    try process.run()
    process.waitUntilExit()
    guard process.terminationStatus == 0 else { throw Failure("The update could not be prepared.") }
  }

  func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData written: Int64,
                  totalBytesWritten total: Int64, totalBytesExpectedToWrite expected: Int64) {
    if total > downloadLimit || expected > downloadLimit { downloadTask.cancel(); return }
    if expected > 0 && downloadLimit != 16_384 { set(Double(total) * 100 / Double(expected)) }
  }

  func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
    guard let image, (downloadTask.response as? HTTPURLResponse)?.statusCode == 200 else { return }
    // The system deletes its copy when this returns.
    finish?(Result {
      try FileManager.default.moveItem(at: location, to: image)
      return image
    })
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    if error != nil || (task.response as? HTTPURLResponse)?.statusCode != 200 {
      finish?(.failure(Failure("The update could not be downloaded.")))
    }
  }

  /// The new app is copied beside the old one first, so an interrupted copy never leaves Flux missing.
  private static let swapScript = """
    #!/bin/bash
    set -uo pipefail
    next="$1"; target="$2"; pid="$3"; relaunch="$4"; work="$(dirname "$0")"
    fresh="$(dirname "$target")/.$(basename "$target").new"
    previous="$(dirname "$target")/.$(basename "$target").old"
    finish() {
      rm -rf "$fresh" "$previous"
      if [[ -n "$relaunch" ]]; then open "$target"; fi
      exit "$1"
    }
    rm -rf "$fresh" "$previous"
    ditto "$next" "$fresh" || finish 1
    for _ in $(seq 150); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.2
    done
    kill -0 "$pid" 2>/dev/null && finish 1
    mv "$target" "$previous" || finish 1
    if ! mv "$fresh" "$target"; then
      mv "$previous" "$target"
      finish 1
    fi
    rm -rf "$work"
    finish 0
    """
}
#endif
