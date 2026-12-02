import type { BottomTabNavigationOptions } from "expo-router/tabs";
import type {
  StackCardInterpolatedStyle,
  StackCardInterpolationProps,
  StackNavigationOptions,
} from "expo-router/js-stack";
import { Animated } from "react-native";
import { easings } from "@/shared/theme";

/**
 * One transition vocabulary for every navigator, so moving between a tab, a
 * settings page and a title page all read as the same app.
 *
 * - push: going one level deeper (title, settings page, collection).
 * - immersive: the player owns the screen and must appear instantly.
 * - tab: sibling destinations shift and fade briefly instead of hard-cutting.
 *
 * Reduced motion swaps movement for a plain fade (or nothing for tabs).
 */

/**
 * X/Twitter-style push card.
 *
 * The new page slides in from the right at full size while the page underneath
 * drifts a little to the left and dims, so the two read as one sheet of
 * paper. Back reverses it. Nothing scales: a shrunken page floats with square
 * corners mid-screen, which reads as a glitch rather than a gesture.
 *
 * Only transform and opacity are animated: both run on the native driver, so
 * the motion stays smooth even while the incoming page is still rendering.
 */
function forPushCard({
  current,
  next,
  layouts: { screen },
}: StackCardInterpolationProps): StackCardInterpolatedStyle {
  const progress = Animated.add(
    current.progress.interpolate({
      inputRange: [0, 1],
      outputRange: [0, 1],
      extrapolate: "clamp",
    }),
    next
      ? next.progress.interpolate({
          inputRange: [0, 1],
          outputRange: [0, 1],
          extrapolate: "clamp",
        })
      : 0,
  );

  // 0 → 1 while entering (or leaving, in reverse), 1 → 2 while a newer page
  // covers this one.
  const translateX = progress.interpolate({
    inputRange: [0, 1, 2],
    outputRange: [screen.width, 0, -screen.width * 0.25],
    extrapolate: "clamp",
  });
  const overlayOpacity = progress.interpolate({
    inputRange: [1, 2],
    outputRange: [0, 0.18],
    extrapolate: "clamp",
  });
  const shadowOpacity = current.progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 0.2],
    extrapolate: "clamp",
  });

  return {
    cardStyle: { transform: [{ translateX }] },
    overlayStyle: { opacity: overlayOpacity },
    shadowStyle: { shadowOpacity },
  };
}

// Short, front-loaded curves: the page is mostly in place within the first
// third, so a push feels instant even if the screen is still rendering.
const pushSpec = {
  open: { animation: "timing", config: { duration: 300, easing: easings.drawer } },
  close: { animation: "timing", config: { duration: 240, easing: easings.drawer } },
} as const;

export function pushTransition(
  reducedMotion: boolean,
  canvas: string,
): StackNavigationOptions {
  // Every stack paints the themed canvas behind its screens; without it a
  // nested stack flashes its default white background during transitions.
  const cardStyle = { backgroundColor: canvas };
  if (reducedMotion) {
    return {
      headerShown: false,
      animation: "fade",
      gestureEnabled: false,
      cardStyle,
    };
  }
  return {
    headerShown: false,
    cardStyle,
    cardStyleInterpolator: forPushCard,
    cardOverlayEnabled: true,
    cardShadowEnabled: true,
    transitionSpec: pushSpec,
    // Android's own edge swipe (from either side) is the back gesture, as in
    // X. An in-app swipe-back fights the system for the left edge: the system
    // cancels the drag and the back never lands.
    gestureEnabled: false,
    // Keep the page underneath mounted so going back reveals it instantly.
    detachPreviousScreen: false,
  };
}

export const immersiveTransition: StackNavigationOptions = {
  animation: "none",
  gestureEnabled: false,
  cardStyle: { backgroundColor: "#000" },
};

export function tabTransition(
  reducedMotion: boolean,
): Pick<BottomTabNavigationOptions, "animation" | "transitionSpec"> {
  if (reducedMotion) return { animation: "none" };
  return {
    // A short shift (fade plus a small slide toward the tapped side) reads
    // as moving between siblings without the weight of a push.
    animation: "shift",
    transitionSpec: {
      animation: "timing",
      config: { duration: 200, easing: easings.out },
    },
  };
}
