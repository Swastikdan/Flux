import { OnboardingScreen } from "@/features/onboarding/onboarding-screen";
import { Tabs } from "expo-router";
import React, { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useClient } from "@/core/client/client-provider";
import { useReducedMotion } from "@/shared/hooks/use-reduced-motion";
import {
  NAV_RAIL_WIDTH,
  NavRailInsetContext,
  useAppLayout,
} from "@/shared/hooks/use-app-layout";
import { tabTransition } from "@/shared/navigation/transitions";
import { triggerHaptic } from "@/shared/lib/haptics";
import { useColors } from "@/shared/theme";
import {
  Home,
  Library,
  Search,
  Settings,
  type NativeIcon,
} from "@/shared/ui/icons";
const tabs: {
  name: string;
  title: string;
  icon: NativeIcon;
}[] = [
  { name: "index", title: "Home", icon: Home },
  { name: "libraries", title: "Libraries", icon: Library },
  { name: "search", title: "Search", icon: Search },
  { name: "settings", title: "Settings", icon: Settings },
];
type TabBarProps = Parameters<
  NonNullable<React.ComponentProps<typeof Tabs>["tabBar"]>
>[0];
// The icon state flips immediately; only the scene crossfades, briefly, so
// frequent tab changes never wait on motion.
function TabIcon({ icon: Icon, focused, filled }: {
  icon: NativeIcon; focused: boolean; filled: boolean;
}) {
  const colors = useColors();
  return <Icon
    size={24}
    color={colors.ink}
    strokeWidth={focused ? 2.2 : 1.8}
    fill={filled ? colors.ink : "none"}
  />;
}
function MobileTabBar({
  state,
  navigation,
  attention,
}: Pick<TabBarProps, "state" | "navigation"> & {
  attention: number;
}) {
  const insets = useSafeAreaInsets();
  const bottomPadding = Math.max(insets.bottom, 8);
  return (
    <View
      className="flex-row bg-background items-center justify-around pt-1 px-3"
      style={{
        paddingBottom: bottomPadding,
        height: 68 + bottomPadding,
      }}
    >
      {state.routes.map((route, index) => {
        const tab = tabs.find((entry) => entry.name === route.name);
        if (!tab) return null;
        const isFocused = state.index === index;
        return (
          <Pressable
            key={route.key}
            onPress={() => pressTab(navigation, route, isFocused)}
            className="flex-1 min-h-[56px] items-center justify-center gap-1 active:opacity-70"
            accessibilityRole="tab"
            accessibilityState={{ selected: isFocused }}
            accessibilityLabel={tab.title}
            testID={`tab-${tab.name === "index" ? "home" : tab.name}`}
          >
            <View
              className="h-8 w-16 items-center justify-center"
              style={{ opacity: isFocused ? 1 : 0.6 }}
            >
              <TabIcon
                icon={tab.icon}
                focused={isFocused}
                filled={isFocused && tab.name === "index"}
              />
              {tab.name === "settings" && attention > 0 && (
                <View className="absolute right-4 top-0.5 h-[7px] w-[7px] rounded-full bg-warning" />
              )}
            </View>
            <Text
              numberOfLines={1}
              className={isFocused
                ? "font-archivo-medium text-[11px] text-foreground"
                : "font-archivo-regular text-[11px] text-muted"}
            >
              {tab.title}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
/**
 * Tablets swap the bottom bar for a navigation rail on the leading edge: it
 * keeps the tabs within thumb reach in landscape and gives the content the
 * full height of the screen.
 */
function TabletNavRail({
  state,
  navigation,
  attention,
}: Pick<TabBarProps, "state" | "navigation"> & {
  attention: number;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View
      className="bg-background items-center gap-3"
      style={{
        width: NAV_RAIL_WIDTH + insets.left,
        paddingLeft: insets.left,
        paddingTop: insets.top + 24,
        paddingBottom: Math.max(insets.bottom, 16),
      }}
    >
      {state.routes.map((route, index) => {
        const tab = tabs.find((entry) => entry.name === route.name);
        if (!tab) return null;
        const isFocused = state.index === index;
        return (
          <Pressable
            key={route.key}
            onPress={() => pressTab(navigation, route, isFocused)}
            className="w-full min-h-[64px] items-center justify-center gap-1 active:opacity-70"
            accessibilityRole="tab"
            accessibilityState={{ selected: isFocused }}
            accessibilityLabel={tab.title}
            testID={`tab-${tab.name === "index" ? "home" : tab.name}`}
          >
            <View
              className={isFocused
                ? "h-8 w-14 items-center justify-center rounded-full bg-surface-secondary"
                : "h-8 w-14 items-center justify-center rounded-full"}
              style={{ opacity: isFocused ? 1 : 0.6 }}
            >
              <TabIcon
                icon={tab.icon}
                focused={isFocused}
                filled={isFocused && tab.name === "index"}
              />
              {tab.name === "settings" && attention > 0 && (
                <View className="absolute right-3 top-0.5 h-[7px] w-[7px] rounded-full bg-warning" />
              )}
            </View>
            <Text
              numberOfLines={1}
              className={isFocused
                ? "font-archivo-medium text-[11px] text-foreground"
                : "font-archivo-regular text-[11px] text-muted"}
            >
              {tab.title}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function pressTab(
  navigation: TabBarProps["navigation"],
  route: TabBarProps["state"]["routes"][number],
  isFocused: boolean,
) {
  // Tab switches are the most frequent deliberate input — a
  // selection tick, not an impact, matches their lightness.
  triggerHaptic("selection");
  const event = navigation.emit({
    type: "tabPress",
    target: route.key,
    canPreventDefault: true,
  });
  if (!isFocused && !event.defaultPrevented) {
    navigation.navigate(route.name);
  }
}

export default function TabLayout() {
  const { runtime, preferences } = useClient();
  const reducedMotion = useReducedMotion();
  const canvas = useColors().canvas;
  const { isTablet } = useAppLayout();
  const insets = useSafeAreaInsets();
  const railInset = isTablet ? NAV_RAIL_WIDTH + insets.left : 0;
  const [attention, setAttention] = useState(0);
  useEffect(() => {
    const update = () => setAttention(runtime.getAttentionCount());
    update();
    return runtime.subscribe(update);
  }, [runtime]);
  if (!preferences.onboardingCompleted) return <OnboardingScreen />;
  const tabAttention = preferences.mode === "online" ? 0 : attention;
  return (
    <NavRailInsetContext.Provider value={railInset}>
    <Tabs
      // Android back follows the tab visit history, so Library → Settings →
      // back returns to Library instead of resetting to Home.
      backBehavior="history"
      tabBar={(props) => isTablet ? (
        <TabletNavRail
          state={props.state}
          navigation={props.navigation}
          attention={tabAttention}
        />
      ) : (
        <MobileTabBar
          state={props.state}
          navigation={props.navigation}
          attention={tabAttention}
        />
      )}
      screenOptions={{
        headerShown: false,
        tabBarPosition: isTablet ? "left" : "bottom",
        ...tabTransition(reducedMotion),
        // Opaque scenes: a transparent one lets the outgoing tab show
        // through the incoming one for the whole fade.
        sceneStyle: { backgroundColor: canvas },
        // Keep visited tabs mounted; their lists, scroll positions and network
        // state must survive a tab switch and an Android back press.
        freezeOnBlur: false,
      }}
    >
      {tabs.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{ title: tab.title, popToTopOnBlur: tab.name === "settings" }}
        />
      ))}
    </Tabs>
    </NavRailInsetContext.Provider>
  );
}
