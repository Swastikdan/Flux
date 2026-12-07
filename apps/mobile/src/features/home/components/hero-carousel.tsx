import { useEventCallback } from "@/shared/hooks/use-event-callback";
import { usePagerGestureBoundary } from "@/shared/ui/swipe-pager";
import { useEffect, useMemo, useState } from "react";
import { AppState, Pressable, Text, View } from "react-native";
import { useAppLayout } from "@/shared/hooks/use-app-layout";
import { useReducedMotion } from "@/shared/hooks/use-reduced-motion";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { cancelAnimation, Easing, FadeIn, FadeOut, ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withTiming, type SharedValue } from "react-native-reanimated";
import type { ItemCard } from "@/core/library/catalog-api";
import { rememberTitlePreview } from "@/core/library/title-prefetch";
import { triggerHaptic } from "@/shared/lib/haptics";
import { LONG_PRESS_MS } from "@/shared/lib/press";
import { useColors } from "@/shared/theme";
import { Pause, Play } from "@/shared/ui/icons";
import { Hero } from "@/features/catalog/components/hero";
import { HeroActions } from "@/features/catalog/components/hero-actions";
import type { OpenTitle } from "@/features/catalog/types";
import { useTitleIntent } from "@/features/catalog/hooks/use-title-prefetch";
import { useHeroTransition } from "@/features/home/hooks/use-hero-transition";

// Room under the logo and meta line for the overlay: play pill, two lines of
// overview and the slide dots (a 36dp row, so each dot is a real tap target).
const OVERLAY_HEIGHT = 164;
// Slides crossfade: the outgoing hero fades over the incoming one, so the
// screen never dips to the background between titles.
const SLIDE_IN = FadeIn.duration(420).easing(Easing.bezier(0.23, 1, 0.32, 1)).reduceMotion(ReduceMotion.System);
const SLIDE_OUT = FadeOut.duration(420).easing(Easing.bezier(0.23, 1, 0.32, 1)).reduceMotion(ReduceMotion.System);
const ADVANCE_MS = 5000;

// The current slide is a pill that fills while it is on screen; the rest are
// dots that shrink with distance so long carousels stay one short row.
function ActiveCarouselDot({ progress }: { progress: SharedValue<number> }) {
  const fillStyle = useAnimatedStyle(() => ({
    transformOrigin: "left center",
    transform: [{ scaleX: progress.get() }],
  }));
  return <View className="h-2 w-6 overflow-hidden rounded-full bg-foreground/40">
    <Animated.View className="absolute inset-0 rounded-full bg-foreground" style={fillStyle} />
  </View>;
}

function dotSize(offset: number) {
  const distance = Math.abs(offset);
  return distance <= 1 ? 8 : distance === 2 ? 6 : 4;
}

export function HeroCarousel({
  items,
  onPlay,
  open,
  onHeroFocus,
  onLongPress,
  active = true,
  playLabel,
}: {
  items: ItemCard[];
  onPlay: (item: ItemCard) => void;
  open: OpenTitle;
  onHeroFocus?: () => void;
  onLongPress?: (item: ItemCard) => void;
  active?: boolean;
  playLabel?: string;
}) {
  const pagerBoundary = usePagerGestureBoundary();
  const { width } = useAppLayout();
  const reduceMotion = useReducedMotion();
  const { activeItem, activeIndex, changing, contentStyle, select, step } =
    useHeroTransition(items);
  const [pausedUntil, setPausedUntil] = useState(0);
  const [touching, setTouching] = useState(false);
  const [paused, setPaused] = useState(false);
  const colors = useColors();
  const titleIntent = useTitleIntent();
  const [appActive, setAppActive] = useState(AppState.currentState === "active");
  const progress = useSharedValue(0);
  const itemKeys = items.map(item => item.publicId).join("|");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", state => setAppActive(state === "active"));
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    cancelAnimation(progress);
    progress.set(0);
    if (!active || !appActive || paused || touching || changing || reduceMotion || items.length < 2) return;
    const delay = Math.max(0, pausedUntil - Date.now());
    progress.set(withDelay(delay, withTiming(1, { duration: ADVANCE_MS, easing: Easing.linear })));
    const timer = setTimeout(() => select((activeIndex + 1) % items.length), delay + ADVANCE_MS);
    return () => { clearTimeout(timer); cancelAnimation(progress); };
  }, [active, appActive, paused, touching, changing, activeIndex, itemKeys, items.length, pausedUntil, reduceMotion, select, progress]);
  const pauseRotation = useEventCallback(() => setPausedUntil(Date.now() + 8000));
  const swipe = useMemo(
    () =>
      Gesture.Pan()
        .enabled(items.length > 1)
        .activeOffsetX([-20, 20])
        .failOffsetY([-16, 16])
        .runOnJS(true)
        .onBegin(pauseRotation)
        .onEnd((event) => {
          if (
            Math.abs(event.translationX) < Math.max(48, width * 0.14) &&
            !(
              Math.abs(event.translationX) > 20 &&
              Math.abs(event.velocityX) > 400
            )
          )
            return;
          step(event.translationX < 0 ? 1 : -1);
        }),
    [items.length, step, width, pauseRotation],
  );
  if (!activeItem) return null;
  const remoteSlide = activeItem.publicId.startsWith("remote:");
  const slidePlayLabel = remoteSlide
    ? activeItem.watch?.played
      ? "Watch again"
      : (activeItem.watch?.position ?? 0) > 0
        ? "Continue watching"
        : "Start watching"
    : playLabel;

  return (
    <View {...pagerBoundary} onTouchStart={() => { pagerBoundary.onTouchStart(); setTouching(true); }}
      onTouchEnd={() => { pagerBoundary.onTouchEnd(); setTouching(false); setPausedUntil(Date.now() + 8000); }}
      onTouchCancel={() => { pagerBoundary.onTouchCancel(); setTouching(false); setPausedUntil(Date.now() + 8000); }}
      className="relative w-full">
      <GestureDetector gesture={swipe}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Open ${activeItem.name}`} onPressIn={() => titleIntent(activeItem)} onPress={() => { triggerHaptic("light"); rememberTitlePreview(activeItem); open(activeItem.publicId); }} onLongPress={onLongPress ? () => onLongPress(activeItem) : undefined} delayLongPress={LONG_PRESS_MS} className="overflow-hidden">
          <Animated.View
            key={activeItem.publicId}
            entering={SLIDE_IN}
            exiting={SLIDE_OUT}
            style={contentStyle}
            pointerEvents="none"
          >
            <Hero
              item={activeItem}
              logo={activeItem.logo}
              online={activeItem.publicId.startsWith("remote:")}
              contentBottom={OVERLAY_HEIGHT + 12}
            />
          </Animated.View>
        </Pressable>
      </GestureDetector>
      <View className="absolute bottom-0 left-6 right-6 items-center gap-3 pb-1.5" style={{ height: OVERLAY_HEIGHT }}>
        <HeroActions
          item={activeItem}
          actionLabel={slidePlayLabel}
          busy={changing}
          onOpen={() => onPlay(activeItem)}
          onDetails={() => {
            titleIntent(activeItem);
            rememberTitlePreview(activeItem);
            open(activeItem.publicId);
          }}
          onHeroFocus={onHeroFocus}
        />
        <Animated.View key={activeItem.publicId} entering={SLIDE_IN} exiting={SLIDE_OUT} className="min-h-[40px] w-full">
          {!!activeItem.overview && (
            <Text
              className="self-center max-w-[600px] text-center font-archivo-regular text-[13px] leading-[18px] text-foreground/70"
              numberOfLines={2}
              selectable={false}
            >
              {activeItem.overview}
            </Text>
          )}
        </Animated.View>
        {items.length > 1 && (
          <View className="h-9 flex-row items-center justify-center">
            {!reduceMotion && (
              <Pressable
                onPress={() => {
                  triggerHaptic("selection");
                  setPaused((value) => !value);
                }}
                hitSlop={4}
                className="mr-1 h-9 w-9 items-center justify-center active:opacity-60"
                accessibilityRole="button"
                accessibilityLabel={paused ? "Resume slideshow" : "Pause slideshow"}
              >
                {paused
                  ? <Play size={14} color={colors.ink} fill={colors.ink} />
                  : <Pause size={16} color={colors.ink} strokeWidth={2.6} />}
              </Pressable>
            )}
            {items.map((item, index) => (
              <Pressable
                key={item.publicId}
                onPress={() => {
                  if (index !== activeIndex) triggerHaptic("selection");
                  setPausedUntil(Date.now() + 8000);
                  select(index);
                }}
                hitSlop={{ top: 4, bottom: 4 }}
                className="h-9 justify-center px-1"
                accessibilityRole="button"
                accessibilityLabel={`Show ${item.name}. Slide ${index + 1} of ${items.length}`}
                accessibilityState={{ selected: index === activeIndex }}
              >
                {index === activeIndex ? <ActiveCarouselDot progress={progress} /> : (
                  <View className="aspect-square rounded-full bg-foreground/40" style={{ width: dotSize(index - activeIndex) }} />
                )}
              </Pressable>
            ))}
          </View>
        )}
      </View>
    </View>
  );
}
