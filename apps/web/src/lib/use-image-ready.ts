/// Tracks whether an `<img>` has fully downloaded *and* decoded, so callers can
/// keep a shimmer up and reveal the picture in one go instead of letting it
/// paint progressively.
import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from "react";

export function useImageReady(key: string | null | undefined) {
  const ref = useRef<HTMLImageElement>(null);
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const current = key ?? null;

  const markReady = useCallback(
    (image: HTMLImageElement | null) => {
      if (!image || current === null) return;
      const done = () => setReadyKey(current);
      // `decode()` resolves once the bitmap is ready to paint, so the reveal
      // never shows a half-decoded frame. Fall back to `load` when absent.
      if (typeof image.decode === "function") image.decode().then(done, done);
      else done();
    },
    [current],
  );

  // A cached image can already be complete before React attaches `onLoad`.
  useEffect(() => {
    const image = ref.current;
    if (image?.complete && image.naturalWidth > 0) markReady(image);
  }, [markReady]);

  return {
    ref,
    ready: current !== null && readyKey === current,
    failed: current !== null && failedKey === current,
    onLoad: (event: SyntheticEvent<HTMLImageElement>) => markReady(event.currentTarget),
    onError: () => setFailedKey(current),
  };
}
