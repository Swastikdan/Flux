import type { BottomTabNavigationOptions } from "expo-router/tabs";
import {
  TransitionSpecs,
  type StackCardInterpolatedStyle,
  type StackCardInterpolationProps,
  type StackNavigationOptions,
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
 * Predictive-back style card.
 *
 * The page underneath stays rendered, sits slightly to the left and dimmed,
 * and slides back into place as the top page leaves. The top page follows
 * the finger and shrinks as it goes, so a back swipe previews where it lands
 * (the way X/Twitter, Instagram and Android 14+ system back feel). The same
 * curve drives push, swipe, the back button and hardware back, so every way
 * of leaving a page looks identical.
 *
 * Only transform and opacity are animated: both run on the native driver, so
 * the motion stays smooth even while the incoming page is still rendering.
 */
function forPredictiveCard({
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

  // 0 → 1 while entering (or while being swiped away, in reverse),
  // 1 → 2 while a newer page covers this one.
  const translateX = progress.interpolate({
    inputRange: [0, 1, 2],
    outputRange: [screen.width, 0, -screen.width * 0.22],
    extrapolate: "clamp",
  });
  // Shrinks quickly over the first part of a swipe, then holds, so a short
  // drag already reads as "this page is going away".
  const scale = progress.interpolate({
    inputRange: [0, 0.75, 1, 2],
    outputRange: [0.86, 0.92, 1, 0.96],
    extrapolate: "clamp",
  });
  const overlayOpacity = progress.interpolate({
    inputRange: [1, 2],
    outputRange: [0, 0.32],
    extrapolate: "clamp",
  });
  const shadowOpacity = current.progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 0.28],
    extrapolate: "clamp",
  });

  return {
    cardStyle: { transform: [{ translateX }, { scale }] },
    overlayStyle: { opacity: overlayOpacity },
    shadowStyle: { shadowOpacity },
  };
}

export function pushTransition(
  reducedMotion: boolean,
  canvas: string,
  screenWidth: number,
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
    cardStyleInterpolator: forPredictiveCard,
    cardOverlayEnabled: true,
    cardShadowEnabled: true,
    // Critically damped spring: quick start, no bounce, and it picks up the
    // finger's velocity when a swipe is released.
    transitionSpec: {
      open: TransitionSpecs.TransitionIOSSpec,
      close: TransitionSpecs.TransitionIOSSpec,
    },
    // Swipe back from anywhere on the page, not only the edge (Android's
    // gesture navigation owns the edge itself). Horizontal shelves still
    // scroll because their native scroll views claim the touch first.
    gestureEnabled: true,
    gestureDirection: "horizontal",
    gestureResponseDistance: screenWidth,
    gestureVelocityImpact: 0.4,
    // Keep the page underneath mounted so a swipe can reveal it.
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
