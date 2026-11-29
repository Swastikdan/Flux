import BadgeInfoIcon from "@hugeicons/core-free-icons/BadgeInfoIcon";
import { HugeiconsIcon } from "@hugeicons/react-native";
import { useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import type { ItemCard } from "@/core/library/catalog-api";
import { useClient } from "@/core/client/client-provider";
import { cn } from "@/shared/lib/cn";
import { triggerHaptic } from "@/shared/lib/haptics";
import { useColors } from "@/shared/theme";
import { Play } from "@/shared/ui/icons";
import { playbackAction } from "@/features/catalog/lib/playback-action";

/** Remaining time of a started title, or null when it hasn't been started. */
function resumeState(item: ItemCard) {
  const watch = item.playWatch ?? item.watch;
  if (!watch || watch.played || watch.position <= 0) return null;
  const duration = watch.duration || (item.runtime ? item.runtime * 60 : 0);
  if (duration <= 0) return null;
  return {
    ratio: Math.min(1, watch.position / duration),
    minutesLeft: Math.max(1, Math.ceil((duration - watch.position) / 60)),
  };
}

export function HeroActions({
  item,
  onOpen,
  actionLabel,
  busy = false,
  onDetails,
  onHeroFocus,
}: {
  item: ItemCard;
  onOpen: () => void;
  actionLabel?: string;
  busy?: boolean;
  onDetails?: () => void;
  onHeroFocus?: () => void;
}) {
  const colors = useColors();
  const { api } = useClient();
  // Scanning every record for a series is too expensive to repeat on each
  // slide; a caller that supplies a label already resolved the action.
  const action = useMemo(
    () =>
      actionLabel
        ? { label: actionLabel, accessibilityLabel: actionLabel }
        : playbackAction(
            item,
            item.kind === "series" ? api.episodes(item.id) : [],
          ),
    [actionLabel, api, item],
  );
  const resume = resumeState(item);
  return (
    <View className="flex-row items-center justify-center gap-3">
      <Pressable
        onPress={() => {
          triggerHaptic("medium");
          onOpen();
        }}
        disabled={busy}
        accessibilityState={{ disabled: busy, busy }}
        accessibilityRole="button"
        accessibilityLabel={
          resume
            ? `${action.accessibilityLabel}, ${resume.minutesLeft} minutes left`
            : action.accessibilityLabel
        }
        onFocus={onHeroFocus}
        className="min-h-[48px] flex-row items-center justify-center gap-2.5 rounded-full bg-accent px-6 active:opacity-80"
      >
        <Play size={20} color={colors.onBrand} fill={colors.onBrand} />
        {resume && (
          <View className="h-1.5 w-10 overflow-hidden rounded-full bg-accent-foreground/25">
            <View
              className="h-full rounded-full bg-accent-foreground"
              style={{ width: `${resume.ratio * 100}%` }}
            />
          </View>
        )}
        <Text className="font-archivo-bold text-[14px] text-accent-foreground">
          {resume ? `${resume.minutesLeft} min left` : action.label}
        </Text>
      </Pressable>
      {onDetails && (
        <Pressable
          onPress={() => {
            triggerHaptic("light");
            onDetails();
          }}
          onFocus={onHeroFocus}
          className={cn(
            "h-12 w-12 items-center justify-center rounded-full bg-foreground/12",
            "active:opacity-70",
          )}
          hitSlop={8}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Details"
        >
          <HugeiconsIcon icon={BadgeInfoIcon} size={24} color={colors.ink} />
        </Pressable>
      )}
    </View>
  );
}
