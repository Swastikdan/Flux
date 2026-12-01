import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColors } from "@/shared/theme";
import { ArrowLeft } from "@/shared/ui/icons";
import { Tappable } from "@/shared/ui/tappable";

/** Floating back control shared by the loading, error and loaded title views. */
export function TitleBackButton({ onPress }: { onPress: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <Tappable
      feedback="button"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Go back"
      className="absolute left-4 z-[99] h-11 w-11 items-center justify-center rounded-full border border-foreground/[0.15] bg-overlay/90"
      style={{ top: insets.top + 12 }}
      hitSlop={10}
    >
      <ArrowLeft size={22} color={colors.ink} strokeWidth={2} />
    </Tappable>
  );
}
