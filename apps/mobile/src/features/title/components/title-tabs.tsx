import React, { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { cn } from "@/shared/lib/cn";

/**
 * The pill tab strip on a title page (Episodes / More Like This / Details):
 * the active tab is a filled accent pill, the rest sit on a quiet surface.
 */
export function TitleTabs({
  tabs,
  value,
  onChange,
  className,
}: {
  tabs: { key: string; label: string }[];
  value: string;
  onChange: (key: string) => void;
  className?: string;
}) {
  const [focus, setFocus] = useState<string | null>(null);
  return (
    <View
      accessibilityRole="tablist"
      className={cn("flex-row flex-wrap gap-2", className)}
    >
      {tabs.map((tab) => {
        const active = value === tab.key;
        return (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(tab.key)}
            onFocus={() => setFocus(tab.key)}
            onBlur={() => setFocus(null)}
            className={cn(
              "min-h-9 justify-center rounded-full px-4 active:opacity-70",
              active ? "bg-accent" : "bg-surface-secondary",
              focus === tab.key && !active && "border border-foreground",
            )}
          >
            <Text
              className={cn(
                "font-archivo-medium text-[14px]",
                active ? "text-accent-foreground" : "text-foreground",
              )}
            >
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
