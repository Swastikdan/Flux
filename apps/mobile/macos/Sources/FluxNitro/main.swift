import AppKit
import Foundation
import NitroUIApp

@MainActor
final class AppDelegate: NitroUIAppDelegate {
  override var windowTitle: String { "Flux Nitro" }
  override var defaultContentSize: CGSize { CGSize(width: 960, height: 640) }

  override func mountRoot() {
    super.mountRoot()
    window?.contentMinSize = CGSize(width: 900, height: 600)
    window?.setFrameAutosaveName("FluxNitroMainWindow")
  }

  override func registerAppModules() {
    nitroUIRegisterAppModules()
  }

  override func applicationDidFinishLaunching(_ notification: Notification) {
    #if DEBUG
      registerDevLoader()
    #endif
    super.applicationDidFinishLaunching(notification)
    // A `nitro-ui-macos test` run stays in the background.
    if Self.isTestRun == false {
      NSApp.activate(ignoringOtherApps: true)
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
