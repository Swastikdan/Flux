/**
 * Pieces of the local player's auto-hiding chrome: the scrub preview above
 * the timeline, the title and corner controls, and the center transport.
 */
import type { VideoPlayer } from "expo-video";
import { Animated, Pressable, Text, View } from "react-native";
import type { EdgeInsets } from "react-native-safe-area-context";
import type { Playability } from "@/core/library/catalog-api";
import type { PlayerMenu } from "@/features/player/hooks/use-player-controls";
import type { FitMode } from "@/features/player/hooks/use-player-gestures";
import { triggerHaptic } from "@/shared/lib/haptics";
import { timeLabel } from "@/shared/theme";
import {
  ArrowLeft,
  Crop,
  Maximize,
  MoveHorizontal,
  Pause,
  PictureInPicture,
  Play,
  SlidersHorizontal,
} from "@/shared/ui/icons";
import { LocalThumbnail } from "@/features/player/components/local-thumbnail";
import { PlayerControl } from "@/features/player/components/player-control";
import { IconSeekBack, IconSeekForward } from "@/features/player/components/player-icons";

/** Frame thumbnail and time/chapter label that follow the scrub thumb. */
export function ScrubPreview({
  left,
  bottom,
  showThumbnail,
  player,
  time,
  manifest,
  cancelling,
  chapterLabel,
}: {
  left: number;
  bottom: number;
  /** Off for external sources and while casting. */
  showThumbnail: boolean;
  player: VideoPlayer;
  time: number;
  manifest: Playability;
  cancelling: boolean;
  chapterLabel: string | undefined;
}) {
  return (
    <View
      pointerEvents="none"
      className="absolute items-center gap-1.5"
      style={{ left, bottom, transform: [{ translateX: -100 }] }}
    >
      {showThumbnail ? <LocalThumbnail
        key={manifest.fileId}
        player={player}
        time={time}
        fileId={manifest.fileId}
        trickplay={manifest.trickplay}
        width={200}
        height={113}
      /> : null}
      <View className="max-w-[260px] rounded-[6px] border border-white/20 bg-black/85 px-2 py-[3px]">
        <Text
          numberOfLines={1}
          className="text-[11px] font-archivo-bold text-white"
        >
          {cancelling
            ? "Release to cancel"
            : `${timeLabel(time)}${chapterLabel ? ` · ${chapterLabel}` : ""}`}
        </Text>
      </View>
    </View>
  );
}

/** Centered episode/title line at the top of the chrome. */
export function PlaybackTitle({ top, title }: { top: number; title: string }) {
  return (
    <View
      pointerEvents="none"
      className="absolute left-0 right-0 items-center"
      style={{ top }}
    >
      <Text
        numberOfLines={1}
        className="max-w-[55%] text-center text-[15px] font-archivo-bold text-white/95"
      >
        {title}
      </Text>
    </View>
  );
}

/** Close on the left; fit mode, picture in picture and settings on the right. */
export function PlaybackCornerControls({
  insets,
  onClose,
  fitMode,
  onCycleFit,
  onPictureInPicture,
  menu,
  onSettings,
}: {
  insets: EdgeInsets;
  onClose: () => void;
  fitMode: FitMode;
  onCycleFit: () => void;
  /** Omitted when the device has no picture in picture. */
  onPictureInPicture: (() => void) | null;
  menu: PlayerMenu;
  onSettings: () => void;
}) {
  return (
    <>
      <View
        className="absolute"
        style={{
          left: Math.max(insets.left, 10) + 12,
          top: Math.max(insets.top, 10) + 8,
        }}
      >
        <PlayerControl accessibilityLabel="Close player" onPress={onClose} size={48} bg="rgba(0,0,0,0.4)">
          <ArrowLeft strokeWidth={2.2} color="#ffffff" size={20} />
        </PlayerControl>
      </View>
      <View
        className="absolute flex-row items-center gap-2"
        style={{
          right: Math.max(insets.right, 10) + 12,
          top: Math.max(insets.top, 10) + 8,
        }}
      >
        <PlayerControl accessibilityLabel={`Video fit: ${fitMode}. Change fit`} size={48} bg="rgba(0,0,0,0.4)" onPress={onCycleFit}>
          {fitMode === "cover" ? <Crop size={22} color="#fff" /> : fitMode === "fill" ? <MoveHorizontal size={22} color="#fff" /> : <Maximize size={22} color="#fff" />}
        </PlayerControl>
        {onPictureInPicture && <PlayerControl accessibilityLabel="Picture in picture" size={48} bg="rgba(0,0,0,0.4)" onPress={onPictureInPicture}><PictureInPicture size={22} color="#fff" /></PlayerControl>}
        <PlayerControl
          accessibilityLabel="Player settings"
          onPress={onSettings}
          size={48}
          bg="rgba(0,0,0,0.4)"
          active={menu === "settings"}
        >
          {({ focused }) => (
            <SlidersHorizontal
              strokeWidth={2}
              size={20}
              color={
                menu === "settings"
                  ? "#000000"
                  : focused
                    ? "#ffffff"
                    : "rgba(255,255,255,0.9)"
              }
            />
          )}
        </PlayerControl>
      </View>
    </>
  );
}

/** Seek back, play/pause and seek forward in the middle of the video. */
export function PlaybackTransport({
  inactive,
  playing,
  seekSeconds,
  onSeek,
  onTogglePlay,
}: {
  /** Hidden from touch and accessibility while opening or after the end. */
  inactive: boolean;
  playing: boolean;
  seekSeconds: number;
  onSeek: (seconds: number) => void;
  onTogglePlay: () => void;
}) {
  return (
    <Animated.View
      className="absolute left-0 right-0 flex-row items-center justify-center gap-10"
      style={{ top: 0, bottom: 0 }}
      pointerEvents={inactive ? "none" : "box-none"}
      accessibilityElementsHidden={inactive}
      importantForAccessibility={inactive ? "no-hide-descendants" : "auto"}
    >
      <PlayerControl
        onPress={() => onSeek(-seekSeconds)}
        size={56}
        bg="transparent"
        accessibilityLabel={`Back ${seekSeconds} seconds`}
      >
        <IconSeekBack size={28} seconds={seekSeconds} />
      </PlayerControl>

      <Pressable
        onPress={() => { triggerHaptic("light"); onTogglePlay(); }}
        accessibilityRole="button"
        accessibilityLabel={playing ? "Pause" : "Play"}
        hitSlop={14}
        className="p-3"
        style={({ pressed }) => ({
          opacity: pressed ? 0.8 : 1,
          transform: [{ scale: pressed ? 0.9 : 1 }],
        })}
      >
        {playing ? (
          <Pause fill="#ffffff" size={44} color="#ffffff" />
        ) : (
          <Play fill="#ffffff" size={46} color="#ffffff" />
        )}
      </Pressable>

      <PlayerControl
        onPress={() => onSeek(seekSeconds)}
        size={56}
        bg="transparent"
        accessibilityLabel={`Forward ${seekSeconds} seconds`}
      >
        <IconSeekForward size={28} seconds={seekSeconds} />
      </PlayerControl>
    </Animated.View>
  );
}
