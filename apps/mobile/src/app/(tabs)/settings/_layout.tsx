import Stack from "expo-router/js-stack";
import { View } from "react-native";
import { READABLE_MAX_WIDTH, useAppLayout } from "@/shared/hooks/use-app-layout";
import { useReducedMotion } from "@/shared/hooks/use-reduced-motion";
import { pushTransition } from "@/shared/navigation/transitions";
import { useColors } from "@/shared/theme";
import { SafeAreaView } from "@/shared/ui/safe-area-view";
import { useTabEdges } from "@/shared/ui/screen";

export const unstable_settings = { initialRouteName: "index" };
export default function SettingsLayout() {
  const colors = useColors();
  const reducedMotion = useReducedMotion();
  const { width, isTablet } = useAppLayout();
  // On tablets settings read as a centered column instead of stretching
  // lists and forms across the whole screen.
  const columnWidth = isTablet ? Math.min(width, READABLE_MAX_WIDTH) : width;
  const edges = useTabEdges();
  return (
    <SafeAreaView
      edges={edges}
      className="flex-1 bg-background"
    >
      {/* Same push as the root stack, so a settings page and a title page
          enter the same way. */}
      <View className="flex-1 w-full self-center" style={{ maxWidth: columnWidth }}>
        <Stack screenOptions={pushTransition(reducedMotion, colors.canvas, columnWidth)} />
      </View>
    </SafeAreaView>
  );
}
