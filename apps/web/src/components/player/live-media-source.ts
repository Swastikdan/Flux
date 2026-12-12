// WebKit's native media loader expects byte ranges. Feed the same fragmented
// MP4 through Media Source Extensions so WebKit can play it as it arrives.
export function webKitMediaSource(): typeof MediaSource | undefined {
  if (
    !/AppleWebKit/.test(navigator.userAgent) ||
    /Chrome|Chromium|Edg|OPR/.test(navigator.userAgent)
  ) {
    return undefined;
  }
  return (
    window.MediaSource ??
    (window as Window & { ManagedMediaSource?: typeof MediaSource }).ManagedMediaSource
  );
}

// Read ahead of the playhead like streaming sites do, so a seek inside the
// window is instant and a network drop of a few minutes does not stall.
const FORWARD_BUFFER_SECONDS = 300;
// Kept behind the playhead for short rewinds without restarting the stream.
const BACK_BUFFER_SECONDS = 30;

function updateBuffer(buffer: SourceBuffer, signal: AbortSignal, update: () => void) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const events = new AbortController();
    const options = { signal: events.signal };
    buffer.addEventListener(
      "updateend",
      () => {
        events.abort();
        resolve();
      },
      options,
    );
    buffer.addEventListener(
      "error",
      () => {
        events.abort();
        reject(new Error("Could not decode the live stream"));
      },
      options,
    );
    signal.addEventListener(
      "abort",
      () => {
        events.abort();
        reject(signal.reason);
      },
      options,
    );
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
  const nativeTime = Object.getOwnPropertyDescriptor(
    HTMLMediaElement.prototype,
    "currentTime",
  )?.get;

  async function pump() {
    const buffer = media.addSourceBuffer("video/mp4");
    const response = await fetch(url, { signal });
    if (!response.ok || !response.body) throw new Error("Could not load the live stream");
    const reader = response.body.getReader();
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    try {
      for (;;) {
        signal.throwIfAborted();
        const time = nativeTime?.call(video) ?? 0;
        const ranges = buffer.buffered;
        if (ranges.length > 0 && ranges.start(0) < time - BACK_BUFFER_SECONDS - 10) {
          await updateBuffer(buffer, signal, () => buffer.remove(0, time - BACK_BUFFER_SECONDS));
        }
        if (ranges.length > 0 && ranges.end(ranges.length - 1) > time + FORWARD_BUFFER_SECONDS) {
          await wait(500);
          continue;
        }
        const { value, done } = await reader.read();
        if (done) break;
        // The browser caps SourceBuffer memory well below a long forward
        // buffer at high bitrates. When full, drop what was already watched
        // and wait for playback to make room instead of failing the stream.
        for (;;) {
          try {
            await updateBuffer(buffer, signal, () => buffer.appendBuffer(value.slice()));
            break;
          } catch (error) {
            if (!(error instanceof DOMException) || error.name !== "QuotaExceededError")
              throw error;
            const now = nativeTime?.call(video) ?? 0;
            if (buffer.buffered.length > 0 && buffer.buffered.start(0) < now - 2) {
              await updateBuffer(buffer, signal, () => buffer.remove(0, now - 2));
            }
            await wait(1000);
          }
        }
      }
      media.endOfStream();
    } finally {
      void reader.cancel().catch(() => {});
    }
  }

  media.addEventListener(
    "sourceopen",
    () => {
      void pump().catch(() => {
        if (!signal.aborted) onError();
      });
    },
    { once: true, signal },
  );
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
