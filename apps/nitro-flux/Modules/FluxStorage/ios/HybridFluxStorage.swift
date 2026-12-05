internal import Foundation
internal import NitroModules
internal import Security

final class HybridFluxStorage: HybridFluxStorageSpec {
  private static let secureKeys = Set(["flux.sync.session.v1", "flux.movy.accounts.v1", "flux.movy.queue.v1"])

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
