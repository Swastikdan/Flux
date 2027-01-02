/// Card shown instead of the player while the manifest loads, while the server
/// prepares a copy the browser can play, or when playback cannot start.
import type { UseQueryResult } from "@tanstack/react-query";
import type { Playability } from "@/client";

/** "about 2 min left" for the preparation card; null when unknown. */
function preparationEta(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null;
  const rounded = Math.round(seconds);
  if (rounded < 5) return "finishing up";
  if (rounded < 60) return `about ${rounded} sec left`;
  const minutes = Math.round(rounded / 60);
  if (minutes < 60) return `about ${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder > 0 ? `about ${hours} hr ${remainder} min left` : `about ${hours} hr left`;
}

/** What the server is actually doing, in the owner's words rather than codecs. */
function preparationHeadline(mode: string | null | undefined, status: string): string {
  if (status === "failed") return "Playback preparation failed";
  if (status !== "running" && status !== "queued") return "Playback unavailable";
  if (mode === "remux") return "Preparing video for your browser";
  if (mode === "transcode") return "Optimizing for your browser";
  return "Preparing for playback";
}

/** Loading, preparation-progress, and error states for `/watch/$fileId`. */
export function PlaybackStatusCard({
  play,
  leavePlayer,
}: {
  play: UseQueryResult<Playability>;
  leavePlayer: () => void;
}) {
  const preparation = play.data?.optimization ?? null;
  const preparationActive = preparation?.status === "running" || preparation?.status === "queued";
  const preparationPercent = Math.round(Math.min(1, Math.max(0, preparation?.progress ?? 0)) * 100);
  const preparationRemaining = preparationEta(preparation?.etaSeconds);
  const preparationSpeed = preparation?.speed && preparation.speed > 0 ? preparation.speed : null;

  return (
    <div className="w-full max-w-md p-6 text-center rounded-2xl bg-[#181818] border border-white/10 text-white z-20">
      {play.isError ? (
        <>
          <p className="font-display text-lg font-bold">Could not start playback</p>
          <p className="mt-2 text-sm text-ink-muted">
            {play.error instanceof Error
              ? play.error.message
              : "The server did not return a playable stream."}
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <button
              onClick={() => void play.refetch()}
              className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-white/85"
            >
              Retry playback
            </button>
            <button
              onClick={leavePlayer}
              className="rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition hover:bg-white/10"
            >
              Leave player
            </button>
          </div>
        </>
      ) : !play.data ? (
        <div className="flex flex-col items-center gap-3 py-4">
          <div className="h-9 w-9 animate-spin rounded-full border-[3px] border-white/25 border-t-white" />
          <p className="text-sm text-white/70">Opening…</p>
          <button
            onClick={leavePlayer}
            className="mt-2 rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition hover:bg-white/10"
          >
            Leave player
          </button>
        </div>
      ) : preparationActive || play.isFetching ? (
        <>
          <p className="font-display text-lg font-bold">Preparing for playback</p>
          {preparation?.status === "running" ? (
            <div className="mt-5 text-left">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="text-ink-muted">
                  {preparation.mode === "remux"
                    ? "Changing video format to MP4 without re-encoding"
                    : "Converting the tracks this browser cannot play"}
                </span>
                <span className="font-mono tabular-nums text-white">{preparationPercent}%</span>
              </div>
              <div
                className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10"
                role="progressbar"
                aria-label="Playback preparation progress"
                aria-valuenow={preparationPercent}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="h-full origin-left rounded-full bg-accent transition-transform duration-500 ease-out"
                  style={{ transform: `scaleX(${Math.max(2, preparationPercent) / 100})` }}
                />
              </div>
              <p className="mt-2 text-xs text-ink-muted">
                {preparationRemaining ?? "Estimating time left…"}
                {preparationSpeed ? ` · ${preparationSpeed.toFixed(1)}× realtime` : ""}
              </p>
            </div>
          ) : (
            <div className="mt-5 flex flex-col items-center gap-2">
              <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-white/25 border-t-white" />
              <p className="text-sm text-ink-muted">
                {preparation?.queuePosition && preparation.queuePosition > 0
                  ? `Position ${preparation.queuePosition} in the queue.`
                  : "Prepared once, then saved for future playback."}
              </p>
            </div>
          )}
          <button
            onClick={leavePlayer}
            className="mt-6 rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition hover:bg-white/10"
          >
            Leave player
          </button>
        </>
      ) : (
        <>
          <p className="font-display text-lg font-bold">
            {preparationHeadline(preparation?.mode, preparation?.status ?? "none")}
          </p>
          <p className="mt-2 text-sm text-ink-muted">{play.data?.reason}</p>
          <p className="mt-4 text-sm text-ink-muted">
            {preparation?.error ??
              "Could not prepare this file. The cause is unknown; try again or check the server log."}
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <button
              onClick={() => void play.refetch()}
              className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-white/85"
            >
              Retry playback
            </button>
            <button
              onClick={leavePlayer}
              className="rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition hover:bg-white/10"
            >
              Leave player
            </button>
          </div>
        </>
      )}
    </div>
  );
}
