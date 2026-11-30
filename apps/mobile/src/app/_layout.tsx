import { UpdateProvider } from "@/features/updates/update-provider";
import { AppDialogProvider } from "@/shared/ui/app-dialog";
import Stack from "expo-router/js-stack";
import { useEffect } from "react";
import { useWindowDimensions } from "react-native";
import { HeroUINativeProvider } from "heroui-native/provider";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useReducedMotion } from "@/shared/hooks/use-reduced-motion";
import { useColors } from "@/shared/theme";
import { immersiveTransition, pushTransition } from "@/shared/navigation/transitions";
import "@/global.css";
import { MobileProvider } from "@/core/mobile-provider";
import { RemoteProvider } from "@/features/remote/remote-provider";
import { MovyProvider } from "@/features/movy/movy-provider";
import { restoreShellOrientation } from "@/features/player/hooks/use-player-orientation";
export const unstable_settings = { initialRouteName: "(tabs)" };
export default function RootLayout() {
  const colors = useColors();
  const reducedMotion = useReducedMotion();
  const { width } = useWindowDimensions();
  // Phones keep a portrait shell; tablets rotate freely (players still lock
  // to landscape while open).
  useEffect(() => restoreShellOrientation(), []);
  return (
    <GestureHandlerRootView className="flex-1">
      <MobileProvider>
        <HeroUINativeProvider>
          <AppDialogProvider>
          <UpdateProvider>
          <RemoteProvider>
          <MovyProvider>
          <Stack
            screenOptions={pushTransition(reducedMotion, colors.canvas, width)}
          >
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="item/[id]" />
            <Stack.Screen name="server-connect" />
            <Stack.Screen name="remote/[media-type]/[tmdb-id]" />
            <Stack.Screen name="player/[file-id]" options={immersiveTransition} />
            <Stack.Screen
              name="external-player"
              options={{ ...immersiveTransition, cardStyle: { backgroundColor: colors.canvas } }}
            />
            <Stack.Screen name="player/remote" options={immersiveTransition} />
          </Stack>
          </MovyProvider>
          </RemoteProvider>
          </UpdateProvider>
          </AppDialogProvider>
        </HeroUINativeProvider>
      </MobileProvider>
    </GestureHandlerRootView>
  );
}
