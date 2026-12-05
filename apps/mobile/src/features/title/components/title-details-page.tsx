/**
 * The "Details" tab of a title page: tagline, a facts table (runtime, seasons,
 * genres, rating, audio), file quality chips and the cast row.
 */
import { Text, View } from "react-native";
import type { LocalCatalog, TitleDetail } from "@/core/library/catalog-api";
import { cn } from "@/shared/lib/cn";
import { CastRowSkeleton } from "@/shared/ui/skeleton";
import { CastRow } from "@/features/title/components/cast-row";
import { TitleRating } from "@/features/title/components/title-facts";

/** Rating on the 0–10 scale, preferring the card over the metadata. */
export function titleRating(detail: TitleDetail) {
  return detail.item.rating ?? detail.metadata?.rating ?? null;
}

export function TitleDetailsPage({
  detail,
  api,
  seasonCount,
  remoteLoading,
  loadImages,
  onSelectPerson,
}: {
  detail: TitleDetail;
  api: LocalCatalog;
  /** Seasons to list, or 0 to hide the row (movies). */
  seasonCount: number;
  remoteLoading: boolean;
  /** Decode cast photos only while this page is visible. */
  loadImages: boolean;
  onSelectPerson: (name: string) => void;
}) {
  const item = detail.item;
  const runtime = item.runtime ?? detail.metadata?.runtime ?? null;
  const genres = detail.metadata?.genres?.length
    ? detail.metadata.genres
    : item.genres;
  const rating = titleRating(detail);
  const audioLanguages = Array.from(
    new Set(
      (detail.file?.audio ?? [])
        .map((track) => track.language)
        .filter(Boolean),
    ),
  );
  const detailRows = [
    runtime
      ? {
          label: "Runtime",
          value:
            runtime >= 60
              ? `${Math.floor(runtime / 60)}h ${runtime % 60}m`
              : `${runtime} min`,
        }
      : null,
    seasonCount
      ? { label: "Seasons", value: String(seasonCount) }
      : null,
    genres.length ? { label: "Genres", value: genres.join(", ") } : null,
    rating != null
      ? { label: "Rating", value: `${(rating / 2).toFixed(1)} / 5` }
      : null,
    audioLanguages.length
      ? { label: "Audio", value: audioLanguages.join(", ") }
      : null,
  ].filter((row): row is { label: string; value: string } => Boolean(row));
  const fileFacts = detail.file
    ? [
        detail.file.height
          ? `${detail.file.height >= 2160 ? "4K" : detail.file.height >= 720 ? "HD" : "SD"} · ${detail.file.height}p`
          : null,
        detail.file.videoCodec?.toUpperCase() ?? null,
        detail.file.hdr,
      ].filter((fact): fact is string => Boolean(fact))
    : [];

  return (
    <View className="gap-[18px] pt-1">
      {detail.metadata?.tagline ? (
        <Text className="font-archivo-medium text-[15px] italic leading-[22px] text-foreground/70">
          “{detail.metadata.tagline}”
        </Text>
      ) : null}

      {detailRows.length > 0 && (
        <View className="overflow-hidden rounded-[18px] bg-surface">
          {detailRows.map((row, index) => (
            <View key={row.label} className={cn("flex-row items-start gap-3 px-4 py-3.5",
              index > 0 && "border-t border-border")}>
              <Text className="w-[76px] pt-[2px] font-archivo-medium text-[13px] text-muted">
                {row.label}
              </Text>
              <View className="flex-1 flex-row flex-wrap items-center gap-x-2 gap-y-1.5">
                {row.label === "Rating" ? <TitleRating rating={rating} /> : null}
                <Text className="shrink font-archivo-bold text-[15px] leading-[21px] text-foreground">
                  {row.value}
                </Text>
              </View>
            </View>
          ))}
        </View>
      )}

      {fileFacts.length > 0 && (
        <View className="flex-row flex-wrap gap-2">
          {fileFacts.map((fact) => (
            <Text
              key={fact}
              className="rounded-lg bg-accent/15 px-2.5 py-1.5 font-archivo-medium text-[12px] tracking-[0.3px] text-accent"
            >
              {fact}
            </Text>
          ))}
        </View>
      )}

      {remoteLoading && !detail.cast.length ? (
        <CastRowSkeleton />
      ) : (
        <CastRow
          people={detail.cast ?? []}
          api={api}
          canOpen={() => true}
          loadImages={loadImages}
          onSelect={onSelectPerson}
        />
      )}
    </View>
  );
}
