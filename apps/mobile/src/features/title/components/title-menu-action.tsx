import { Text } from "react-native";
import { cn } from "@/shared/lib/cn";
import { useColors } from "@/shared/theme";
import type { NativeIcon } from "@/shared/ui/icons";
import { Tappable } from "@/shared/ui/tappable";
export function TitleMenuAction({
  label,
  icon: Icon,
  onPress,
  destructive = false,
}: {
  label: string;
  icon: NativeIcon;
  onPress: () => void;
  destructive?: boolean;
}) {
  const colors = useColors();
  const color = destructive ? colors.danger : colors.ink;
  return (
    <Tappable
      feedback="highlight"
      haptic="light"
      accessibilityRole="button"
      onPress={onPress}
      className="min-h-12 flex-row items-center gap-3 rounded-full bg-transparent px-3"
    >
      <Icon size={20} color={color} />
      <Text
        className={cn(
          "font-archivo-medium text-[15px]",
          destructive ? "text-danger" : "text-foreground",
        )}
      >
        {label}
      </Text>
    </Tappable>
  );
}
