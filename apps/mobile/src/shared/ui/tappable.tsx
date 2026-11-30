import React from "react";
import {
  Pressable,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { triggerHaptic } from "@/shared/lib/haptics";
import { cn } from "@/shared/lib/cn";
import { easings, motion } from "@/shared/theme";

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/**
 * How a surface answers a touch. Pick by what the surface is, not by taste:
 * - scale: artwork cards and tiles — a slight press-in that springs back.
 * - button: pills and icon buttons — a deeper press-in that springs back.
 * - highlight: full-width list rows — the row background tints.
 * - opacity: text links and controls that must not move.
 * - none: the child draws its own pressed state.
 */
export type PressFeedback = "scale" | "button" | "highlight" | "opacity" | "none";

const FEEDBACK_CLASS: Record<PressFeedback, string> = {
  scale: "active:opacity-90",
  button: "active:opacity-85",
  highlight: "active:bg-surface-hover",
  opacity: "active:opacity-70",
  none: "",
};

const PRESSED_SCALE: Partial<Record<PressFeedback, number>> = {
  scale: 0.97,
  button: 0.92,
};

// Press-in lands quickly so the touch registers on the next frame; release
// overshoots slightly so the surface feels like it springs back.
const PRESS_IN = { duration: motion.duration.exit, easing: easings.out };
const RELEASE = { duration: 380, dampingRatio: 0.55 };

export type TappableProps = Omit<PressableProps, "style" | "children"> & {
  feedback?: PressFeedback;
  /** Haptic tick on press. Reserve it for deliberate actions, not every row. */
  haptic?: "light" | "medium" | "selection";
  className?: string;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
};

/** The one pressable primitive, so every tap in the app feels the same. */
export function Tappable({
  feedback = "opacity",
  haptic,
  className,
  style,
  onPress,
  onPressIn,
  onPressOut,
  disabled,
  children,
  ...props
}: TappableProps) {
  const reducedMotion = useReducedMotion();
  const pressedScale = reducedMotion ? undefined : PRESSED_SCALE[feedback];
  // The scale runs on the UI thread: no React render between touch and motion.
  const scale = useSharedValue(1);
  const scaleStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
  }));
  return (
    <AnimatedPressable
      disabled={disabled}
      onPressIn={(event) => {
        if (pressedScale) scale.set(withTiming(pressedScale, PRESS_IN));
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        if (pressedScale) scale.set(withSpring(1, RELEASE));
        onPressOut?.(event);
      }}
      onPress={(event) => {
        if (haptic && !disabled) triggerHaptic(haptic);
        onPress?.(event);
      }}
      style={[pressedScale ? scaleStyle : null, style]}
      className={cn(FEEDBACK_CLASS[feedback], className)}
      {...props}
    >
      {children}
    </AnimatedPressable>
  );
}
