#if os(macOS)
internal import CoreServices
internal import Foundation

/// The shared library refresh loop asks for fingerprints. Invalidate on recursive
/// changes so unchanged local volumes don't have to be walked on every check.
final class FluxFolderWatch {
  private static let watches: NSCache<NSURL, FluxFolderWatch> = {
    let cache = NSCache<NSURL, FluxFolderWatch>()
    cache.countLimit = 32
    return cache
  }()
  private static let events = DispatchQueue(label: "flux.folder.events", qos: .utility)

  // The callback can outlive eviction. Only the cached result is retained by
  // the stream, so the watch itself can deinitialize and stop the stream.
  private final class Snapshot {
    var generation = 0
    var value: String?
    var timestamp: TimeInterval = 0
  }

  private let snapshot: Snapshot
  private let stream: FSEventStreamRef

  private init?(root: URL) {
    let snapshot = Snapshot()
    var context = FSEventStreamContext(
      version: 0, info: Unmanaged.passUnretained(snapshot).toOpaque(),
      retain: { UnsafeRawPointer(Unmanaged<Snapshot>.fromOpaque($0!).retain().toOpaque()) },
      release: { Unmanaged<Snapshot>.fromOpaque($0!).release() },
      copyDescription: nil
    )
    guard let created = FSEventStreamCreate(
      nil, { _, info, _, _, _, _ in
        guard let info else { return }
        let snapshot = Unmanaged<Snapshot>.fromOpaque(info).takeUnretainedValue()
        snapshot.generation &+= 1
        snapshot.value = nil
      }, &context, [root.path] as CFArray,
      FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 2,
      FSEventStreamCreateFlags(kFSEventStreamCreateFlagWatchRoot)
    ) else { return nil }
    FSEventStreamSetDispatchQueue(created, Self.events)
    guard FSEventStreamStart(created) else {
      FSEventStreamInvalidate(created)
      FSEventStreamRelease(created)
      return nil
    }
    self.snapshot = snapshot
    stream = created
  }

  deinit {
    FSEventStreamStop(stream)
    FSEventStreamInvalidate(stream)
    FSEventStreamRelease(stream)
  }

  static func fingerprint(root: URL, compute: () -> String) -> String {
    guard (try? root.resourceValues(forKeys: [.volumeIsLocalKey]))?.volumeIsLocal == true,
          let watch = watches.object(forKey: root as NSURL) ?? FluxFolderWatch(root: root)
    else { return compute() }
    watches.setObject(watch, forKey: root as NSURL)
    let state = watch.snapshot
    let (generation, cached) = events.sync {
      let fresh = ProcessInfo.processInfo.systemUptime - state.timestamp < 60
      return (state.generation, fresh ? state.value : nil)
    }
    if let cached { return cached }
    let value = compute()
    events.sync {
      guard generation == state.generation, !value.isEmpty else { return }
      state.value = value
      state.timestamp = ProcessInfo.processInfo.systemUptime
    }
    return value
  }
}
#endif
