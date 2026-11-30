// WebKit's native media loader expects byte ranges. Feed the same fragmented
// MP4 through Media Source Extensions so WebKit can play it as it arrives.
export function webKitMediaSource(): typeof MediaSource | undefined {
  if (!/AppleWebKit/.test(navigator.userAgent) || /Chrome|Chromium|Edg|OPR/.test(navigator.userAgent)) {
    return undefined;
  }
  return window.MediaSource ?? (window as Window & { ManagedMediaSource?: typeof MediaSource }).ManagedMediaSource;
}

function updateBuffer(buffer: SourceBuffer, signal: AbortSignal, update: () => void) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const events = new AbortController();
    const options = { signal: events.signal };
    buffer.addEventListener("updateend", () => {
      events.abort();
      resolve();
    }, options);
    buffer.addEventListener("error", () => {
      events.abort();
      reject(new Error("Could not decode the live stream"));
    }, options);
    signal.addEventListener("abort", () => {
      events.abort();
      reject(signal.reason);
    }, options);
    try {
      update();
    } catch (error) {
      events.abort();
      reject(error);
    }
  });
}

export function attachLiveMediaSource(
  video: HTMLVideoElement,
  url: string,
  MediaSourceClass: typeof MediaSource,
  onError: () => void,
) {
  const media = new MediaSourceClass();
  const objectUrl = URL.createObjectURL(media);
  const controller = new AbortController();
  const { signal } = controller;
  const nativeTime = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "currentTime")?.get;

  async function pump() {
    const buffer = media.addSourceBuffer("video/mp4");
    const response = await fetch(url, { signal });
    if (!response.ok || !response.body) throw new Error("Could not load the live stream");
    const reader = response.body.getReader();
    try {
      for (;;) {
        signal.throwIfAborted();
        const time = nativeTime?.call(video) ?? 0;
        const ranges = buffer.buffered;
        if (ranges.length > 0 && ranges.start(0) < time - 15) {
          await updateBuffer(buffer, signal, () => buffer.remove(0, time - 8));
        }
        if (ranges.length > 0 && ranges.end(ranges.length - 1) > time + 12) {
          await new Promise((resolve) => setTimeout(resolve, 200));
          continue;
        }
        const { value, done } = await reader.read();
        if (done) break;
        await updateBuffer(buffer, signal, () => buffer.appendBuffer(value.slice()));
      }
      media.endOfStream();
    } finally {
      void reader.cancel().catch(() => {});
    }
  }

  media.addEventListener("sourceopen", () => {
    void pump().catch(() => {
      if (!signal.aborted) onError();
    });
  }, { once: true, signal });
  video.src = objectUrl;
  return () => {
    controller.abort();
    if (video.getAttribute("src") === objectUrl) {
      video.removeAttribute("src");
      video.load();
    }
    URL.revokeObjectURL(objectUrl);
  };
}
