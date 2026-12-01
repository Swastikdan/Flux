/**
 * Pill buttons in the player's lower-right corner: the end-of-video / credits
 * actions (replay, watch credits, next episode with countdown fill, cancel)
 * and the "Skip intro / recap / credits" button.
 */
import { Pressable, Text, View } from "react-native";
import type { EdgeInsets } from "react-native-safe-area-context";
import { cn } from "@/shared/lib/cn";

function EndPill({
  label,
  onPress,
  variant,
  fill,
}: {
  label: string;
  onPress: () => void;
  variant: "dark" | "light" | "ghost";
  fill?: number;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className={cn(
        "min-w-[150px] items-center justify-center overflow-hidden rounded-full px-6 py-3",
        variant === "light"
          ? "bg-white"
          : variant === "dark"
            ? "bg-white/20"
            : "border border-white/30 bg-transparent",
      )}
      style={({ pressed }) => ({
        opacity: pressed ? 0.85 : 1,
        transform: [{ scale: pressed ? 0.96 : 1 }],
      })}
    >
      {fill != null && (
        <View
          pointerEvents="none"
          className="absolute left-0 top-0 bottom-0 bg-black/[0.12]"
          style={{ width: `${Math.round(fill * 100)}%` }}
        />
      )}
      <Text
        pointerEvents="none"
        className={cn(
          "text-[14px] font-archivo-bold",
          variant === "light" ? "text-black" : "text-white/95",
        )}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * Shown when the video ended or while the credits roll with auto-next armed.
 * `countdown` (10 → 0 seconds) fills the Next Episode pill.
 */
export function PlaybackEndActions({
  insets,
  ended,
  hasNextEpisode,
  autoNextArmed,
  countdown,
  onReplay,
  onCancelAutoNext,
  onNext,
}: {
  insets: EdgeInsets;
  ended: boolean;
  hasNextEpisode: boolean;
  /** Auto-next is on and the viewer has not cancelled it. */
  autoNextArmed: boolean;
  countdown: number;
  onReplay: () => void;
  onCancelAutoNext: () => void;
  onNext: () => void;
}) {
  return (
    <View
      className="absolute flex-row items-end gap-3"
      style={{
        right: Math.max(insets.right, 10) + 24,
        bottom: Math.max(insets.bottom, 8) + 16,
      }}
      pointerEvents="box-none"
    >
      {ended ? (
        <EndPill label="Play again" variant="dark" onPress={onReplay} />
      ) : (
        <EndPill label="Watch credits" variant="dark" onPress={onCancelAutoNext} />
      )}
      {hasNextEpisode && (
        <EndPill
          label="Next Episode"
          variant="light"
          fill={autoNextArmed ? 1 - countdown / 10 : undefined}
          onPress={onNext}
        />
      )}
      {ended && autoNextArmed && hasNextEpisode && (
        <EndPill label="Cancel" variant="ghost" onPress={onCancelAutoNext} />
      )}
    </View>
  );
}

export function SkipSegmentButton({
  insets,
  label,
  onPress,
}: {
  insets: EdgeInsets;
  /** "intro", "recap" or "credits". */
  label: string | undefined;
  onPress: () => void;
}) {
  return (
    <View
      className="absolute"
      style={{
        right: Math.max(insets.right, 10) + 40,
        bottom: Math.max(insets.bottom, 8) + 116,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Skip ${label}`}
        onPress={onPress}
        className="rounded-full bg-white/[0.92] px-[18px] py-[10px] active:opacity-85"
        style={({ pressed }) => ({
          transform: [{ scale: pressed ? 0.96 : 1 }],
        })}
      >
        <Text className="text-black font-bold text-[14px]">
          Skip {label}
        </Text>
      </Pressable>
    </View>
  );
}
