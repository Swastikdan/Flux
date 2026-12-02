/**
 * "Continue watching / Start from beginning" prompt shown over the player
 * when a title opens with saved progress. Fades and scales in on mount.
 */
import React, { useEffect } from "react";
import { Animated, Pressable, Text } from "react-native";
import { useReducedMotion } from "@/shared/hooks/use-reduced-motion";
import { triggerHaptic } from "@/shared/lib/haptics";
import { easings, timeLabel } from "@/shared/theme";

export function ResumePrompt({
  resumeAt,
  onStart,
}: {
  /** Saved position in seconds. */
  resumeAt: number;
  /** Starts playback at the given second (0 restarts). */
  onStart: (start: number) => void;
}) {
  const reduceMotion = useReducedMotion();
  const [backdropOpacity] = React.useState(() => new Animated.Value(0));
  const [cardOpacity] = React.useState(() => new Animated.Value(0));
  const [cardScale] = React.useState(() => new Animated.Value(0.94));
  useEffect(() => {
    backdropOpacity.setValue(0);
    cardOpacity.setValue(0);
    cardScale.setValue(0.94);
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 1,
        duration: reduceMotion ? 0 : 200,
        easing: easings.out,
        useNativeDriver: true,
      }),
      Animated.sequence([
        Animated.delay(reduceMotion ? 0 : 60),
        Animated.parallel([
          Animated.timing(cardOpacity, {
            toValue: 1,
            duration: reduceMotion ? 0 : 240,
            easing: easings.out,
            useNativeDriver: true,
          }),
          Animated.timing(cardScale, {
            toValue: 1,
            duration: reduceMotion ? 0 : 240,
            easing: easings.out,
            useNativeDriver: true,
          }),
        ]),
      ]),
    ]).start();
  }, [reduceMotion, backdropOpacity, cardOpacity, cardScale]);
  return (
    <Animated.View
      className="absolute inset-0 items-center justify-center bg-black/[0.72] p-6 z-[100]"
      style={{ opacity: backdropOpacity }}
    >
      <Animated.View
        className="flex-row items-stretch justify-center gap-3"
        style={{
          shadowColor: "#000",
          shadowOffset: { width: 0, height: 8 },
          shadowOpacity: 0.6,
          shadowRadius: 16,
          elevation: 10,
          opacity: cardOpacity,
          transform: [{ scale: cardScale }],
        }}
      >
        <Pressable
          onPress={() => {
            triggerHaptic("light");
            onStart(resumeAt);
          }}
          accessibilityRole="button"
          accessibilityLabel={`Continue watching from ${timeLabel(resumeAt)}`}
          className="rounded-[14px] bg-white px-5 py-4 active:opacity-85"
          style={({ pressed }) => ({
            transform: [{ scale: pressed ? 0.97 : 1 }],
          })}
        >
          <Text className="text-black font-archivo-bold text-[15px]">
            Continue watching ({timeLabel(resumeAt)})
          </Text>
        </Pressable>

        <Pressable
          onPress={() => {
            triggerHaptic("light");
            onStart(0);
          }}
          accessibilityRole="button"
          accessibilityLabel="Start from beginning"
          className="rounded-[14px] bg-white/20 border border-white/40 px-5 py-4 active:opacity-85"
          style={({ pressed }) => ({
            transform: [{ scale: pressed ? 0.97 : 1 }],
          })}
        >
          <Text className="text-white font-archivo-medium text-[15px]">
            Start from beginning
          </Text>
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}
