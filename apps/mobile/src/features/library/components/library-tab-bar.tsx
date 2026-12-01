/**
 * The Library tab strip (All, Movies, TV Shows, Collections). Keeps the
 * active tab centered and hands horizontal gestures to the strip, not the pager.
 */

import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useReducedMotion } from "@/shared/hooks/use-reduced-motion";
import { cn } from "@/shared/lib/cn";
import { usePagerGestureBoundary } from "@/shared/ui/swipe-pager";

export type LibraryTab = "all" | "movie" | "series" | "collection";

export function LibraryTabBar({
  libraryTabs,
  activeTab,
  switchTab,
}: {
  libraryTabs: LibraryTab[];
  activeTab: LibraryTab;
  switchTab: (next: LibraryTab) => void;
}) {
  const tabBoundary = usePagerGestureBoundary();
  const reduceMotion = useReducedMotion();
  const tabScroll = useRef<ScrollView>(null);
  const tabLayouts = useRef<Record<string, { x: number; width: number }>>({});
  const [tabViewport, setTabViewport] = useState(0);
  useEffect(() => {
    const layout = tabLayouts.current[activeTab];
    if (layout && tabViewport)
      tabScroll.current?.scrollTo({
        x: Math.max(0, layout.x - (tabViewport - layout.width) / 2),
        animated: !reduceMotion,
      });
  }, [activeTab, tabViewport, reduceMotion]);
  return (
    <View className="px-5 pb-3">
      <ScrollView
        {...tabBoundary}
        ref={tabScroll}
        horizontal
        showsHorizontalScrollIndicator={false}
        onLayout={(event) => setTabViewport(event.nativeEvent.layout.width)}
        contentContainerStyle={{ flexGrow: 1, padding: 3, gap: 2 }}
        className="h-[46px] rounded-full bg-surface border border-border"
        accessibilityRole="tablist"
      >
        {libraryTabs.map((tab) => {
          const active = activeTab === tab;
          const label =
            tab === "all"
              ? "All"
              : tab === "movie"
                ? "Movies"
                : tab === "series"
                  ? "TV Shows"
                  : "Collections";
          return (
            <Pressable
              key={tab}
              onLayout={(event) => {
                tabLayouts.current[tab] = event.nativeEvent.layout;
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => {
                if (active) return;
                switchTab(tab);
              }}
              className={cn(
                "flex-1 items-center justify-center rounded-full",
                libraryTabs.length >= 5 ? "px-1.5" : "px-2",
                active && "bg-foreground",
                !active && "active:opacity-70",
              )}
            >
              <Text
                className={cn(
                  libraryTabs.length >= 5 ? "text-[12px]" : libraryTabs.length === 4 ? "text-[13px]" : "text-[14px]",
                  // Mutually exclusive text styles — uniwind resolves
                  // conflicting text-* classes by stylesheet order, so a
                  // conditional override of text-muted never wins.
                  active
                    ? "font-archivo-bold text-background"
                    : "font-archivo-medium text-muted",
                )}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
