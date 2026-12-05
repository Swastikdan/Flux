/**
 * Landscape side drawer for the player: hosts the episode list and the player
 * settings page, sliding in from the right with a dimmed backdrop.
 */
import { triggerHaptic } from "@/shared/lib/haptics";
import { useColors, easings } from "@/shared/theme";
import { X } from "@/shared/ui/icons";
import React, { useCallback, useEffect, useState } from "react";
import { Animated, Modal, Pressable, ScrollView, Text, View } from "react-native";
import type { EdgeInsets } from "react-native-safe-area-context";
import { useReducedMotion } from "@/shared/hooks/use-reduced-motion";
import type { PlayerMenu } from "@/features/player/hooks/use-player-controls";
import { useClient } from "@/core/client/client-provider";
import type { ItemCard, Playability } from "@/core/library/catalog-api";
import { PlayerDrawerEpisodes } from "@/features/player/components/player-drawer-episodes";
import { PlayerDrawerSettings, type PlayerDrawerSettingsProps } from "@/features/player/components/player-drawer-settings";

interface PlayerDrawerProps extends PlayerDrawerSettingsProps {
  menu: PlayerMenu;
  setMenu: React.Dispatch<React.SetStateAction<PlayerMenu>>;
  sortedEpisodes: ItemCard[];
  reveal: () => void;
  insets: EdgeInsets;
  manifest: Playability;
  next: (id: number) => void;
}

export function PlayerDrawer({
  menu,
  setMenu,
  sortedEpisodes,
  reveal,
  insets,
  manifest,
  next,
  subtitles,
  setPlaybackRate,
  sleep,
  extraActions,
  quality,
}: PlayerDrawerProps) {
  const colors = useColors();
  const close = () => {
    triggerHaptic("light");
    setMenu(null);
    reveal();
  };
  const { api, progress } = useClient();
  const reduceMotion = useReducedMotion();
  const [renderedMenu, setRenderedMenu] = useState(menu);
  const [previousMenu, setPreviousMenu] = useState(menu);
  if (menu !== previousMenu) {
    setPreviousMenu(menu);
    if (menu != null) setRenderedMenu(menu);
  }
  const [drawerAnim] = React.useState(() => new Animated.Value(560));
  useEffect(() => {
    drawerAnim.stopAnimation();
    if (menu != null) {
      if (reduceMotion) {
        Animated.timing(drawerAnim, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }).start();
      } else {
        Animated.spring(drawerAnim, {
          toValue: 0,
          useNativeDriver: true,
          damping: 32,
          stiffness: 320,
          mass: 1,
        }).start();
      }
    } else {
      Animated.timing(drawerAnim, {
        toValue: 560,
        duration: reduceMotion ? 0 : 180,
        easing: easings.out,
        useNativeDriver: true,
      }).start(({ finished }) => { if (finished) setRenderedMenu(null); });
    }
    return () => drawerAnim.stopAnimation();
  }, [menu, reduceMotion, drawerAnim]);
  const [drawerWatchedOverride, setDrawerWatchedOverride] = useState<
    Record<number, boolean>
  >({});
  const toggleDrawerEpWatched = useCallback(
    async (ep: ItemCard) => {
      triggerHaptic("selection");
      const isPlayed =
        drawerWatchedOverride[ep.id] ??
        (progress.latest(ep.id)?.played || Boolean(ep.watch?.played));
      const nextPlayed = !isPlayed;
      setDrawerWatchedOverride((prev) => ({ ...prev, [ep.id]: nextPlayed }));
      try {
        if (nextPlayed) {
          const dur = ep.runtime ? ep.runtime * 60 : ep.watch?.duration || 3600;
          await progress.record({
            itemId: ep.id,
            position: dur,
            duration: dur,
            played: true,
            updatedAt: Date.now(),
          });
        } else {
          await progress.forget(ep.id);
        }
        await api.watched(ep.id, nextPlayed);
      } catch {}
    },
    [api, progress, drawerWatchedOverride],
  );
  return (
    <Modal
      visible={renderedMenu != null}
      transparent
      animationType="none"
      onRequestClose={close}
      supportedOrientations={["landscape"]}
    >
      <View className="flex-1 flex-row justify-end">
        <Animated.View
          pointerEvents="none"
          className="absolute inset-0 bg-black"
          style={{
            // Follow the panel in both directions instead of dropping the
            // entire dimming layer only after the exit completes.
            opacity: drawerAnim.interpolate({
              inputRange: [0, 560],
              outputRange: [0.6, 0],
              extrapolate: "clamp",
            }),
          }}
        />
        <Pressable
          className="absolute inset-0"
          focusable={false}
          onPress={close}
        />
        <Animated.View
          className="h-full w-[46%] min-w-[380px] max-w-[560px] border-l border-foreground/10 bg-overlay"
          style={{
            transform: [{ translateX: drawerAnim }],
            shadowColor: "#000",
            shadowOpacity: 0.5,
            shadowRadius: 20,
            elevation: 20,
          }}
        >
          <View className="flex-1">
            <View className="flex-row items-center justify-between border-b-[0.33px] border-border px-5 py-3.5">
              <Text className="text-foreground text-[17px] font-bold">
                {renderedMenu === "quality"
                  ? "Video quality"
                  : renderedMenu === "episodes"
                    ? `Episodes (${sortedEpisodes.length})`
                    : "Player settings"}
              </Text>
              <Pressable
                focusable={true}
                onPress={close}
                hitSlop={8}
                className="h-12 w-12 rounded-full bg-foreground/[0.12] items-center justify-center active:opacity-70"
                accessibilityRole="button"
                accessibilityLabel="Close menu"
              >
                <X strokeWidth={2.2} size={18} color={colors.ink} />
              </Pressable>
            </View>
            {renderedMenu === "episodes" && (
              <PlayerDrawerEpisodes
                episodes={sortedEpisodes}
                manifest={manifest}
                bottomInset={insets.bottom}
                watchedOverride={drawerWatchedOverride}
                onToggleWatched={(ep) => void toggleDrawerEpWatched(ep)}
                onPlay={(fileId) => {
                  setMenu(null);
                  next(fileId);
                }}
              />
            )}

            {renderedMenu !== "episodes" && (
              <ScrollView
                contentContainerStyle={{
                  paddingBottom: Math.max(insets.bottom, 20),
                }}
                showsVerticalScrollIndicator={false}
              >
                {renderedMenu === "settings" && (
                  <PlayerDrawerSettings
                    quality={quality}
                    subtitles={subtitles}
                    setPlaybackRate={setPlaybackRate}
                    sleep={sleep}
                    extraActions={extraActions}
                    close={close}
                  />
                )}
                {renderedMenu === "quality" && (
                  <Text className="text-foreground/50 text-[14px] px-5 py-5">
                    Original file quality. No video conversion.
                  </Text>
                )}
              </ScrollView>
            )}
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}
