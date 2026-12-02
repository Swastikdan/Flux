/**
 * Library header buttons: the episode calendar (online catalogs) and the
 * sort/filter pill, which shows the sort and active filter count.
 */

import { useRouter } from "expo-router";
import { Text, View } from "react-native";
import { triggerHaptic } from "@/shared/lib/haptics";
import { useColors } from "@/shared/theme";
import { ArrowUpDown, Calendar, Filter } from "@/shared/ui/icons";
import { Tappable } from "@/shared/ui/tappable";

export function LibraryHeaderActions({
  online,
  showSort,
  sort,
  sortLabel,
  filterCount,
  setSheet,
}: {
  online: boolean;
  /** False on Collections, which has no sort or filters. */
  showSort: boolean;
  sort: string;
  sortLabel: string;
  filterCount: number;
  setSheet: (sheet: "sort" | "filter") => void;
}) {
  const colors = useColors();
  const router = useRouter();
  return (
    // Fixed height so switching to Collections (no sort/filter) never
    // changes the header height.
    <View className="h-[38px] flex-row items-center gap-2">
      {online ? (
        <Tappable
          accessibilityRole="button"
          accessibilityLabel="Episode calendar"
          onPress={() => router.push("/episode-calendar")}
          className="h-[38px] w-[38px] items-center justify-center rounded-full border border-foreground/14 bg-surface"
        >
          <Calendar size={17} color={colors.ink} strokeWidth={1.9} />
        </Tappable>
      ) : null}
      {showSort ? (
        <View className="h-[38px] flex-row items-center rounded-full border border-foreground/14 bg-surface">
          <Tappable
            accessibilityRole="button"
            accessibilityLabel={`Sort by ${sortLabel}`}
            onPress={() => {
              triggerHaptic("light");
              setSheet("sort");
            }}
            className="h-full flex-row items-center gap-1.5 pl-3 pr-2.5"
          >
            <ArrowUpDown size={14} color={colors.ink} strokeWidth={2} />
            <Text
              className="font-archivo-medium text-[12.5px] text-foreground"
              numberOfLines={1}
            >
              {({ added: "Recent", name: "Name", year: "Year", rating: "Rating" } as Record<string, string>)[sort] ?? "Name"}
            </Text>
          </Tappable>
          <View className="h-[18px] w-px bg-foreground/14" />
          <Tappable
            accessibilityRole="button"
            accessibilityLabel={filterCount ? `Filters, ${filterCount} active` : "Filters"}
            onPress={() => {
              triggerHaptic("light");
              setSheet("filter");
            }}
            className="h-full flex-row items-center gap-1.5 pl-2.5 pr-3"
          >
            <Filter size={15} color={colors.ink} strokeWidth={2} />
            {filterCount ? (
              <View className="h-[18px] min-w-[18px] items-center justify-center rounded-full bg-foreground px-1">
                <Text className="font-archivo-bold text-[11px] text-background">{filterCount}</Text>
              </View>
            ) : null}
          </Tappable>
        </View>
      ) : null}
    </View>
  );
}
