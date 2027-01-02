#if os(macOS)
internal import AppKit
internal import Foundation
internal import Dispatch
internal import FluxMpv
internal import NitroModules
internal import NitroUIRenderer

// mpv calls from its worker thread. Each load owns a separate context until
// destroy joins that thread. Discard queued events from a superseded load.
private final class Events {
  weak var video: HybridFluxVideo?
  var tracksPending = false
}

private func receive(_ context: UnsafeMutableRawPointer?, _ kind: Int32,
                     _ name: UnsafePointer<CChar>?, _ text: UnsafePointer<CChar>?, _ number: Double) {
  guard let context, let name else { return }
  let events = Unmanaged<Events>.fromOpaque(context).takeUnretainedValue()
  let key = String(cString: name)
  DispatchQueue.main.async { [weak events] in
    events?.video?.handle(kind, key, number)
  }
}

final class HybridFluxVideo: HybridFluxVideoSpec {
  typealias AllowedChildrenType = Never

  let view = FlippedView(frame: .zero)
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  private var player: OpaquePointer?
  private var events = Events()
  private var surface: NSView?
  private var preview: ScrubPreview?
  private var keyMonitor: Any?
  private var closeObserver: NSObjectProtocol?
  private var pipObserver: NSObjectProtocol?
  private var fullscreenObservers: [NSObjectProtocol] = []
  private var onState: (any Callback<(String), Void>)?
  private var progressListeners: [UUID: any Callback<(Double, Double), Void>] = [:]
  private var endedListeners: [UUID: any Callback<(), Void>] = [:]
  private var duration = 0.0
  private var lastProgress = -1.0
  private var ended = false
  private var loaded = false
  private var resizeMode = "contain"
  private var volume = 100.0
  private var videoPath = ""

  override init() throws {
    try super.init()
  }

  private var library: String {
    #if DEBUG
    if let path = ProcessInfo.processInfo.environment["FLUX_LIBMPV"] { return path }
    let brew = "/opt/homebrew/opt/mpv/lib/libmpv.2.dylib"
    if FileManager.default.fileExists(atPath: brew) { return brew }
    #endif
    return Bundle.main.bundleURL.appendingPathComponent("Contents/Frameworks/mpv-libs/libmpv.2.dylib").path
  }

  /// A file with the certificate the user trusted for this server, saved by FluxLibrary's ServerTrust.
  private static func certificate(for source: String) -> String? {
    guard let url = URL(string: source), url.scheme == "https", let host = url.host,
      let saved = UserDefaults.standard.dictionary(forKey: "flux.server.certificates.v1") as? [String: String],
      let certificate = saved["\(host.lowercased()):\(url.port ?? 443)"]
    else { return nil }
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("flux-server.pem")
    let lines = Data(base64Encoded: certificate)?.base64EncodedString(options: .lineLength64Characters) ?? ""
    try? "-----BEGIN CERTIFICATE-----\n\(lines)\n-----END CERTIFICATE-----\n"
      .write(to: file, atomically: true, encoding: .utf8)
    return file.path
  }

  func load(
    source: String, headersJson: String, startAt: Double, rate: Double, muted: Bool, paused: Bool,
    onState: any Callback<(String), Void>
  ) throws {
    reset()
    let path = source.hasPrefix("file://") ? URL(string: source)?.path ?? "" : source
    let headers = try JSONDecoder().decode([String: String].self, from: Data(headersJson.utf8))
    let fields = headers.map { "\($0.key): \($0.value)" }
    guard fields.allSatisfy({ !$0.contains("\r") && !$0.contains("\n") && !$0.contains("\0") }),
          !path.contains("\0"), startAt.isFinite else {
      try onState.callSync("error")
      return
    }
    self.onState = onState
    videoPath = path
    events.video = self
    player = flux_player_create(library, receive, Unmanaged.passUnretained(events).toOpaque(), nil, 0)
    var raw: UnsafeMutableRawPointer?
    guard let player, flux_player_attach(player, &raw) == 0, let raw else {
      reset()
      try onState.callSync("error")
      return
    }
    surface = Unmanaged<NSView>.fromOpaque(raw).takeUnretainedValue()
    attach()
    if path.hasPrefix("/") {
      preview = ScrubPreview(library: library, path: path, host: view)
    }
    let list = fields.map { $0.replacingOccurrences(of: "\\", with: "\\\\")
      .replacingOccurrences(of: ",", with: "\\,") }.joined(separator: ",")
    setRate(rate: rate)
    setMuted(muted: muted)
    setVolume(percent: volume)
    setResizeMode(mode: resizeMode)
    set("pause", paused ? "yes" : "no")
    if let certificate = Self.certificate(for: path) {
      set("tls-ca-file", certificate)
      set("tls-verify", "yes")
    }
    // Read ahead on the network; local files are already fast to read.
    set("cache", path.hasPrefix("/") ? "no" : "yes")
    guard (list.isEmpty || flux_player_set_property(player, "http-header-fields", list) >= 0),
          flux_video_open(player, path, max(0, startAt)) >= 0 else {
      reset()
      try onState.callSync("error")
      return
    }
    keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
      guard let self, let window = self.view.window, event.window === window,
            !(window.firstResponder is NSTextView), !event.isARepeat,
            event.modifierFlags.intersection([.control, .command, .option]).isEmpty,
            event.charactersIgnoringModifiers?.lowercased() == "p" else { return event }
      self.togglePip()
      return nil
    }
    closeObserver = NotificationCenter.default.addObserver(
      forName: NSWindow.willCloseNotification, object: nil, queue: .main
    ) { [weak self] note in
      guard let self, let window = note.object as? NSWindow, window === self.view.window else { return }
      self.releasePlayback()
    }
    observeFullscreen()
  }

  /// The window can also enter or leave fullscreen from the menu or its green button.
  private func observeFullscreen() {
    let report = { [weak self] in
      guard let self, let window = self.view.window else { return }
      try? self.onState?.callSync(window.styleMask.contains(.fullScreen) ? "fullscreen" : "windowed")
    }
    for name in [NSWindow.didEnterFullScreenNotification, NSWindow.didExitFullScreenNotification] {
      fullscreenObservers.append(NotificationCenter.default.addObserver(
        forName: name, object: nil, queue: .main
      ) { _ in report() })
    }
    DispatchQueue.main.async(execute: report)
  }

  private func attach() {
    guard let surface else { return }
    surface.frame = view.bounds
    surface.autoresizingMask = [.width, .height]
    view.addSubview(surface)
  }

  private func togglePip() {
    guard let player, let surface, let content = view.window?.contentView else { return }
    if flux_pip_active(player) != 0 {
      flux_pip_exit(player)
      return
    }
    preview?.hide()
    surface.removeFromSuperview()
    guard flux_pip_enter(player, Unmanaged.passUnretained(content).toOpaque()) == 0,
          let panel = surface.window else {
      attach()
      return
    }
    pipObserver = NotificationCenter.default.addObserver(
      forName: NSWindow.willCloseNotification, object: panel, queue: .main
    ) { [weak self] _ in
      // Let the panel delegate detach the render view before reparenting.
      DispatchQueue.main.async { [weak self, weak surface] in
        guard let self, let surface, self.surface === surface, surface.superview == nil else { return }
        if let token = self.pipObserver { NotificationCenter.default.removeObserver(token) }
        self.pipObserver = nil
        self.attach()
      }
    }
  }

  fileprivate func handle(_ kind: Int32, _ key: String, _ number: Double) {
    if kind == 5 { try? onState?.callSync("error"); return }
    switch key {
    case "loaded":
      loaded = true
      try? onState?.callSync("ready")
    case "paused-for-cache" where loaded:
      try? onState?.callSync(number == 0 ? "ready" : "buffering")
    case "changed:track-list", "sid", "changed:sid", "aid", "changed:aid":
      // Ready reads the initial tracks. A single selection can then change
      // several observed properties before the next main queue turn.
      guard loaded, !events.tracksPending else { return }
      events.tracksPending = true
      DispatchQueue.main.async { [weak events] in
        events?.tracksPending = false
        try? events?.video?.onState?.callSync("tracks")
      }
    case "duration": duration = max(0, number)
    case "time-pos":
      let now = ProcessInfo.processInfo.systemUptime
      guard now - lastProgress >= 0.24 else { return }
      lastProgress = now
      for listener in progressListeners.values { try? listener.callSync(max(0, number), duration) }
    case "eof-reached" where number == 0: ended = false
    case "ended", "eof-reached":
      guard !ended else { return }
      ended = true
      for listener in endedListeners.values { try? listener.callSync() }
    default: break
    }
  }

  private func set(_ key: String, _ value: String) {
    if let player { _ = flux_player_set_property(player, key, value) }
  }

  private func get(_ key: String) -> String {
    guard let player, let value = flux_player_get_property(player, key) else { return "" }
    defer { flux_free(value) }
    return String(cString: value)
  }

  func play() { preview?.hide(); set("pause", "no") }
  func pause() { set("pause", "yes") }
  func setRate(rate: Double) { set("speed", String(max(0.25, min(4, rate)))) }
  func setMuted(muted: Bool) { set("mute", muted ? "yes" : "no") }

  func setVolume(percent: Double) {
    volume = min(100, max(0, percent))
    set("volume", String(volume))
  }

  func addSubtitle(source: String, language: String) throws -> any Promise<String> {
    let promise = Promise_swift__String.pending()
    guard let url = URL(string: source) else { throw RuntimeError("This subtitle can't be opened.") }
    let target = player
    let finish = { [weak self] (file: URL?) in
      DispatchQueue.main.async {
        guard let self, let player = self.player, player == target, let file,
              flux_video_add_subtitle(player, file.path) >= 0 else {
          promise.reject(error: RuntimeError("This subtitle can't be opened."))
          return
        }
        promise.resolve(result: file.lastPathComponent)
      }
    }
    if url.isFileURL {
      finish(url)
    } else {
      SubtitleDownload.start(url, language: language, video: videoPath, completion: finish)
    }
    return promise
  }

  func previewSeek(seconds: Double) {
    guard seconds.isFinite, seconds >= 0, duration > 0 else {
      preview?.hide()
      return
    }
    preview?.show(seconds, duration: duration)
  }

  func seekTo(seconds: Double) {
    preview?.hide()
    guard let player, seconds.isFinite else { return }
    _ = flux_video_seek(player, max(0, seconds))
  }

  func setFullscreen(landscape: Bool) {
    guard let window = view.window, window.styleMask.contains(.fullScreen) != landscape else { return }
    window.toggleFullScreen(nil)
  }

  func configureBackgroundPlayback(enabled: Bool, options: String, onEvent: any Callback<(String), Void>) {}
  func setZoomEnabled(enabled: Bool) {}
  func setSubtitlePreview(enabled: Bool) {}

  private func tracks(_ type: String) -> [[String: String]] {
    let count = Int(get("track-list/count")) ?? 0
    return (0..<max(0, count)).compactMap { i in
      let path = "track-list/\(i)/"
      guard get(path + "type") == type else { return nil }
      var track = ["id": get(path + "id"), "label": get(path + "title"), "language": get(path + "lang")]
      if type == "sub" {
        track["default"] = get(path + "default")
        track["codec"] = get(path + "codec")
        track["forced"] = get(path + "forced")
        track["hearingImpaired"] = get(path + "hearing-impaired")
        track["external"] = get(path + "external")
      }
      return track
    }
  }

  func getTracks() throws -> String {
    var result: [String: Any] = [:]
    for (kind, type, property) in [("audio", "audio", "aid"), ("text", "sub", "sid"), ("video", "video", "vid")] {
      let selected = get(property)
      let items = tracks(type)
      result[kind] = items.map { item -> [String: Any] in
        var row: [String: Any] = item
        row["selected"] = !selected.isEmpty && item["id"] == selected
        return row
      }
      if kind == "text" {
        let secondary = get("secondary-sid")
        result["secondaryIndex"] = items.firstIndex { !secondary.isEmpty && $0["id"] == secondary } ?? -1
      }
    }
    return String(decoding: try JSONSerialization.data(withJSONObject: result), as: UTF8.self)
  }

  func selectTrack(kind: String, index: Double) {
    guard let key = ["audio": "aid", "text": "sid", "secondary": "secondary-sid", "video": "vid"][kind],
          let i = Int(exactly: index) else { return }
    if i < 0 { set(key, "no"); return }
    let items = tracks(kind == "text" || kind == "secondary" ? "sub" : kind)
    if items.indices.contains(i), let id = items[i]["id"] { set(key, id) }
  }

  func setSubtitlePosition(percent: Double) { set("sub-pos", String(100 - min(100, max(0, percent)))) }
  func setSubtitleDelay(seconds: Double) { set("sub-delay", String(format: "%.3f", min(60, max(-60, seconds)))) }

  private func style(_ prefix: String, _ preset: String, _ size: Double) {
    let black = preset.hasPrefix("black-")
    set(prefix + "scale", String(min(2.25, max(0.75, size / 100))))
    set(prefix + "color", black ? "#000000" : preset == "yellow-transparent" ? "#FFD54F" : "#FFFFFF")
    set(prefix + "border-color", black ? "#FFFFFF" : "#000000")
    set(prefix + "border-size", preset == "default" ? "2" : "0")
    set(prefix + "back-color", preset == "white-box" ? "#CC000000" : preset == "black-white" ? "#E6FFFFFF" : "#00000000")
  }

  func setSubtitleStyle(preset: String, sizePercent: Double) { style("sub-", preset, sizePercent) }
  func setSecondarySubtitleStyle(topPercent: Double, preset: String, sizePercent: Double) {
    set("secondary-sub-pos", String(min(100, max(0, topPercent))))
    style("secondary-sub-", preset, sizePercent)
  }

  func setResizeMode(mode: String) {
    resizeMode = mode
    set("keepaspect", mode == "fill" ? "no" : "yes")
    set("panscan", mode == "cover" ? "1" : "0")
  }

  func addOnProgressListener(
    listener: any Callback<(Double, Double), Void>
  ) throws -> ListenerSubscription {
    let id = UUID()
    progressListeners[id] = listener
    let remove: any Callback<(), Void> = .native { [weak self] in
      self?.progressListeners.removeValue(forKey: id)
    }
    return ListenerSubscription(remove: remove)
  }

  func addOnEndedListener(listener: any Callback<(), Void>) throws -> ListenerSubscription {
    let id = UUID()
    endedListeners[id] = listener
    let remove: any Callback<(), Void> = .native { [weak self] in
      self?.endedListeners.removeValue(forKey: id)
    }
    return ListenerSubscription(remove: remove)
  }

  func releasePlayback() {
    reset()
    progressListeners.removeAll()
    endedListeners.removeAll()
  }

  private func reset() {
    events.video = nil
    onState = nil
    preview?.hide()
    preview = nil
    if let keyMonitor { NSEvent.removeMonitor(keyMonitor) }
    keyMonitor = nil
    for token in [closeObserver, pipObserver].compactMap({ $0 }) + fullscreenObservers {
      NotificationCenter.default.removeObserver(token)
    }
    closeObserver = nil
    pipObserver = nil
    fullscreenObservers = []
    if let player { flux_player_destroy(player) }
    player = nil
    surface = nil
    events = Events()
    lastProgress = -1
    duration = 0
    ended = false
    loaded = false
  }

  deinit { reset() }
}
#endif
