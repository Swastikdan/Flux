#if os(macOS)
internal import AppKit
internal import CoreGraphics
internal import CoreFoundation
internal import Foundation
internal import Dispatch
internal import FluxMpv

/// The card above the timeline: one frame with its time on top of it. It follows the pointer at once,
/// shows the closest frame already decoded, and swaps in the exact one when it arrives.
final class ScrubPreview {
  private static let size = NSSize(width: 224, height: 126)
  /// Seconds covered by one cached frame. Previews land on keyframes, which are rarely closer.
  private static let step = 2.0
  private static let capacity = 160
  private static let neighbours = [1, -1, 2, -2, 3, -3]

  private let worker = DispatchQueue(label: "Flux.scrub", qos: .userInitiated)
  private let card = NSView(frame: NSRect(origin: .zero, size: ScrubPreview.size))
  private let image = CALayer()
  private let pill = CALayer()
  private let time = CATextLayer()
  private weak var host: NSView?
  private var frames: [Int: CGImage] = [:]
  private var order: [Int] = []
  private var failed: Set<Int> = []
  private var wanted = 0
  private var last = 0
  private var busy = false
  private var visible = false
  private let core: PreviewCore

  init(library: String, path: String, host: NSView) {
    self.host = host
    core = PreviewCore(library: library, path: path)
    card.wantsLayer = true
    guard let layer = card.layer else { return }
    layer.backgroundColor = NSColor(white: 0.09, alpha: 1).cgColor
    layer.cornerRadius = 10
    layer.cornerCurve = .continuous
    layer.borderWidth = 1
    layer.borderColor = NSColor(white: 1, alpha: 0.16).cgColor
    layer.masksToBounds = true
    image.frame = card.bounds
    image.contentsGravity = .resizeAspect
    layer.addSublayer(image)
    pill.backgroundColor = NSColor(white: 0, alpha: 0.68).cgColor
    pill.cornerRadius = 10
    layer.addSublayer(pill)
    time.font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .semibold)
    time.fontSize = 12
    time.alignmentMode = .center
    time.foregroundColor = NSColor.white.cgColor
    pill.addSublayer(time)
  }

  func hide() {
    visible = false
    card.removeFromSuperview()
  }

  func show(_ seconds: Double, duration: Double) {
    guard let host, duration > 0 else { return }
    let fraction = min(1, max(0, seconds / duration))
    // The timeline track starts and ends 90 points from the window edges.
    let center = 90 + fraction * max(0, host.bounds.width - 180)
    let size = Self.size
    let x = min(host.bounds.width - size.width - 24, max(24, center - size.width / 2))
    let bottom: CGFloat = 130
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    card.setFrameOrigin(NSPoint(x: x.rounded(), y: host.isFlipped ? host.bounds.height - bottom - size.height : bottom))
    label(seconds, long: duration >= 3600)
    wanted = Int(seconds / Self.step)
    last = Int(duration / Self.step)
    if let frame = nearest(wanted) { image.contents = frame }
    CATransaction.commit()
    if !visible {
      visible = true
      host.addSubview(card)
      let fade = CABasicAnimation(keyPath: "opacity")
      fade.fromValue = 0
      fade.duration = 0.12
      fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
      card.layer?.add(fade, forKey: "show")
    }
    decode()
  }

  private func label(_ seconds: Double, long: Bool) {
    let total = Int(max(0, seconds))
    let width: CGFloat = long ? 66 : 50
    time.contentsScale = host?.window?.backingScaleFactor ?? 2
    time.string = total >= 3600
      ? String(format: "%d:%02d:%02d", total / 3600, total / 60 % 60, total % 60)
      : String(format: "%d:%02d", total / 60, total % 60)
    pill.frame = NSRect(x: (Self.size.width - width) / 2, y: 8, width: width, height: 20)
    time.frame = NSRect(x: 0, y: 2, width: width, height: 16)
  }

  private func nearest(_ bucket: Int) -> CGImage? {
    frames.min { abs($0.key - bucket) < abs($1.key - bucket) }?.value
  }

  /// The frame under the pointer first, then its neighbours, so a slow move finds them ready.
  private func next() -> Int? {
    ([0] + Self.neighbours).map { wanted + $0 }
      .first { $0 >= 0 && $0 <= last && frames[$0] == nil && !failed.contains($0) }
  }

  private func decode() {
    guard visible, !busy, let bucket = next() else { return }
    busy = true
    worker.async { [weak self, core] in
      let frame = core.frame(Double(bucket) * Self.step)
      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        self.busy = false
        if let frame { self.store(frame, bucket) } else { self.failed.insert(bucket) }
        self.decode()
      }
    }
  }

  private func store(_ frame: CGImage, _ bucket: Int) {
    frames[bucket] = frame
    order.append(bucket)
    if order.count > Self.capacity { frames[order.removeFirst()] = nil }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    image.contents = nearest(wanted)
    CATransaction.commit()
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
    let width = 384, height = 216, stride = width * 4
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
