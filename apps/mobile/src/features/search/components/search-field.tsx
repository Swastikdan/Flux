/** The rounded search input with a search icon, focus outline and clear button. */

import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { cn } from "@/shared/lib/cn";
import { useColors } from "@/shared/theme";
import { Search as SearchIcon, X } from "@/shared/ui/icons";

export function SearchField({
  query,
  setQuery,
  placeholder,
}: {
  query: string;
  setQuery: (query: string) => void;
  placeholder: string;
}) {
  const colors = useColors();
  const [inputFocus, setInputFocus] = useState(false);
  return (
    <View
      className={cn(
        "mx-5 min-h-[52px] flex-row items-center gap-3 rounded-full border border-transparent bg-surface-secondary px-4",
        inputFocus && "border-foreground/30",
      )}
    >
      <SearchIcon
        size={18}
        color={inputFocus ? colors.ink : colors.muted}
        strokeWidth={2.1}
      />
      <TextInput
        testID="search-input"
        className="flex-1 font-archivo-regular text-[15px] text-foreground py-2.5"
        value={query}
        onChangeText={setQuery}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        returnKeyType="search"
        autoCorrect={false}
        onFocus={() => setInputFocus(true)}
        onBlur={() => setInputFocus(false)}
      />
      {!!query && (
        <Pressable
          onPress={() => setQuery("")}
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          hitSlop={10}
          className={cn(
            "w-6 h-6 rounded-full items-center justify-center bg-foreground/8",
            "active:opacity-70",
          )}
        >
          <X size={15} color={colors.muted} strokeWidth={2.4} />
        </Pressable>
      )}
    </View>
  );
}
