internal import NitroModules
internal import NitroUIRenderer
internal import UIKit
internal import WebKit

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

  func load(url: String) throws {
    guard let target = URL(string: url) else { return }
    view.load(URLRequest(url: target))
  }

  func setFullscreen(landscape: Bool) throws {
    let mask: UIInterfaceOrientationMask = landscape ? .landscapeRight : .portrait
    if #available(iOS 16.0, *) {
      view.window?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: mask))
    } else {
      let orientation: UIInterfaceOrientation = landscape ? .landscapeRight : .portrait
      UIDevice.current.setValue(orientation.rawValue, forKey: "orientation")
    }
  }

  func dispose() {
    view.stopLoading()
    view.loadHTMLString("", baseURL: nil)
  }
}
