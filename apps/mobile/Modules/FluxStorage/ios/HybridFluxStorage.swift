internal import Foundation
internal import NitroModules
internal import Security
internal import WebKit
#if os(macOS)
internal import AppKit
#else
internal import UIKit
#endif

#if os(macOS)
/// Turns each horizontal scroll gesture into one step, however far it travels or coasts.
private final class SwipeMonitor {
  nonisolated(unsafe) private static var current: SwipeMonitor?

  private let send: (String) -> Bool
  private var monitor: Any?
  private var travel = CGPoint.zero
  private var stepped = false
  private var lastWheelStep: TimeInterval = 0

  static func listen(_ send: ((String) -> Bool)?) {
    current.flatMap(\.monitor).map(NSEvent.removeMonitor)
    current = send.map(SwipeMonitor.init)
  }

  private init(_ send: @escaping (String) -> Bool) {
    self.send = send
    monitor = NSEvent.addLocalMonitorForEvents(matching: .scrollWheel) { [weak self] event in
      self?.handle(event) == true ? nil : event
    }
  }

  private func handle(_ event: NSEvent) -> Bool {
    guard event.momentumPhase.isEmpty else { return stepped }
    if event.phase.isEmpty {
      // A tilting wheel has no gesture, so time separates its steps.
      guard abs(event.scrollingDeltaX) > abs(event.scrollingDeltaY) else { return false }
      guard event.timestamp - lastWheelStep > 0.25 else { return true }
      lastWheelStep = event.timestamp
      return step(event.scrollingDeltaX)
    }
    if event.phase.contains(.began) || event.phase.contains(.mayBegin) {
      travel = .zero
      stepped = false
    }
    travel.x += event.scrollingDeltaX
    travel.y += event.scrollingDeltaY
    if !stepped, abs(travel.x) > 40, abs(travel.x) > abs(travel.y) * 1.5 { stepped = step(travel.x) }
    return stepped
  }

  private func step(_ deltaX: CGFloat) -> Bool { send(deltaX > 0 ? "left" : "right") }
}
#endif

final class HybridFluxStorage: HybridFluxStorageSpec {
  // Mac update checks and installation use the existing desktop installer.
  static func checkUiUpdate() {}
  static func restartForUpdate(automatic: Bool) {}
  static func confirmUiUpdate() {
    #if os(macOS)
    NotificationCenter.default.post(name: Notification.Name("FluxUIStarted"), object: nil)
    #endif
  }
  static func isTelevision() -> Bool { false }
  /// On a Mac, reports two-finger swipes as the `left` and `right` keys.
  static func setRemoteListener(listener: (any Callback<String, Bool>)?) {
    #if os(macOS)
    SwipeMonitor.listen(listener.map { listener in { key in (try? listener.callSync(key)) ?? false } })
    #endif
  }
  static func setUiUpdateListener(listener: (any Callback<String, Void>)?) {}

  static func openPreview(html: String, options: String, listener: any Callback<String, Void>) {
    DispatchQueue.main.async {
      #if os(macOS)
      guard let window = NSApplication.shared.keyWindow ?? NSApplication.shared.mainWindow
          ?? NSApplication.shared.windows.first(where: { $0.isVisible && $0.canBecomeMain }),
        let content = window.contentView,
        !content.subviews.contains(where: { $0 is FluxPreviewView }) else {
          _ = try? listener.callSync("error")
          return
      }
      let player = FluxPreviewView(frame: content.bounds)
      player.report = { event in _ = try? listener.callSync(event) }
      content.addSubview(player)
      player.start(html)
      #else
      guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
        .first(where: { $0.activationState == .foregroundActive }),
        var host = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController else {
          _ = try? listener.callSync("error")
          return
      }
      while let presented = host.presentedViewController { host = presented }
      guard !(host is FluxPreviewController) else {
        _ = try? listener.callSync("error")
        return
      }
      let player = FluxPreviewController()
      player.modalPresentationStyle = .fullScreen
      player.report = { event in _ = try? listener.callSync(event) }
      host.present(player, animated: true)
      player.loadViewIfNeeded()
      player.loadPreview(html)
      #endif
    }
  }

  static func openWebURL(url: String) throws {
    guard let target = URL(string: url), ["http", "https"].contains(target.scheme ?? ""),
      target.host?.isEmpty == false else { throw URLError(.badURL) }
    DispatchQueue.main.async {
      #if os(macOS)
      NSWorkspace.shared.open(target)
      #else
      UIApplication.shared.open(target)
      #endif
    }
  }

  private static let secureKeys = Set(["flux.sync.session.v1"])

  private static func credential(_ key: String) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Bundle.main.bundleIdentifier ?? "Flux Beta",
      kSecAttrAccount as String: key,
    ]
  }

  private static func check(_ status: OSStatus) throws {
    guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
  }

  private static var motionObservers: [NSObjectProtocol] = []

  #if os(macOS)
  private static let activityChanges = [
    NSApplication.didResignActiveNotification,
    NSApplication.didBecomeActiveNotification,
  ]
  private static let accessibilityCenter = NSWorkspace.shared.notificationCenter
  private static let motionChange = NSWorkspace.accessibilityDisplayOptionsDidChangeNotification

  static func isForeground() -> Bool { NSApplication.shared.isActive }
  private static var reducedMotion: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
  #else
  private static let activityChanges = [
    UIApplication.didEnterBackgroundNotification,
    UIApplication.didBecomeActiveNotification,
  ]
  private static let accessibilityCenter = NotificationCenter.default
  private static let motionChange = UIAccessibility.reduceMotionStatusDidChangeNotification

  static func isForeground() -> Bool { UIApplication.shared.applicationState != .background }

  private static var reducedMotion: Bool { UIAccessibility.isReduceMotionEnabled }
  #endif

  private static var activityObservers: [NSObjectProtocol] = []

  static func setActivityListener(listener: (any Callback<Bool, Void>)?) {
    let center = NotificationCenter.default
    for observer in activityObservers { center.removeObserver(observer) }
    activityObservers.removeAll()
    guard let listener else { return }
    let update: () -> Void = { _ = try? listener.callSync(Self.isForeground()) }
    activityObservers = activityChanges
      .map { name in center.addObserver(forName: name, object: nil, queue: .main) { _ in update() } }
    update()
  }

  static func setMotionListener(listener: (any Callback<Bool, Void>)?) {
    let center = NotificationCenter.default
    for observer in motionObservers {
      center.removeObserver(observer)
      if accessibilityCenter !== center { accessibilityCenter.removeObserver(observer) }
    }
    motionObservers.removeAll()
    guard let listener else { return }
    let update: () -> Void = {
      _ = try? listener.callSync(Self.isForeground() && !Self.reducedMotion)
    }
    motionObservers = activityChanges.map { name in
      center.addObserver(forName: name, object: nil, queue: .main) { _ in update() }
    }
    motionObservers.append(
      accessibilityCenter.addObserver(forName: motionChange, object: nil, queue: .main) { _ in update() }
    )
    update()
  }

  static func read(key: String) throws -> String {
    guard secureKeys.contains(key) else { return UserDefaults.standard.string(forKey: key) ?? "" }
    var query = credential(key)
    query[kSecReturnData as String] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { return "" }
    try check(status)
    return (result as? Data).flatMap { String(data: $0, encoding: .utf8) } ?? ""
  }

  static func write(key: String, value: String) throws {
    guard secureKeys.contains(key) else {
      UserDefaults.standard.set(value, forKey: key)
      return
    }
    let fields = [kSecValueData as String: Data(value.utf8)]
    let status = SecItemUpdate(credential(key) as CFDictionary, fields as CFDictionary)
    if status == errSecItemNotFound {
      var item = credential(key).merging(fields) { _, value in value }
      item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
      try check(SecItemAdd(item as CFDictionary, nil))
    } else {
      try check(status)
    }
  }

  static func remove(key: String) throws {
    guard secureKeys.contains(key) else {
      UserDefaults.standard.removeObject(forKey: key)
      return
    }
    let status = SecItemDelete(credential(key) as CFDictionary)
    if status != errSecItemNotFound { try check(status) }
  }
}

private let previewOrigin = URL(string: "https://flux.invalid/")!

private func previewWebView() -> WKWebView {
  let config = WKWebViewConfiguration()
  config.websiteDataStore = .nonPersistent()
  config.preferences.javaScriptCanOpenWindowsAutomatically = false
  config.mediaTypesRequiringUserActionForPlayback = []
  #if os(macOS)
  if #available(macOS 12.3, *) { config.preferences.isElementFullscreenEnabled = true }
  #else
  config.allowsInlineMediaPlayback = true
  #endif
  let web = WKWebView(frame: .zero, configuration: config)
  #if os(macOS)
  // Shows the black view behind it until the page paints, instead of white.
  web.setValue(false, forKey: "drawsBackground")
  #endif
  return web
}

private func loadPreviewDocument(_ html: String, in web: WKWebView, while active: @escaping () -> Bool) {
  let domains = [
    "doubleclick.net", "googlesyndication.com", "googleadservices.com",
    "google-analytics.com", "googletagmanager.com", "adservice.google.com",
    "connect.facebook.net", "adsrvr.org", "popads.net",
    "popcash.net", "adsterra.com", "exoclick.com"
  ]
  let rules = domains.map { domain in
    ["trigger": ["url-filter": ".*", "if-domain": ["*" + domain]] as [String: Any],
     "action": ["type": "block"]] as [String: Any]
  }
  let data = try? JSONSerialization.data(withJSONObject: rules)
  WKContentRuleListStore.default().compileContentRuleList(
    forIdentifier: "FluxPreviewPrivacy",
    encodedContentRuleList: data.flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
  ) { list, _ in
    guard active() else { return }
    if let list { web.configuration.userContentController.add(list) }
    web.loadHTMLString(html, baseURL: previewOrigin)
  }
}

private func observePreviewEvents(
  _ web: WKWebView, report: @escaping (String) -> Void
) -> NSKeyValueObservation {
  web.observe(\.title, options: [.new]) { web, _ in
    guard let value = web.title, value.hasPrefix("flux:"), value.count < 256 else { return }
    report(String(value.dropFirst(5)))
  }
}

/// The main frame only ever shows our own document. `web.url` already names it while this decision is pending.
private func previewAllows(_ action: WKNavigationAction) -> Bool {
  action.targetFrame?.isMainFrame == false
    ? action.request.url?.scheme == "https"
    : action.targetFrame != nil && action.request.url == previewOrigin && action.navigationType == .other
}

#if os(macOS)
/// Covers the window content until the user goes back or presses Escape.
private final class FluxPreviewView: NSView, WKNavigationDelegate {
  var report: ((String) -> Void)?
  private let web = previewWebView()
  private var observation: NSKeyValueObservation?
  private var keyMonitor: Any?

  override init(frame: NSRect) {
    super.init(frame: frame)
    autoresizingMask = [.width, .height]
    wantsLayer = true
    layer?.backgroundColor = NSColor.black.cgColor
    layer?.zPosition = 1000
    web.navigationDelegate = self
    // The window buttons and Back share a bar, clear of the player's own controls.
    web.frame = NSRect(x: 0, y: 0, width: bounds.width, height: bounds.height - 52)
    web.autoresizingMask = [.width, .height]
    addSubview(web)
    let close = NSButton(
      image: NSImage(systemSymbolName: "chevron.backward", accessibilityDescription: "Back")
        ?? NSImage(),
      target: self, action: #selector(stopPreview))
    close.isBordered = false
    close.contentTintColor = .white
    close.symbolConfiguration = NSImage.SymbolConfiguration(pointSize: 14, weight: .semibold)
    close.wantsLayer = true
    close.layer?.backgroundColor = NSColor(white: 0.17, alpha: 1).cgColor
    close.layer?.cornerRadius = 16
    close.toolTip = "Back"
    close.translatesAutoresizingMaskIntoConstraints = false
    addSubview(close)
    NSLayoutConstraint.activate([
      close.topAnchor.constraint(equalTo: topAnchor, constant: 14),
      close.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 96),
      close.widthAnchor.constraint(equalToConstant: 32),
      close.heightAnchor.constraint(equalToConstant: 32)
    ])
  }

  required init?(coder: NSCoder) { nil }

  func start(_ html: String) {
    observation = observePreviewEvents(web) { [weak self] event in self?.report?(event) }
    // The video frame takes the keyboard, so Escape is read before it gets there.
    keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
      guard let self, event.keyCode == 53, event.window === self.window else { return event }
      self.stopPreview()
      return nil
    }
    window?.makeFirstResponder(web)
    loadPreviewDocument(html, in: web) { [weak self] in self?.report != nil }
  }

  // Keep clicks, scrolls and hovers from reaching the page underneath.
  override func scrollWheel(with event: NSEvent) {}
  override func mouseDown(with event: NSEvent) {}
  override func rightMouseDown(with event: NSEvent) {}

  override func viewDidMoveToWindow() {
    guard let window else { return stopPreview() }
    // A closed window keeps its views, and the app keeps running without it.
    NotificationCenter.default.addObserver(
      self, selector: #selector(stopPreview), name: NSWindow.willCloseNotification, object: window)
  }

  @objc private func stopPreview() {
    guard let report else { return }
    self.report = nil
    observation = nil
    if let keyMonitor { NSEvent.removeMonitor(keyMonitor) }
    keyMonitor = nil
    NotificationCenter.default.removeObserver(self)
    // WebKit can hold on to a page that is playing, so end its media first.
    web.setAllMediaPlaybackSuspended(true)
    web.closeAllMediaPresentations()
    web.stopLoading()
    web.loadHTMLString("", baseURL: nil)
    removeFromSuperview()
    report("closed")
  }

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
               decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    // YouTube offers this link when an owner doesn't allow a video in other apps.
    if action.targetFrame == nil, action.navigationType == .linkActivated, let url = action.request.url,
      url.scheme == "https", url.host == "www.youtube.com" {
      NSWorkspace.shared.open(url)
    }
    decisionHandler(report == nil || previewAllows(action) ? .allow : .cancel)
  }
}
#endif

#if os(iOS)
private final class FluxPreviewController: UIViewController, WKNavigationDelegate {
  var report: ((String) -> Void)?
  private var observation: NSKeyValueObservation?
  let web = previewWebView()

  func loadPreview(_ html: String) {
    loadPreviewDocument(html, in: web) { [weak self] in self?.report != nil }
  }

  override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .landscapeRight }
  override var preferredInterfaceOrientationForPresentation: UIInterfaceOrientation { .landscapeRight }
  override var prefersStatusBarHidden: Bool { true }
  override var prefersHomeIndicatorAutoHidden: Bool { true }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    if #available(iOS 16.0, *) {
      view.window?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: .landscapeRight))
    }
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .black
    web.navigationDelegate = self
    web.isOpaque = false
    web.scrollView.isScrollEnabled = false
    web.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(web)
    let close = UIButton(type: .system)
    close.setImage(UIImage(systemName: "chevron.backward.circle.fill"), for: .normal)
    close.setPreferredSymbolConfiguration(UIImage.SymbolConfiguration(pointSize: 30), forImageIn: .normal)
    close.tintColor = .white
    close.accessibilityLabel = "Back"
    close.addTarget(self, action: #selector(stopPreview), for: .touchUpInside)
    close.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(close)
    let guide = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      web.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      web.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      web.topAnchor.constraint(equalTo: view.topAnchor),
      web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      close.topAnchor.constraint(equalTo: guide.topAnchor, constant: 8),
      close.leadingAnchor.constraint(equalTo: guide.leadingAnchor, constant: 8),
      close.widthAnchor.constraint(equalToConstant: 48),
      close.heightAnchor.constraint(equalToConstant: 48)
    ])
    observation = observePreviewEvents(web) { [weak self] event in self?.report?(event) }
    NotificationCenter.default.addObserver(self, selector: #selector(stopPreview),
      name: UIApplication.didEnterBackgroundNotification, object: nil)
  }

  @objc private func stopPreview() {
    observation = nil
    web.stopLoading()
    web.removeFromSuperview()
    report?("closed")
    report = nil
    dismiss(animated: true)
  }

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
               decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    decisionHandler(previewAllows(action) ? .allow : .cancel)
  }
}
#endif
