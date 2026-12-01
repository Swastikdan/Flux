/**
 * Episode list page of the player drawer: jumps to the playing episode and
 * lets the viewer switch episodes or toggle their watched state in place.
 */
import { useClient } from "@/core/client/client-provider";
import type { ItemCard, Playability } from "@/core/library/catalog-api";
import { cn } from "@/shared/lib/cn";
import { timeLabel, useColors } from "@/shared/theme";
import { Eye, Film } from "@/shared/ui/icons";
import { PosterImage } from "@/shared/ui/poster-image";
import { FlatList, Pressable, Text, View } from "react-native";

// Fixed row height lets the episode list jump straight to the playing title
// without measuring or rendering every cell.
const EPISODE_ROW_HEIGHT = 74;

function isCurrentEpisode(ep: ItemCard, manifest: Playability) {
  return (
    ep.fileId === manifest.fileId ||
    ep.id === manifest.itemId ||
    (ep.seasonNumber === manifest.seasonNumber &&
      ep.episodeNumber === manifest.episodeNumber)
  );
}

export function PlayerDrawerEpisodes({
  episodes,
  manifest,
  bottomInset,
  watchedOverride,
  onToggleWatched,
  onPlay,
}: {
  episodes: ItemCard[];
  manifest: Playability;
  bottomInset: number;
  /** Optimistic watched state keyed by item id, owned by the drawer. */
  watchedOverride: Record<number, boolean>;
  onToggleWatched: (ep: ItemCard) => void;
  onPlay: (fileId: number) => void;
}) {
  const colors = useColors();
  const { api, progress } = useClient();
  const initialEpisodeIndex = Math.min(
    Math.max(
      0,
      episodes.findIndex((ep) => isCurrentEpisode(ep, manifest)),
    ),
    Math.max(0, episodes.length - 1),
  );
  return (
    <FlatList
      className="flex-1"
      data={episodes}
      keyExtractor={(ep, idx) =>
        String(ep.id || `${ep.seasonNumber}-${ep.episodeNumber}-${idx}`)
      }
      getItemLayout={(_, index) => ({
        length: EPISODE_ROW_HEIGHT,
        offset: EPISODE_ROW_HEIGHT * index,
        index,
      })}
      initialScrollIndex={episodes.length ? initialEpisodeIndex : undefined}
      contentContainerStyle={{
        paddingBottom: Math.max(bottomInset, 24),
      }}
      showsVerticalScrollIndicator
      renderItem={({ item: ep, index: idx }) => {
        const isCurrent = isCurrentEpisode(ep, manifest);
        const isEpWatched =
          watchedOverride[ep.id] ??
          (progress.latest(ep.id)?.played || Boolean(ep.watch?.played));
        const epLabel =
          ep.seasonNumber != null && ep.episodeNumber != null
            ? `S${ep.seasonNumber} · E${ep.episodeNumber}`
            : `Episode ${ep.episodeNumber ?? idx + 1}`;
        return (
          <Pressable
            onPress={() => {
              if (ep.fileId) onPlay(ep.fileId);
            }}
            style={{ height: EPISODE_ROW_HEIGHT }}
            className={cn(
              "flex-row items-center px-5 py-3 border-b-[0.33px] border-border active:opacity-[0.75]",
              isCurrent && "bg-foreground/[0.08] border-l-[3px] border-l-white",
            )}
            accessibilityRole="button"
            accessibilityLabel={`${epLabel}, ${ep.name}${isCurrent ? ", currently playing" : ""}`}
          >
            <View className="mr-3 h-[50px] w-[88px] overflow-hidden rounded-[6px] bg-foreground/[0.06]">
              {ep.still || ep.backdrop || ep.poster ? (
                <PosterImage
                  source={api.image(ep.still || ep.backdrop || ep.poster)}
                  style={{ width: 88, height: 50, borderRadius: 6 }}
                />
              ) : (
                <View className="h-[50px] w-[88px] items-center justify-center bg-foreground/[0.05]">
                  <Film size={18} color={colors.muted} />
                </View>
              )}
            </View>
            <View className="flex-1 gap-[3px]">
              <View className="flex-row items-center gap-2">
                <Text
                  className={cn(
                    "text-[12px] font-bold tracking-[0.5px]",
                    isCurrent ? "text-foreground" : "text-foreground/60",
                  )}
                >
                  {epLabel}
                </Text>
                {isCurrent && (
                  <View className="bg-foreground rounded-[4px] px-1.5 py-0.5">
                    <Text className="text-background text-[9px] font-archivo-bold tracking-[0.5px]">
                      NOW PLAYING
                    </Text>
                  </View>
                )}
              </View>
              <Text
                className={cn(
                  "text-[14px]",
                  isCurrent
                    ? "text-foreground font-bold"
                    : "text-foreground/90 font-semibold",
                )}
                numberOfLines={1}
              >
                {ep.name || `Episode ${ep.episodeNumber ?? idx + 1}`}
              </Text>
              {ep.watch?.duration ? (
                <Text className="text-foreground/40 text-[12px]">
                  {timeLabel(ep.watch.duration)}
                </Text>
              ) : null}
            </View>
            <Pressable
              onPress={() => onToggleWatched(ep)}
              hitSlop={10}
              className="ml-2 h-12 w-12 rounded-full items-center justify-center active:opacity-60 bg-foreground/[0.08]"
              accessibilityRole="button"
              accessibilityState={{ selected: isEpWatched }}
              accessibilityLabel={isEpWatched ? "Mark unwatched" : "Mark watched"}
            >
              <Eye
                strokeWidth={2.5}
                size={16}
                color={isEpWatched ? colors.brand : colors.muted}
              />
            </Pressable>
          </Pressable>
        );
      }}
    />
  );
}
