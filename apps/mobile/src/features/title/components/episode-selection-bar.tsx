/**
 * Bottom bar shown while selecting downloaded episodes on a title page:
 * exit, count, select-all for the season, mark finished and delete.
 */
import { Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cn } from "@/shared/lib/cn";
import { useColors } from "@/shared/theme";
import { Eye, Trash2, X } from "@/shared/ui/icons";
import { Tappable } from "@/shared/ui/tappable";

export function EpisodeSelectionBar({
  pageInset,
  selectedCount,
  allSeasonSelected,
  onExit,
  onToggleSeason,
  onFinish,
  onDelete,
}: {
  pageInset: number;
  selectedCount: number;
  allSeasonSelected: boolean;
  onExit: () => void;
  onToggleSeason: () => void;
  onFinish: () => void;
  onDelete: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <View
      className="absolute bottom-0 left-0 right-0 gap-3 border-t border-t-border bg-background px-5 pt-3"
      style={{ paddingBottom: Math.max(insets.bottom, 14), paddingHorizontal: pageInset }}
    >
      <View className="flex-row items-center justify-between gap-2">
        <Tappable
          feedback="button"
          accessibilityRole="button"
          accessibilityLabel="Exit episode selection"
          onPress={onExit}
          hitSlop={4}
          className="h-11 w-11 items-center justify-center rounded-full bg-surface"
        >
          <X size={18} color={colors.ink} />
        </Tappable>
        <Text className="flex-1 text-center font-archivo-bold text-[15px] text-foreground">
          {selectedCount === 0
            ? "Select episodes"
            : `${selectedCount} selected`}
        </Text>
        <Tappable
          feedback="button"
          haptic="selection"
          accessibilityRole="button"
          accessibilityLabel={
            allSeasonSelected
              ? "Clear season selection"
              : "Select all episodes in this season"
          }
          onPress={onToggleSeason}
          hitSlop={4}
          className="min-h-11 justify-center rounded-full bg-surface px-4"
        >
          <Text className="font-archivo-bold text-[12px] text-accent">
            {allSeasonSelected ? "Clear" : "Select all"}
          </Text>
        </Tappable>
      </View>
      <View className="flex-row gap-3">
        <Tappable
          feedback="button"
          haptic="light"
          accessibilityRole="button"
          accessibilityLabel="Mark selected episodes finished"
          accessibilityState={{ disabled: selectedCount === 0 }}
          disabled={selectedCount === 0}
          onPress={onFinish}
          className={cn(
            "min-h-[50px] flex-1 flex-row items-center justify-center gap-2 rounded-full bg-accent px-4",
            selectedCount === 0 && "opacity-40",
          )}
        >
          <Eye size={18} color={colors.onBrand} strokeWidth={2.6} />
          <Text className="font-archivo-bold text-[15px] text-accent-foreground">
            Mark as finished
          </Text>
        </Tappable>
        <Tappable
          feedback="button"
          haptic="medium"
          accessibilityRole="button"
          accessibilityLabel="Delete selected episodes"
          accessibilityState={{ disabled: selectedCount === 0 }}
          disabled={selectedCount === 0}
          onPress={onDelete}
          className={cn(
            "min-h-[50px] flex-1 flex-row items-center justify-center gap-2 rounded-full bg-danger/15 px-4",
            selectedCount === 0 && "opacity-40",
          )}
        >
          <Trash2 size={18} color={colors.danger} strokeWidth={2.2} />
          <Text className="font-archivo-bold text-[15px] text-danger">
            Delete
          </Text>
        </Tappable>
      </View>
    </View>
  );
}
