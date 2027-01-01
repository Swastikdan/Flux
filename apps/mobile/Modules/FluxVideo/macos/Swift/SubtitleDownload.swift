#if os(macOS)
internal import Foundation

/// Fetches one OpenSubtitles file and keeps it beside the video, where playback finds it again.
final class SubtitleDownload: NSObject, URLSessionTaskDelegate {
  private static let limit = 5_000_000

  static func start(_ url: URL, language: String, video: String, completion: @escaping @Sendable (URL?) -> Void) {
    guard url.scheme == "https", url.user == nil, url.port == nil,
          url.host?.range(of: "^subs[0-9]*\\.strem\\.io$", options: .regularExpression) != nil else {
      completion(nil)
      return
    }
    let session = URLSession(configuration: .ephemeral, delegate: SubtitleDownload(), delegateQueue: nil)
    session.dataTask(with: URLRequest(url: url, timeoutInterval: 20)) { data, response, _ in
      session.finishTasksAndInvalidate()
      guard let data, data.count <= limit, (response as? HTTPURLResponse)?.statusCode == 200,
            data.range(of: Data("-->".utf8)) != nil else {
        completion(nil)
        return
      }
      completion(save(data, language: language, video: video))
    }.resume()
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
    completionHandler(nil)
  }

  private static func save(_ data: Data, language: String, video: String) -> URL? {
    let code = language.filter { $0.isASCII && ($0.isLetter || $0 == "-") }.prefix(12)
    let local = video.hasPrefix("/")
    let source = URL(fileURLWithPath: local ? video : "/Subtitle")
    let stem = source.deletingPathExtension().lastPathComponent
    let temporary = FileManager.default.temporaryDirectory
    // A video on a read-only disk or a stream keeps its subtitle for this session only.
    for folder in local ? [source.deletingLastPathComponent(), temporary] : [temporary] {
      for copy in 1...50 {
        let suffix = copy == 1 ? "" : ".\(copy)"
        let file = folder.appendingPathComponent("\(stem)\(suffix).\(code.isEmpty ? "und" : String(code)).srt")
        do {
          try data.write(to: file, options: .withoutOverwriting)
          return file
        } catch CocoaError.fileWriteFileExists {
          continue
        } catch {
          break
        }
      }
    }
    return nil
  }
}
#endif
