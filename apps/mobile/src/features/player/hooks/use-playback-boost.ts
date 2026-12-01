/**
 * Hold-to-boost: plays at 2× while the viewer holds the video, then restores
 * the preferred rate. The gesture hook is created before the player, so it
 * calls through `holdRef`, which this hook fills once the player exists.
 */
import type { VideoPlayer } from "expo-video";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Preferences } from "@/core/client/preferences";
import { useEventCallback } from "@/shared/hooks/use-event-callback";
import { triggerHaptic } from "@/shared/lib/haptics";
import { updateNativePlayer } from "@/features/player/lib/native-player";

export function usePlaybackBoost({
  player,
  ended,
  preferencesRef,
  holdRef,
}: {
  player: VideoPlayer;
  ended: boolean;
  preferencesRef: RefObject<Preferences>;
  holdRef: RefObject<{ start: () => void; end: () => void }>;
}) {
  const [boosting, setBoosting] = useState(false);
  const boostRef = useRef(false);
  const startBoost = useEventCallback(() => {
    if (boostRef.current || !player.playing || ended) return;
    boostRef.current = true;
    try {
      updateNativePlayer(player, "playbackRate", 2);
    } catch {
      boostRef.current = false;
      return;
    }
    setBoosting(true);
    triggerHaptic("light");
  });
  const endBoost = useEventCallback(() => {
    if (!boostRef.current) return;
    boostRef.current = false;
    try {
      updateNativePlayer(
        player,
        "playbackRate",
        preferencesRef.current.playbackRate,
      );
    } catch {
      /* The player was released while the hold was active. */
    }
    setBoosting(false);
  });
  useLayoutEffect(() => {
    holdRef.current = { start: startBoost, end: endBoost };
  }, [holdRef, startBoost, endBoost]);
  useEffect(() => {
    if (ended) endBoost();
  }, [ended, endBoost]);
  useEffect(() => () => endBoost(), [endBoost]);
  return { boosting, endBoost };
}
