#if os(macOS)
internal import AppKit
internal import CoreGraphics
internal import CoreFoundation
internal import Foundation
internal import Dispatch
internal import FluxMpv

// serialize access to the headless core. Keep only the most recent pending
// time while the worker waits for the previous frame.
final class ScrubPreview {
  private let worker = DispatchQueue(label: "Flux.scrub", qos: .userInitiated)
  private let image = NSImageView(frame: .zero)
  private weak var host: NSView?
  private var pending: Double?
  private var busy = false
  private var visible = false
  private let core: PreviewCore

  init(library: String, path: String, host: NSView) {
    self.host = host
    core = PreviewCore(library: library, path: path)
    image.imageScaling = .scaleProportionallyUpOrDown
    image.autoresizingMask = [.width, .height]
  }

  func hide() {
    visible = false
    pending = nil
    image.removeFromSuperview()
  }

  func show(_ seconds: Double) {
    visible = true
    if busy { pending = seconds; return }
    busy = true
    worker.async { [weak self, core] in
      let frame = core.frame(seconds)
      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        self.busy = false
        guard self.visible, let host = self.host else { return }
        if let next = self.pending {
          self.pending = nil
          self.show(next)
        } else if let frame {
          self.image.image = NSImage(cgImage: frame, size: .zero)
          self.image.frame = host.bounds
          if self.image.superview == nil { host.addSubview(self.image) }
        }
      }
    }
  }
}

private final class PreviewCore {
  private let library: String
  private let path: String
  private var pointer: OpaquePointer?

  init(library: String, path: String) {
    self.library = library
    self.path = path
  }

  func frame(_ seconds: Double) -> CGImage? {
    if pointer == nil { pointer = flux_preview_create(library, path, nil, 0) }
    guard let pointer else { return nil }
    let width = 640, height = 360, stride = width * 4
    var bytes = Data(count: stride * height)
    let result = bytes.withUnsafeMutableBytes { (buffer: UnsafeMutableRawBufferPointer) in
      flux_preview_frame(pointer, seconds, Int32(width), Int32(height), Int32(stride), buffer.baseAddress)
    }
    guard result == 0, let provider = CGDataProvider(data: bytes as CFData) else { return nil }
    let format = CGBitmapInfo.byteOrder32Little.union(CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue))
    return CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32,
                   bytesPerRow: stride, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: format,
                   provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
  }

  deinit {
    if let pointer { flux_preview_destroy(pointer) }
  }
}
#endif
