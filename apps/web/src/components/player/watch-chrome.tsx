/// Player chrome for the browser player: the top bar (back, title, stats, next
/// episode), a bridge that mirrors the skin's controls visibility, the
/// "stopped by the server owner" notice, and the right-click menu.
import { useEffect } from "react";
import { Activity, ArrowLeft } from "@keyline-icons/react";
import type { NextEpisode } from "@flux/api-client";
import { usePlayer } from "@videojs/react/video";
import { selectControls } from "@videojs/core/dom";
import { NextEpisodeButton } from "@/components/player/next-episode-button";

/** Mirrors the skin's own controls visibility so the custom chrome fades in sync. */
export function ControlsVisibility({ onChange }: { onChange: (visible: boolean) => void }) {
  const controls = usePlayer(selectControls);
  const visible = controls?.controlsVisible ?? true;
  useEffect(() => {
    onChange(visible);
  }, [visible, onChange]);
  return null;
}

/**
 * Top bar overlay. It lives inside the skin because the skin element is what
 * goes fullscreen; overlays outside it would disappear in fullscreen.
 */
export function WatchTopBar({
  controlsVisible,
  title,
  subtitle,
  nextEpisode,
  nextDismissed,
  leavePlayer,
  onShowStats,
  playNextEpisode,
}: {
  controlsVisible: boolean;
  title: string | undefined;
  subtitle: string | null | undefined;
  nextEpisode: NextEpisode | null;
  nextDismissed: boolean;
  leavePlayer: () => void;
  onShowStats: () => void;
  playNextEpisode: () => void;
}) {
  return (
    <div
      className={`pointer-events-none absolute inset-x-0 top-0 z-40 flex items-center gap-3 bg-gradient-to-b from-black/55 to-transparent px-4 pb-10 pt-3 transition-opacity duration-300 sm:px-5 ${
        controlsVisible ? "opacity-100" : "opacity-0"
      }`}
    >
      <button
        onClick={leavePlayer}
        aria-label="Back"
        className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-white shadow-lg backdrop-blur-sm transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
          controlsVisible ? "pointer-events-auto" : "pointer-events-none"
        }`}
      >
        <ArrowLeft size={20} />
      </button>

      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold text-white">{title}</p>
        {subtitle && <p className="truncate text-[11px] text-white/75">{subtitle}</p>}
      </div>

      <button
        type="button"
        onClick={onShowStats}
        aria-label="Show playback stats"
        title="Playback stats"
        className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-full bg-white/10 px-3 text-xs font-semibold text-white shadow-lg backdrop-blur-sm transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${controlsVisible ? "pointer-events-auto" : "pointer-events-none"}`}
      >
        <Activity size={16} />
        <span className="hidden sm:inline">Stats</span>
      </button>
      {controlsVisible && nextEpisode && !nextDismissed && (
        <NextEpisodeButton next={nextEpisode} onPlay={playNextEpisode} />
      )}
    </div>
  );
}

/** Shown after the server owner stops this session from the dashboard. */
export function PlaybackStoppedNotice({ leavePlayer }: { leavePlayer: () => void }) {
  return (
    <div className="absolute inset-x-0 top-16 z-[75] mx-auto w-[min(92vw,460px)] rounded-xl border border-white/15 bg-[#181818]/95 p-4 text-center text-white shadow-2xl">
      <p className="text-sm font-semibold">Playback stopped by the server administrator.</p>
      <button
        type="button"
        onClick={leavePlayer}
        className="mt-3 rounded-lg border border-white/20 px-3 py-1.5 text-xs font-semibold text-white/85 transition hover:bg-white/10"
      >
        Leave player
      </button>
    </div>
  );
}

/** Right-click menu at the pointer, clamped to stay inside the window. */
export function PlayerContextMenu({
  position,
  onShowStats,
}: {
  position: { x: number; y: number };
  onShowStats: () => void;
}) {
  return (
    <div
      className="fixed z-[80] min-w-44 rounded-lg border border-white/15 bg-[#171719] p-1 text-sm text-white shadow-2xl"
      style={{
        left: Math.min(position.x, window.innerWidth - 190),
        top: Math.min(position.y, window.innerHeight - 54),
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <button
        type="button"
        className="w-full rounded-md px-3 py-2 text-left hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white"
        autoFocus
        onClick={onShowStats}
      >
        Playback stats
      </button>
    </div>
  );
}
