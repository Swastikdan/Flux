/// Vidy embed URL for a TMDB title, matching the mobile and TV online players.
export function vidyEmbedUrl(input: {
  kind: "movie" | "tv";
  tmdbId: number;
  season?: number | null;
  episode?: number | null;
}): string {
  const positive = (n: number | null | undefined) =>
    n && Number.isSafeInteger(n) && n > 0 ? n : 1;
  const path =
    input.kind === "tv"
      ? `/tv/${input.tmdbId}/${positive(input.season)}/${positive(input.episode)}`
      : `/movie/${input.tmdbId}`;
  const query = new URLSearchParams({ autoplay: "true", color: "DC2626" });
  if (input.kind === "tv") {
    query.set("nextEpisode", "true");
    query.set("episodeSelector", "true");
  }
  return `https://www.vidy.st${path}?${query}`;
}
