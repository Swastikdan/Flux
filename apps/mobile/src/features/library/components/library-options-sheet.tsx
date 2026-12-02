/**
 * The Library sort/filter bottom sheet: sort order, genre and runtime
 * pickers, unwatched and offline-only switches, and clearing filters.
 */

import type React from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { triggerHaptic } from "@/shared/lib/haptics";
import { useColors } from "@/shared/theme";
import { useAppDialog } from "@/shared/ui/app-dialog";
import { Button } from "@/shared/ui/button";
import { Check, ChevronRight, X } from "@/shared/ui/icons";
import { Tappable } from "@/shared/ui/tappable";
import { ToggleSwitch } from "@/shared/ui/toggle-switch";

const genres = [
  "Action", "Action & Adventure", "Adventure", "Animation", "Comedy", "Crime",
  "Documentary", "Drama", "Family", "Fantasy", "History", "Horror", "Kids",
  "Music", "Mystery", "News", "Reality", "Romance", "Sci-Fi & Fantasy",
  "Science Fiction", "Soap", "Talk", "Thriller", "TV Movie", "War",
  "War & Politics", "Western",
];

/** Sort keys and their labels, in sheet order. */
export const SORT_OPTIONS: [string, string][] = [
  ["added", "Recently added"],
  ["name", "Name"],
  ["year", "Year"],
  ["rating", "Rating"],
];

type Setter<T> = React.Dispatch<React.SetStateAction<T>>;

export function LibraryOptionsSheet({
  sheet,
  setSheet,
  sort,
  reset,
  genre,
  setGenre,
  maxRuntime,
  setMaxRuntime,
  unwatched,
  setUnwatched,
  setOfflineOnly,
  showRuntime,
  hybrid,
  offlineFilter,
}: {
  sheet: "sort" | "filter" | null;
  setSheet: Setter<"sort" | "filter" | null>;
  sort: string;
  /** Apply a sort and unwatched choice together. */
  reset: (nextSort: string, nextUnwatched: boolean) => void;
  genre: string | undefined;
  setGenre: Setter<string | undefined>;
  maxRuntime: number | undefined;
  setMaxRuntime: Setter<number | undefined>;
  unwatched: boolean;
  setUnwatched: Setter<boolean>;
  setOfflineOnly: Setter<boolean>;
  /** Runtime filtering applies to movies, so the TV tab hides it. */
  showRuntime: boolean;
  hybrid: boolean;
  offlineFilter: boolean;
}) {
  const showDialog = useAppDialog();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const FILTERS = SORT_OPTIONS;
  return (
    <Modal
      visible={sheet !== null}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => setSheet(null)}
    >
      <Pressable
        className="flex-1 justify-end bg-black/66"
        onPress={() => setSheet(null)}
        accessibilityLabel="Close"
      >
        <Pressable
          accessibilityViewIsModal
          className="bg-overlay rounded-t-[24px] border-t-[0.33px] border-border pt-2 px-3"
          style={{ paddingBottom: Math.max(insets.bottom, 12) }}
          onPress={() => {}}
        >
          <View className="w-[40px] h-[4px] rounded-[2px] bg-foreground/22 self-center mb-2.5" />
          <View className="flex-row items-center px-2 pb-3">
            <Text
              accessibilityRole="header"
              className="flex-1 font-archivo-bold text-[22px] text-foreground"
            >
              {sheet === "sort" ? "Sort by" : "Filter"}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={() => setSheet(null)}
              className="h-12 w-12 items-center justify-center rounded-full bg-default"
            >
              <X size={22} color={colors.ink} />
            </Pressable>
          </View>
          <ScrollView className="max-h-[450px]" keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {sheet === "sort" ? FILTERS.map(([key, label]) => (
            <SheetRow
              key={key}
              label={label}
              role="radio"
              active={sort === key}
              onPress={() => {
                triggerHaptic("selection");
                reset(key, unwatched);
                setSheet(null);
              }}
            />
          )) : (
            <>
              <SheetRow
                label="Genre"
                value={genre ?? "Any"}
                onPress={() => {
                  setSheet(null);
                  showDialog("Genre", "Filter your library by genre.", [
                    { text: "Any genre", onPress: () => setGenre(undefined) },
                    ...genres.map((value) => ({ text: value, onPress: () => setGenre(value) })),
                  ]);
                }}
              />
              {showRuntime ? (
                <SheetRow
                  label="Movie runtime"
                  value={maxRuntime ? `Up to ${maxRuntime} min` : "Any"}
                  onPress={() => {
                    setSheet(null);
                    showDialog("Movie runtime", "Choose how much time you have.", [
                      { text: "Any runtime", onPress: () => setMaxRuntime(undefined) },
                      ...[60, 90, 120, 150].map((value) => ({
                        text: `Up to ${value} minutes`,
                        onPress: () => setMaxRuntime(value),
                      })),
                    ]);
                  }}
                />
              ) : null}
              <SheetRow
                label="Unwatched only"
                role="switch"
                active={unwatched}
                onPress={() => reset(sort, !unwatched)}
              />
              {hybrid && (
                <SheetRow
                  label="Offline only"
                  role="switch"
                  active={offlineFilter}
                  onPress={() => setOfflineOnly((value) => !value)}
                />
              )}
              {(genre || maxRuntime || unwatched || offlineFilter) ? (
                <Button className="mt-2" label="Clear filters" onPress={() => {
                  setGenre(undefined);
                  setMaxRuntime(undefined);
                  setUnwatched(false);
                  setOfflineOnly(false);
                }} />
              ) : null}
            </>
          )}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/**
 * Bottom-sheet row. Selection is shown by a check mark or switch, not a
 * tinted fill, so the sheet stays neutral in light and dark mode.
 */
function SheetRow({
  label,
  value,
  role = "button",
  active = false,
  onPress,
}: {
  label: string;
  value?: string;
  role?: "radio" | "switch" | "button";
  active?: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Tappable
      feedback="highlight"
      accessibilityRole={role}
      accessibilityState={role === "button" ? undefined : { checked: active }}
      onPress={onPress}
      className="min-h-[52px] flex-row items-center justify-between gap-3 rounded-[12px] px-3.5"
    >
      <Text className="font-archivo-medium text-[15px] text-foreground">{label}</Text>
      {role === "radio" ? (
        active ? <Check size={20} color={colors.ink} strokeWidth={2.2} /> : null
      ) : role === "switch" ? (
        <ToggleSwitch value={active} onValueChange={onPress} accessibilityLabel={label} />
      ) : (
        <View className="flex-row items-center gap-1">
          <Text className="font-archivo-regular text-[14px] text-muted" numberOfLines={1}>{value}</Text>
          <ChevronRight size={16} color={colors.muted} strokeWidth={2} />
        </View>
      )}
    </Tappable>
  );
}
