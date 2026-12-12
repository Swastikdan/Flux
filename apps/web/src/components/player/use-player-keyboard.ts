/// Keyboard behaviour for the browser player: focus the skin on open so
/// Space/K/M/F work at once, and accelerating Arrow/J/L seeking.
import { useEffect, type RefObject } from "react";
import type { PlayPath } from "@flux/api-client";

export function usePlayerKeyboard({
  containerRef,
  videoRef,
  fileId,
  streamUrl,
  knownDuration,
  effectivePath,
}: {
  containerRef: RefObject<HTMLDivElement | null>;
  videoRef: RefObject<HTMLVideoElement | null>;
  fileId: string;
  streamUrl: string | null;
  knownDuration: number | null;
  effectivePath: PlayPath | null;
}) {
  // Focusing the player on open makes Space/K/M/F work immediately. The skin
  // only exists once the manifest resolves, so retry briefly and never steal
  // focus away from something already inside the player.
  useEffect(() => {
    const focusPlayer = () => {
      const skin = containerRef.current?.querySelector<HTMLElement>(".media-skin");
      if (!skin) return;
      const active = document.activeElement;
      if (active && active !== document.body && skin.contains(active)) return;
      skin.focus({ preventScroll: true });
    };
    focusPlayer();
    const first = setTimeout(focusPlayer, 120);
    const second = setTimeout(focusPlayer, 450);
    return () => {
      clearTimeout(first);
      clearTimeout(second);
    };
  }, [fileId, streamUrl]);

  // Arrow/J/L seek handling. The slider's own key handler is captured here so
  // a focused thumb behaves like the player, with holds accelerating the step.
  // Seeking itself goes straight to the media element (or the live-conversion
  // restart above), exactly like the slider's pointer seeks.
  useEffect(() => {
    let activeKey: string | null = null;
    let direction: 1 | -1 | null = null;
    let startedAt = 0;

    const seekBy = (delta: number) => {
      const video = videoRef.current;
      if (!video) return;
      const total =
        knownDuration ??
        (Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null);
      const target = video.currentTime + delta;
      video.currentTime =
        total == null ? Math.max(0, target) : Math.min(total, Math.max(0, target));
    };

    const applyStep = (initial: boolean) => {
      if (!direction) return;
      if (initial) {
        seekBy(direction * 10);
        return;
      }
      const heldFor = performance.now() - startedAt;
      const maxStep = effectivePath === "direct" || effectivePath === "hls" ? 30 : 10;
      const step =
        heldFor < 350 ? 1 : heldFor < 800 ? 2 : heldFor < 1_400 ? 4 : heldFor < 2_200 ? 8 : maxStep;
      seekBy(direction * step);
    };

    const stop = () => {
      activeKey = null;
      direction = null;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          "input, textarea, select, [contenteditable='true'], [role='menu'], [role='listbox']",
        )
      )
        return;
      const key = event.key.toLowerCase();
      const nextDirection: 1 | -1 | null =
        event.key === "ArrowRight" || key === "l"
          ? 1
          : event.key === "ArrowLeft" || key === "j"
            ? -1
            : null;
      if (!nextDirection) return;
      event.preventDefault();
      event.stopPropagation();
      if (activeKey === key) {
        applyStep(false);
        return;
      }
      activeKey = key;
      direction = nextDirection;
      startedAt = performance.now();
      applyStep(true);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== activeKey) return;
      stop();
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", stop);
    return () => {
      stop();
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", stop);
    };
  }, [knownDuration, effectivePath]);
}
