internal import Foundation
internal import NitroModules
internal import Security
#if os(macOS)
internal import AppKit
#else
internal import UIKit
#endif

final class HybridFluxStorage: HybridFluxStorageSpec {
  // Signed UI bundle updates are specific to the Android phone runtime.
  static func checkUiUpdate() {}
  static func restartForUpdate() {}
  static func confirmUiUpdate() {}
  static func setUiUpdateListener(listener: (any Callback<String, Void>)?) {}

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
