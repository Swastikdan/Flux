import type { TitleSearchResult } from "@/core/client/client-provider";
import { useClient } from "@/core/client/client-provider";
import { useEffect,useState } from "react";
import {
Pressable,
ScrollView,
Text,
TextInput,
View,
} from "react-native";
import type { ItemCard } from "@flux/api-client/types";
import { useOnline } from "@/shared/hooks/use-online";
import { cn } from "@/shared/lib/cn";
import { useColors } from "@/shared/theme";
import { Notice } from "@/shared/ui/notice";
import { ReportAction } from "@/features/library-report/components/report-action";
import { PosterImage } from "@/shared/ui/poster-image";

export function IdentifyTitle({
  item,
  close,
}: {
  item: ItemCard;
  close: () => void;
}) {
  const colors = useColors();
  const online = useOnline();
  const { api, runtime } = useClient();
  const record = api.titleFile(item.id)!;
  const [kind, setKind] = useState<"movies" | "tv">(
    item.kind === "series" || item.kind === "episode" ? "tv" : "movies",
  );
  const [query, setQuery] = useState(
    item.kind === "episode" ? item.parentTitle || item.name : item.name,
  );
  const [season, setSeason] = useState(String(record.seasonNumber ?? 1));
  const [episode, setEpisode] = useState(
    String(record.episodeNumber ?? 1),
  );
  const [results, setResults] = useState<TitleSearchResult[]>([]);
  const [loading, setLoading] = useState(Boolean(online && query.trim()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const queryKey = `${kind}:${online}:${query}`;
  const [previousQueryKey, setPreviousQueryKey] = useState(queryKey);
  if (previousQueryKey !== queryKey) {
    setPreviousQueryKey(queryKey);
    setResults([]);
    setError("");
    setLoading(Boolean(online && query.trim()));
  }
  useEffect(() => {
    let live = true;
    if (!online || !query.trim()) {
      return;
    }
    const timer = setTimeout(
      () =>
        void runtime.searchTitles(query.trim(), kind)
          .then((rows) => {
            if (live) setResults(rows);
          })
          .catch((e) => {
            if (live) setError(String(e));
          })
          .finally(() => {
            if (live) setLoading(false);
          }),
      350,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [runtime, query, kind, online]);
  async function choose(result?: TitleSearchResult) {
    if (result && !online) return;
    setBusy(true);
    setError("");
    try {
      if (
        kind === "tv" &&
        (!/^\d+$/.test(season) || !/^[1-9]\d*$/.test(episode))
      )
        throw new Error(
          "Enter a season number (0 for specials) and an episode number.",
        );
      await api.identify(item.id, {
        kind,
        title: result?.title || result?.name || query,
        tmdbId: result?.id,
        season: Number(season),
        episode: Number(episode),
      });
      close();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: 40 }}
     showsVerticalScrollIndicator={false}>
      <Text className="text-[28px] font-archivo-bold text-foreground tracking-[-0.6px]">
        Identify title
      </Text>
      <Text className="text-[14px] leading-[21px] font-archivo-regular text-muted">
        Search by title, then choose the correct result. Change the type if this
        video was classified incorrectly.
      </Text>
      <View className="flex-row gap-2">
        {(["movies", "tv"] as const).map((k) => (
          <Pressable
            key={k}
            disabled={busy}
            onPress={() => setKind(k)}
            className={cn(
              "rounded-full border px-4 py-2.5",
              kind === k
                ? "border-accent bg-accent/20"
                : "border-border bg-surface",
            )}
          >
            <Text className="text-[13px] font-archivo-medium text-foreground">
              {k === "movies" ? "Movie" : "TV show"}
            </Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        value={query}
        onChangeText={setQuery}
        editable={!busy}
        placeholder="Movie or show title"
        placeholderTextColor={colors.quiet}
        accessibilityLabel="Title to identify"
        className="rounded-[10px] border border-border bg-surface p-3.5 text-[16px] font-archivo-regular text-foreground"
      />
      {kind === "tv" && item.kind !== "series" && (
        <View className="flex-row gap-3">
          <View className="flex-1 gap-1.5">
            <Text className="text-[12px] leading-[18px] font-archivo-regular text-muted">
              Season
            </Text>
            <TextInput
              value={season}
              onChangeText={setSeason}
              keyboardType="number-pad"
              accessibilityLabel="Season number"
              className="rounded-[10px] border border-border bg-surface p-3.5 text-[16px] font-archivo-regular text-foreground"
            />
          </View>
          <View className="flex-1 gap-1.5">
            <Text className="text-[12px] leading-[18px] font-archivo-regular text-muted">
              Episode
            </Text>
            <TextInput
              value={episode}
              onChangeText={setEpisode}
              keyboardType="number-pad"
              accessibilityLabel="Episode number"
              className="rounded-[10px] border border-border bg-surface p-3.5 text-[16px] font-archivo-regular text-foreground"
            />
          </View>
        </View>
      )}
      {!!error && <Notice message={error} />}
      {busy ? (
        <Text className="text-[14px] leading-[21px] font-archivo-regular text-muted">
          Saving title and downloading artwork…
        </Text>
      ) : (
        <>
          <ReportAction
            label="Save title without choosing a match"
            subtle
            disabled={!query.trim()}
            onPress={() => void choose()}
          />
          <Text className="text-[12px] leading-[18px] font-archivo-regular text-muted">
            {loading
              ? "Searching TMDB…"
              : results.length
                ? "Choose the matching title"
                : "No matches. Try another title."}
          </Text>
          {results.slice(0, 15).map((result) => (
            <Pressable
              key={result.id}
              disabled={!online}
              onPress={() => void choose(result)}
              className="flex-row items-center gap-3.5 rounded-[12px] bg-surface p-3.5"
            >
              {!!result.poster_path && (
                <View className="h-[90px] w-[60px] overflow-hidden rounded-[6px] bg-surface-secondary">
                  <PosterImage
                    source={{ uri: `https://image.tmdb.org/t/p/w185${result.poster_path}` }}
                  />
                </View>
              )}
              <View className="flex-1 gap-[5px]">
                <Text className="text-[16px] font-archivo-bold text-foreground">
                  {result.title || result.name}
                </Text>
                <Text className="text-[12px] leading-[18px] font-archivo-regular text-muted">
                  {(result.release_date || result.first_air_date || "").slice(
                    0,
                    4,
                  )}
                </Text>
                <Text
                  className="text-[12px] leading-[18px] font-archivo-regular text-muted"
                  numberOfLines={3}
                >
                  {result.overview}
                </Text>
              </View>
            </Pressable>
          ))}
        </>
      )}
    </ScrollView>
  );
}
