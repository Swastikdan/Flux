import AppKit
import Foundation
import NitroUIApp
@_spi(FluxApp) import FluxLibrary

@MainActor
final class AppDelegate: NitroUIAppDelegate {
  #if !DEBUG
  private lazy var update = MacBundles.launch()
  override func resolveBundleURL() -> URL { update ?? super.resolveBundleURL() }
  #endif

  override var windowTitle: String {
    Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "Flux"
  }
  /// Nearly fills a laptop display, and stops growing on a large one.
  override var defaultContentSize: CGSize {
    guard let screen = NSScreen.main?.visibleFrame.size else { return CGSize(width: 1440, height: 900) }
    return CGSize(width: min(screen.width * 0.94, 1680), height: min(screen.height * 0.94, 1050))
  }

  override func mountRoot() {
    super.mountRoot()
    // Nitro installs a title toolbar on pushed screens unless the app owns one.
    window?.toolbar = NSToolbar(identifier: "FluxNavigation")
    window?.toolbar?.isVisible = false
    window?.styleMask.insert(.fullSizeContentView)
    window?.titleVisibility = .hidden
    window?.titlebarAppearsTransparent = true
    window?.titlebarSeparatorStyle = .none
    window?.backgroundColor = .black
    window?.contentMinSize = CGSize(width: 900, height: 600)
    // Keeps the last size. The old name held a small window in the corner.
    window?.setFrameAutosaveName("FluxMainWindow")
    centerWindow()
    alignTrafficLights()
    stopBounce()
    // AppKit puts the buttons back whenever it lays the title bar out again.
    for name in [NSWindow.didResizeNotification, NSWindow.didExitFullScreenNotification, NSWindow.didBecomeKeyNotification, NSWindow.didResignKeyNotification] {
      NotificationCenter.default.addObserver(self, selector: #selector(alignTrafficLights), name: name, object: window)
    }
    // Switching between light and dark lays it out too, without a window event.
    if let close = window?.standardWindowButton(.closeButton), let titlebar = close.superview?.superview {
      for view in [close, titlebar] {
        view.postsFrameChangedNotifications = true
        NotificationCenter.default.addObserver(self, selector: #selector(alignTrafficLights), name: NSView.frameDidChangeNotification, object: view)
      }
    }
  }

  /// Pages start with artwork under the header, so pulling past an edge would show an empty gap.
  /// Set as the gesture begins, because the scroll view decides whether to bounce before it notifies.
  private func stopBounce() {
    NSEvent.addLocalMonitorForEvents(matching: .scrollWheel) { [weak self] event in
      guard event.phase == .began || event.phase == .mayBegin, let window = self?.window, event.window === window
      else { return event }
      var view = window.contentView?.superview?.hitTest(event.locationInWindow)
      while let current = view {
        (current as? NSScrollView)?.verticalScrollElasticity = .none
        view = current.superview
      }
      return event
    }
  }

  private func centerWindow() {
    guard let window, let screen = (window.screen ?? NSScreen.main)?.visibleFrame else { return }
    let size = CGSize(width: min(window.frame.width, screen.width), height: min(window.frame.height, screen.height))
    let origin = CGPoint(x: screen.midX - size.width / 2, y: screen.midY - size.height / 2)
    window.setFrame(CGRect(origin: origin, size: size), display: true)
  }

  /// Centres the window buttons in the app's own 60-point header row.
  @objc private func alignTrafficLights() {
    guard let window, !window.styleMask.contains(.fullScreen),
      let close = window.standardWindowButton(.closeButton), let titlebar = close.superview?.superview
    else { return }
    let height = 60.0
    titlebar.frame = NSRect(x: 0, y: window.frame.height - height, width: window.frame.width, height: height)
    for (index, kind) in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].enumerated() {
      guard let button = window.standardWindowButton(kind) else { continue }
      button.setFrameOrigin(NSPoint(x: 20 + Double(index) * 20, y: (height - button.frame.height) / 2))
    }
  }

  override func registerAppModules() {
    nitroUIRegisterAppModules()
  }

  override func applicationDidFinishLaunching(_ notification: Notification) {
    #if DEBUG
      registerDevLoader()
    #else
      RustImport.runIfNeeded()
    #endif
    super.applicationDidFinishLaunching(notification)
    // A `nitro-ui-macos test` run stays in the background.
    if Self.isTestRun == false {
      NSApp.activate(ignoringOtherApps: true)
      // Map the bundled codecs off the UI thread. The player still resolves its
      // own symbols on demand and handles missing libraries as usual.
      DispatchQueue.global(qos: .utility).async {
        guard let path = Bundle.main.privateFrameworksURL?.appendingPathComponent("mpv-libs/libmpv.2.dylib").path,
              let library = dlopen(path, RTLD_NOW | RTLD_LOCAL | RTLD_NODELETE) else { return }
        dlclose(library)
      }
    }
  }
}

@main
struct FluxNitroMain {
  @MainActor
  static func main() {
    let app = NSApplication.shared
    app.setActivationPolicy(NitroUIAppDelegate.isTestRun ? .accessory : .regular)
    let delegate = AppDelegate()
    app.delegate = delegate
    withExtendedLifetime(delegate) {
      app.run()
    }
  }
}
