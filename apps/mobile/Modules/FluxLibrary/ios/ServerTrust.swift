#if os(macOS)
internal import CryptoKit
internal import Foundation
internal import NitroModules
internal import Security

/// A server on the home network has a certificate that no public authority signed. The user compares its
/// fingerprint once, and from then on that address accepts exactly that certificate.
enum ServerTrust {
  /// The player reads this too, so libmpv can check the same certificate.
  private static let key = "flux.server.certificates.v1"
  private static var saved: [String: String] {
    UserDefaults.standard.dictionary(forKey: key) as? [String: String] ?? [:]
  }

  private static func origin(_ host: String, _ port: Int?) -> String {
    "\(host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))):\(port ?? 443)"
  }

  private static func presented(_ trust: SecTrust) -> Data? {
    (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first.map { SecCertificateCopyData($0) as Data }
  }

  private static func fingerprint(_ certificate: Data) -> String {
    SHA256.hash(data: certificate).map { String(format: "%02X", $0) }.joined(separator: ":")
  }

  /// An address without a saved certificate keeps the system's rules. A different certificate is refused.
  static func answer(
    _ challenge: URLAuthenticationChallenge
  ) -> (URLSession.AuthChallengeDisposition, URLCredential?) {
    let space = challenge.protectionSpace
    guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust, let trust = space.serverTrust,
      let expected = saved[origin(space.host, space.port)]
    else { return (.performDefaultHandling, nil) }
    guard presented(trust)?.base64EncodedString() == expected else { return (.cancelAuthenticationChallenge, nil) }
    return (.useCredential, URLCredential(trust: trust))
  }

  /// Describes the certificate without sending the server a request.
  static func inspect(_ address: String, _ done: @escaping (Result<String, Error>) -> Void) {
    fetch(address) { result in
      done(result.flatMap { certificate, origin in
        let known = saved[origin]
        let encoded = certificate.base64EncodedString()
        return Result {
          try json([
            "fingerprint": fingerprint(certificate), "trusted": known == encoded,
            "changed": known != nil && known != encoded,
          ])
        }
      })
    }
  }

  static func trust(_ address: String, _ expected: String, _ done: @escaping (Result<String, Error>) -> Void) {
    fetch(address) { result in
      done(result.flatMap { certificate, origin in
        guard fingerprint(certificate) == expected else {
          return .failure(RuntimeError("The server certificate changed. Check it again."))
        }
        UserDefaults.standard.set(
          saved.merging([origin: certificate.base64EncodedString()]) { _, new in new }, forKey: key)
        return .success(expected)
      })
    }
  }

  static func json(_ value: Any) throws -> String {
    String(decoding: try JSONSerialization.data(withJSONObject: value), as: UTF8.self)
  }

  private static func fetch(_ address: String, _ done: @escaping (Result<(Data, String), Error>) -> Void) {
    guard let url = URL(string: address), url.scheme == "https", let host = url.host, url.user == nil else {
      return done(.failure(RuntimeError("Invalid server address.")))
    }
    let inspector = Inspector()
    let session = URLSession(configuration: .ephemeral, delegate: inspector, delegateQueue: nil)
    session.dataTask(with: URLRequest(url: url, timeoutInterval: 8)) { _, _, _ in
      guard let certificate = inspector.certificate else {
        return done(.failure(RuntimeError("The server did not present a certificate.")))
      }
      done(.success((certificate, origin(host, url.port))))
    }.resume()
    session.finishTasksAndInvalidate()
  }

  private final class Inspector: NSObject, URLSessionDelegate {
    var certificate: Data?

    func urlSession(
      _ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
      completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
      certificate = challenge.protectionSpace.serverTrust.flatMap(ServerTrust.presented)
      completionHandler(.cancelAuthenticationChallenge, nil)
    }
  }
}
#endif
