const KEY = "flux:playback-preferences:v1";

export type PlaybackPreferences = {
  autoSubtitles: boolean;
  subtitleLanguage: string;
  /** Last picked server quality: `"original"` or a tier height such as `"720"`. */
  quality: string;
};

const DEFAULTS: PlaybackPreferences = { autoSubtitles: true, subtitleLanguage: "en", quality: "original" };

export function getPlaybackPreferences(): PlaybackPreferences {
  if (typeof localStorage === "undefined") return DEFAULTS;
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<PlaybackPreferences>;
    return {
      autoSubtitles: typeof value.autoSubtitles === "boolean" ? value.autoSubtitles : DEFAULTS.autoSubtitles,
      subtitleLanguage: typeof value.subtitleLanguage === "string" ? value.subtitleLanguage : DEFAULTS.subtitleLanguage,
      quality: typeof value.quality === "string" && /^(original|\d{3,4})$/.test(value.quality) ? value.quality : DEFAULTS.quality,
    };
  } catch {
    return DEFAULTS;
  }
}

export function savePlaybackPreferences(patch: Partial<PlaybackPreferences>): PlaybackPreferences {
  const next = { ...getPlaybackPreferences(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}
