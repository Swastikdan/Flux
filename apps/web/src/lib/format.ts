/// Display formatting shared by every screen: initials, durations, sizes,
/// percentages and timestamps.

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** First visible character of a name. Emoji and combining marks stay whole. */
export function firstInitial(name: string | null | undefined): string {
  const [first] = graphemes.segment(name?.trim() ?? "");
  return first ? first.segment.toLocaleUpperCase() : "?";
}

/** Runtime in minutes as "45 min", "1h 58m" or "2d 3h". */
export function formatRuntime(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60);
  if (hours < 24) return total % 60 ? `${hours}h ${total % 60}m` : `${hours}h`;
  return hours % 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : `${Math.floor(hours / 24)}d`;
}

/** Playback position in seconds as "4:05" or "1:02:03". */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

const BYTE_UNITS = ["KB", "MB", "GB", "TB", "PB"];

/** Size in the largest unit that keeps the number at 1 or above. */
export function formatBytes(bytes: number): string {
  let value = Math.max(0, bytes) / 1024;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toLocaleString(undefined, { maximumFractionDigits: Math.min(unit, 2) })} ${BYTE_UNITS[unit]}`;
}

export function clampPercent(percent: number): number {
  return Math.min(100, Math.max(0, Math.round(percent)));
}

/** Anything older is an unset clock or a zero timestamp. */
const EARLIEST = Date.UTC(1980, 0, 1);

/** SQLite timestamps are UTC without a timezone suffix. Null when unusable. */
function parseTimestamp(value: string | null | undefined): Date | null {
  if (!value) return null;
  const sqlite = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)?$/.test(value);
  const date = new Date(sqlite ? `${value.replace(" ", "T")}Z` : value);
  return date.getTime() >= EARLIEST ? date : null;
}

function yearUnlessCurrent(date: Date): "numeric" | undefined {
  return date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
}

/** "Jan 4, 10:42 PM", with the year when it is not this one. */
export function formatTimestamp(
  value: string | null | undefined,
  options?: Intl.DateTimeFormatOptions,
): string | null {
  const date = parseTimestamp(value);
  return (
    date?.toLocaleString(undefined, {
      year: yearUnlessCurrent(date),
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      ...options,
    }) ?? null
  );
}

/** "just now", "5m ago", "3d ago", then the date. A clock slightly ahead of
 * this one counts as now; anything further ahead shows its date. */
export function formatRelativeTime(value: string | null | undefined): string | null {
  const date = parseTimestamp(value);
  if (!date) return null;
  const minutes = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (minutes >= -60 && minutes < 1) return "just now";
  if (minutes > 0) {
    if (minutes < 60) return `${minutes}m ago`;
    if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
    if (minutes < 7 * 24 * 60) return `${Math.floor(minutes / (24 * 60))}d ago`;
  }
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: yearUnlessCurrent(date),
  });
}
