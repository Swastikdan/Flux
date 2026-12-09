internal import NitroModules
internal import NitroUIRenderer
internal import UIKit
internal import WebKit

private let cnoOrigin = URL(string: "https://beta.cno.to")

final class HybridFluxWebView: HybridFluxWebViewSpec {
  typealias AllowedChildrenType = Never

  let view: WKWebView
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  override init() throws {
    let configuration = WKWebViewConfiguration()
    configuration.allowsInlineMediaPlayback = true
    configuration.mediaTypesRequiringUserActionForPlayback = []
    view = WKWebView(frame: .zero, configuration: configuration)
    try super.init()
    view.backgroundColor = .black
    view.isOpaque = false
    view.scrollView.isScrollEnabled = false
    view.scrollView.bounces = false
  }

  private var bridge: FluxPlaybackBridge?

  func load(html: String, url: String, onEvent: any Callback<(String), Void>) throws {
    let controller = view.configuration.userContentController
    controller.removeScriptMessageHandler(forName: "fluxPlayback")
    let delegate = FluxPlaybackBridge(url: url, onEvent: onEvent)
    bridge = delegate
    view.navigationDelegate = delegate
    view.uiDelegate = delegate
    controller.add(delegate, name: "fluxPlayback")
    view.loadHTMLString(html, baseURL: cnoOrigin)
  }

  func setFullscreen(landscape: Bool) throws {
    let mask: UIInterfaceOrientationMask = landscape ? .landscapeRight : .portrait
    if #available(iOS 16.0, *) {
      let scene = view.window?.windowScene ?? UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
      scene?.requestGeometryUpdate(.iOS(interfaceOrientations: mask))
    } else {
      let orientation: UIInterfaceOrientation = landscape ? .landscapeRight : .portrait
      UIDevice.current.setValue(orientation.rawValue, forKey: "orientation")
    }
  }

  func releasePlayback() {
    view.configuration.userContentController.removeScriptMessageHandler(forName: "fluxPlayback")
    view.navigationDelegate = nil
    view.uiDelegate = nil
    bridge = nil
    view.stopLoading()
    view.loadHTMLString("", baseURL: nil)
  }
}

private final class FluxPlaybackBridge: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
  let url: String
  let onEvent: any Callback<(String), Void>

  init(url: String, onEvent: any Callback<(String), Void>) {
    self.url = url
    self.onEvent = onEvent
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame, let payload = message.body as? String else { return }
    try? onEvent.callSync(payload)
  }

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let frame = action.targetFrame else { decisionHandler(.cancel); return }
    let target = action.request.url
    let allowed = frame.isMainFrame
      ? target?.absoluteString == "about:blank" || target == cnoOrigin || target?.absoluteString == "https://beta.cno.to/"
      : target?.scheme == "https" || target?.scheme == "about"
    decisionHandler(allowed ? .allow : .cancel)
  }

  func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
    if let status = (response.response as? HTTPURLResponse)?.statusCode, status >= 400,
       response.isForMainFrame || response.response.url?.absoluteString == url {
      try? onEvent.callSync("load-error")
    }
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) {
    guard (error as NSError).code != NSURLErrorCancelled else { return }
    try? onEvent.callSync("load-error")
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    try? onEvent.callSync("load-error")
  }
}
