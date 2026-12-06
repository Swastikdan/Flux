import React, { useState } from "react";
import { Pressable, TextInput, View, type TextInputProps } from "react-native";
import { cn } from "@/shared/lib/cn";
import { useColors } from "@/shared/theme";
import { Eye, EyeOff } from "@/shared/ui/icons";

/** A password, PIN or token field with a show/hide toggle at its right edge. */
export function SecretInput({ className, ...props }: Omit<TextInputProps, "secureTextEntry">) {
  const colors = useColors();
  const [visible, setVisible] = useState(false);
  return (
    <View className="relative justify-center">
      <TextInput
        {...props}
        secureTextEntry={!visible}
        autoCapitalize="none"
        autoCorrect={false}
        className={cn(className, "pr-12")}
      />
      <Pressable
        onPress={() => setVisible((value) => !value)}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={visible ? "Hide" : "Show"}
        accessibilityState={{ selected: visible }}
        className="absolute right-2 h-9 w-9 items-center justify-center rounded-full active:opacity-60"
      >
        {visible
          ? <EyeOff size={18} color={colors.muted} strokeWidth={2} />
          : <Eye size={18} color={colors.muted} strokeWidth={2} />}
      </Pressable>
    </View>
  );
}
