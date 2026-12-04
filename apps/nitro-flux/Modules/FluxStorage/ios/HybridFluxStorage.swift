internal import Foundation
internal import NitroModules

final class HybridFluxStorage: HybridFluxStorageSpec {
  static func read(key: String) throws -> String {
    return UserDefaults.standard.string(forKey: key) ?? ""
  }

  static func write(key: String, value: String) throws {
    UserDefaults.standard.set(value, forKey: key)
  }

  static func remove(key: String) throws {
    UserDefaults.standard.removeObject(forKey: key)
  }
}
