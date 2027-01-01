import Foundation
import SQLite3

/// Carries a library over from the Rust Mac app the first time this app opens after replacing it.
/// The old files stay where they are, so going back to the Rust app loses nothing.
enum RustImport {
  private typealias Row = [String: Any]

  static func runIfNeeded() {
    let defaults = UserDefaults.standard
    guard defaults.object(forKey: "flux.preferences.v1") == nil,
      let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
    else { return }
    let player = support.appendingPathComponent("Flux/Player")
    let library = player.appendingPathComponent("library.sqlite")
    guard FileManager.default.fileExists(atPath: library.path) else { return }

    var database: OpaquePointer?
    defer { sqlite3_close(database) }
    guard sqlite3_open_v2(library.path, &database, SQLITE_OPEN_READONLY, nil) == SQLITE_OK, let database
    else { return }
    sqlite3_busy_timeout(database, 2000)
    var preferences: Row = ["onboardingCompleted": true]

    let roots = rows(
      database,
      "SELECT roots.path, libraries.name, libraries.kind FROM roots JOIN libraries ON libraries.id = library_id ORDER BY roots.id")
    save(
      roots.compactMap { root -> Row? in
        guard let path = root["path"] as? String, let name = root["name"] as? String else { return nil }
        return [
          "uri": URL(fileURLWithPath: path, isDirectory: true).absoluteString, "name": name,
          "kind": root["kind"] as? String == "tv" ? "tv" : "movies", "files": [Row](),
        ]
      }, "flux.library.v1")

    save(titles(database), "flux.rust-import.v1")

    let credentials = player.appendingPathComponent("credentials")
    if let token = text(credentials.appendingPathComponent("pebbly")) {
      let config = rows(database, "SELECT value FROM settings WHERE key = 'pebbly_config'").first?["value"] as? String
      save(
        ["url": object(config)?["url"] as? String ?? "", "token": token, "lastSyncAt": NSNull()] as Row,
        "flux.pebbly.v1")
    }
    if let old = object(text(credentials.appendingPathComponent("server.json"))),
      let address = old["address"] as? String, let server = old["server_id"] as? String,
      let token = old["token"] as? String, let user = old["user"] as? Row, let device = old["device"] as? Row
    {
      save(
        [
          "address": address, "serverId": server, "token": token, "user": user, "device": device,
          "connectedAt": ISO8601DateFormatter().string(from: Date()),
        ] as Row, "flux.server.session.v1")
      preferences["connected"] = true
      preferences["serverUrl"] = address
      if let url = URL(string: address), let host = url.host, let pem = old["certificate"] as? String {
        // The same record FluxLibrary's ServerTrust keeps: host:port to the certificate's DER in base64.
        let der = pem.components(separatedBy: .newlines).filter { !$0.hasPrefix("-----") }.joined()
        defaults.set(["\(host.lowercased()):\(url.port ?? 443)": der], forKey: "flux.server.certificates.v1")
      }
    }
    // Written last: it marks the import as done.
    save(preferences, "flux.preferences.v1")
  }

  /// Everything that names a title, as the files it covers. The page matches them once it has read the folders.
  private static func titles(_ database: OpaquePointer) -> Row {
    var episodes: [String: String] = [:]
    for item in rows(database, "SELECT title, path FROM items WHERE season IS NOT NULL") {
      if let title = item["title"] as? String { episodes[title.lowercased()] = item["path"] as? String }
    }
    // `m:/path/to/movie.mkv`, or `s:show name`.
    func file(_ key: Any?) -> String? {
      guard let key = key as? String else { return nil }
      let value = String(key.dropFirst(2))
      return (key.hasPrefix("m:") ? value : episodes[value]).map(address)
    }
    func marked(_ kind: String) -> [String] {
      rows(database, "SELECT title_key FROM marks WHERE kind = '\(kind)' ORDER BY created_at DESC")
        .compactMap { file($0["title_key"]) }
    }
    return [
      "progress": rows(database, "SELECT path, position, duration FROM progress ORDER BY updated")
        .compactMap { entry -> Row? in
          guard let path = entry["path"] as? String, let position = entry["position"] as? Double,
            let duration = entry["duration"] as? Double, duration > 0
          else { return nil }
          // The Rust app's own rule for a finished video.
          let finished = position / duration >= 0.92 || (duration > 1200 && duration - position < 120)
          return ["uri": address(path), "position": finished ? duration : position, "duration": duration]
        },
      "watchlist": marked("watchlist"),
      "hidden": marked("hidden"),
      "collections": rows(database, "SELECT id, name FROM collections ORDER BY created_at").map { collection in
        [
          "name": collection["name"] ?? "",
          "files": rows(
            database,
            "SELECT title_key FROM collection_items WHERE collection_id = \(collection["id"] ?? 0) ORDER BY added_at")
            .compactMap { file($0["title_key"]) },
        ]
      },
    ]
  }

  private static func address(_ path: String) -> String { URL(fileURLWithPath: path).absoluteString }

  private static func text(_ file: URL) -> String? {
    let value = (try? String(contentsOf: file, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines)
    return value?.isEmpty == false ? value : nil
  }

  private static func object(_ json: String?) -> Row? {
    json.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? Row }
  }

  private static func save(_ value: Any, _ key: String) {
    guard let data = try? JSONSerialization.data(withJSONObject: value) else { return }
    UserDefaults.standard.set(String(decoding: data, as: UTF8.self), forKey: key)
  }

  private static func rows(_ database: OpaquePointer, _ sql: String) -> [Row] {
    var statement: OpaquePointer?
    defer { sqlite3_finalize(statement) }
    // A library from an early version can lack a table. Leave that part out.
    guard sqlite3_prepare_v2(database, sql, -1, &statement, nil) == SQLITE_OK else { return [] }
    var result: [Row] = []
    while sqlite3_step(statement) == SQLITE_ROW {
      var row: Row = [:]
      for column in 0..<sqlite3_column_count(statement) {
        guard let name = sqlite3_column_name(statement, column).map({ String(cString: $0) }) else { continue }
        switch sqlite3_column_type(statement, column) {
        case SQLITE_INTEGER: row[name] = Int(sqlite3_column_int64(statement, column))
        case SQLITE_FLOAT: row[name] = sqlite3_column_double(statement, column)
        case SQLITE_TEXT: row[name] = sqlite3_column_text(statement, column).map { String(cString: $0) }
        default: break
        }
      }
      result.append(row)
    }
    return result
  }
}
