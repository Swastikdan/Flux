#if os(macOS)
internal import CryptoKit
public import Foundation
internal import Security

/// Only the release app loads external bytecode. Each native build has its own
/// slot, so a DMG upgrade never starts with code meant for another runtime.
@_spi(FluxApp) public final class MacBundles {
  static let shared: MacBundles? = {
    guard Bundle.main.bundleIdentifier == "com.flux.nitro",
      let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String,
      let native = Int(build), native > 0,
      let pin = Bundle.main.object(forInfoDictionaryKey: "FluxUpdateSigner") as? String
    else { return nil }
    let root = URL.applicationSupportDirectory.appending(path: "com.flux.nitro/Updates/\(native)")
    return MacBundles(root: root, native: native, pin: pin)
  }()

  struct Update {
    let build: Int
    let version: String
    let digest: String
    var base: String { "https://github.com/Swastikdan/Flux/releases/download/v\(version)-build.\(build)/" }
  }

  private struct State: Codable {
    var highest: Int
    var pending: Int?
    var confirmed: Int?
  }

  private let root: URL
  private let native: Int
  private let pin: String
  private let lock = NSLock()
  private var state: State
  private(set) var running: Update?
  private var observer: NSObjectProtocol?

  init(root: URL, native: Int, pin: String) {
    self.root = root
    self.native = native
    self.pin = pin
    state = (try? JSONDecoder().decode(State.self, from: Data(contentsOf: root.appending(path: "state.json"))))
      ?? State(highest: native)
  }

  private func save(_ next: State) throws {
    try JSONEncoder().encode(next).write(to: root.appending(path: "state.json"), options: .atomic)
    state = next
  }

  private func file(_ build: Int, _ ext: String) -> URL { root.appending(path: "\(build).\(ext)") }

  static func hash(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
  }

  func verify(_ data: Data) throws -> Update {
    let invalid = MacUpdate.Failure("Flux could not verify this UI update.")
    guard data.count <= 16_384, let text = String(data: data, encoding: .utf8) else { throw invalid }
    let lines = text.components(separatedBy: "\n")
    guard lines.count == 3, let signature = Data(base64Encoded: lines[1]),
      let bytes = Data(base64Encoded: lines[2]), Self.hash(bytes) == pin,
      let cert = SecCertificateCreateWithData(nil, bytes as CFData),
      let key = SecCertificateCopyKey(cert) else { throw invalid }
    let rsa = SecKeyAlgorithm.rsaSignatureMessagePKCS1v15SHA256
    let algorithm = SecKeyIsAlgorithmSupported(key, .verify, rsa) ? rsa : .ecdsaSignatureMessageX962SHA256
    guard SecKeyVerifySignature(key, algorithm, Data((lines[0] + "\n").utf8) as CFData, signature as CFData, nil)
    else { throw invalid }
    let fields = lines[0].components(separatedBy: "|")
    guard fields.count == 6, fields[0] == "flux-mac-v1", Int(fields[1]) == native,
      let build = Int(fields[2]), build > native,
      fields[3].range(of: #"^[0-9]+\.[0-9]+\.[0-9]+$"#, options: .regularExpression) != nil,
      fields[5].range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil
    else { throw invalid }
    return Update(build: build, version: fields[3], digest: fields[5])
  }

  func stage(_ manifest: Data, bundle: Data) throws {
    let update = try verify(manifest)
    guard !bundle.isEmpty, bundle.count <= 16 * 1024 * 1024, Self.hash(bundle) == update.digest
    else { throw MacUpdate.Failure("The UI download did not match the release.") }
    try lock.withLock {
      if state.pending == update.build { return }
      guard update.build > state.highest else { throw MacUpdate.Failure("This update was already tried.") }
      try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
      try bundle.write(to: file(update.build, "hbc"), options: .atomic)
      try manifest.write(to: file(update.build, "txt"), options: .atomic)
      try save(State(highest: update.build, pending: update.build, confirmed: state.confirmed))
    }
  }

  private func checked(_ build: Int) -> Update? {
    guard let data = try? Data(contentsOf: file(build, "txt")), let update = try? verify(data),
      update.build == build, let bundle = try? Data(contentsOf: file(build, "hbc")),
      Self.hash(bundle) == update.digest else { return nil }
    return update
  }

  /// Consume the trial on disk before Hermes evaluates it. Even a fatal error
  /// before React mounts leaves the last confirmed bundle selected next time.
  func begin() -> URL? {
    if let running { return file(running.build, "hbc") }
    if let pending = state.pending {
      var next = state
      next.pending = nil
      if (try? save(next)) != nil { running = checked(pending) }
    }
    if running == nil, let confirmed = state.confirmed { running = checked(confirmed) }
    let keep = [running?.build, state.pending, state.confirmed].compactMap { $0 }
    for url in (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? [] {
      if ["txt", "hbc"].contains(url.pathExtension),
        let id = Int(url.deletingPathExtension().lastPathComponent), !keep.contains(id) {
        try? FileManager.default.removeItem(at: url)
      }
    }
    return running.map { file($0.build, "hbc") }
  }

  func confirm() {
    lock.withLock {
      guard let running, running.build != state.confirmed else { return }
      var next = state
      next.confirmed = running.build
      try? save(next)
    }
  }

  public static func launch() -> URL? {
    guard let store = shared else { return nil }
    let url = store.begin()
    // Process-local metadata for release discovery, including trials we must skip.
    UserDefaults.standard.register(defaults: [
      "flux.mac.native": String(store.native), "flux.mac.highest": String(store.state.highest),
    ])
    if url != nil {
      store.observer = NotificationCenter.default.addObserver(
        forName: Notification.Name("FluxUIStarted"), object: nil, queue: nil
      ) { _ in store.confirm() }
    }
    return url
  }
}
#endif
