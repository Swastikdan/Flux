/// "Stats for nerds" overlay: playback path, resolution, buffer, and frames.

/** Re-reads the media element each time `tick` changes (once per second). */
export function PlaybackStatsOverlay({
  video,
  path,
  tick,
  onClose,
}: {
  video: HTMLVideoElement | null;
  path?: string;
  tick: number;
  onClose: () => void;
}) {
  const quality =
    video && "getVideoPlaybackQuality" in video ? video.getVideoPlaybackQuality() : null;
  const buffered = video?.buffered;
  const ahead =
    video && buffered
      ? Array.from({ length: buffered.length }, (_, index) => ({
          start: buffered.start(index),
          end: buffered.end(index),
        })).find((range) => video.currentTime >= range.start && video.currentTime <= range.end)?.end
      : undefined;
  const bufferSeconds =
    ahead != null && video ? Math.max(0, ahead - video.currentTime).toFixed(1) : "—";
  const resolution =
    video?.videoWidth && video.videoHeight
      ? `${video.videoWidth} × ${video.videoHeight}`
      : "Waiting for video";
function formatPlaybackPath(path: string | null | undefined): string {
  if (!path) return "—";
  if (path === "direct") return "Direct play";
  if (path === "remux") return "Remux";
  if (path === "transcode") return "Transcode";
  if (path === "hls") return "HLS";
  return path;
}

  return (
    <section
      key={tick}
      aria-label="Playback stats"
      className="absolute right-5 top-5 z-[80] w-72 rounded-xl border border-white/15 bg-black/85 p-4 font-mono text-xs text-white shadow-2xl backdrop-blur-md"
      onContextMenu={(event) => event.stopPropagation()}
    >
      <div className="mb-3 flex items-center justify-between font-sans text-sm font-semibold">
        <span>Playback stats</span>
        <button
          type="button"
          onClick={onClose}
          className="rounded px-2 py-1 text-white/65 hover:bg-white/10 hover:text-white"
          aria-label="Close stats"
        >
          ×
        </button>
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-white/70">
        <dt>Playback</dt>
        <dd className="text-right text-white">{formatPlaybackPath(path)}</dd>
        <dt>Video resolution</dt>
        <dd className="text-right text-white">{resolution}</dd>
        <dt>Current position</dt>
        <dd className="text-right text-white">
          {video ? `${Math.floor(video.currentTime)}s` : "—"}
        </dd>
        <dt>Buffer ahead</dt>
        <dd className="text-right text-white">{bufferSeconds}s</dd>
        <dt>Decoded frames</dt>
        <dd className="text-right text-white">{quality?.totalVideoFrames ?? "—"}</dd>
        <dt>Dropped frames</dt>
        <dd className="text-right text-white">{quality?.droppedVideoFrames ?? "—"}</dd>
      </dl>
      <p className="mt-3 border-t border-white/10 pt-2 font-sans text-[10px] text-white/45">
        Session stats update once per second while open.
      </p>
    </section>
  );
}
