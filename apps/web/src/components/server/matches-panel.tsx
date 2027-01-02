/// Matches tab of the server settings: the metadata review queue and the
/// inline TMDB search used to fix a wrong or missing match.
import { useState, useEffect, useRef } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SquareArrowUpRight as ExternalLink, Film, Check } from "@keyline-icons/react";
import { api, type ReviewEntry } from "@/client";
import { queries } from "@/queries";
import { Button, Input, Modal, SearchField } from "@heroui/react";
import { cx } from "@/lib/cx";
import { cleanSearchTitle, extractYear } from "@/components/fix-match-modal";
import { PageLoader } from "@/components/page-loader";
import { SettingsCard, SettingsEmpty, SettingsNote } from "@/components/settings/section";
import { LoadingImage } from "@/components/loading-image";
import { useDebounce } from "@/lib/use-debounce";

const ERROR_TEXT = "text-danger-soft-foreground";

type ReviewFilter = "attention" | "all" | "matched" | "review" | "unmatched";

const REVIEW_FILTERS: Array<{ key: ReviewFilter; label: string }> = [
  { key: "all", label: "All titles" },
  { key: "attention", label: "Needs attention" },
  { key: "matched", label: "Matched" },
];

export function MatchesPanel() {
  const [filter, setFilter] = useState<ReviewFilter>("all");
  const [query, setQuery] = useState("");
  const debounced = useDebounce(query, 300);
  const { data, isLoading, isFetching, isError } = useQuery(
    queries.review({ status: filter, q: debounced || undefined }),
  );
  const [open, setOpen] = useState<ReviewEntry | null>(null);

  const items = data?.items ?? [];
  const counts = data?.counts;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div
          className="inline-flex w-fit items-center gap-1 rounded-full bg-surface p-1"
          role="group"
          aria-label="Match filter"
        >
          {REVIEW_FILTERS.map((f) => {
            const selected = filter === f.key;
            const count = counts
              ? f.key === "attention"
                ? counts.attention
                : f.key === "matched"
                  ? counts.matched
                  : counts.all
              : null;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                aria-pressed={selected}
                className={cx(
                  "inline-flex h-8 items-center gap-2 rounded-full px-3.5 text-[13px] font-semibold outline-offset-2 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-focus",
                  selected ? "bg-foreground text-background" : "text-muted hover:text-foreground",
                )}
              >
                {f.label}
                {count != null && (
                  <span
                    className={cx(
                      "text-[12px] tabular-nums",
                      selected ? "text-background/70" : "text-muted",
                    )}
                  >
                    {count.toLocaleString()}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <SearchField
          value={query}
          onChange={setQuery}
          aria-label="Search titles and file names"
          className="w-full md:w-80"
        >
          <SearchField.Group>
            <SearchField.SearchIcon />
            <SearchField.Input placeholder="Search title or file name…" />
            <SearchField.ClearButton aria-label="Clear search" />
          </SearchField.Group>
        </SearchField>
      </div>

      {counts && filter === "all" && !debounced && counts.all > items.length && (
        <SettingsNote>
          Showing the first {items.length.toLocaleString()} of {counts.all.toLocaleString()}. Search
          to narrow the list.
        </SettingsNote>
      )}

      {isLoading && !data && <PageLoader />}
      {isError && (
        <SettingsNote tone="danger">
          Could not load matches. Admin tools only work on the server machine.
        </SettingsNote>
      )}
      {!isLoading && !isError && (
        <SettingsCard className={cx("transition-opacity duration-150", isFetching && "opacity-70")}>
          {items.map((entry) => (
            <div key={entry.id} className="flex items-center gap-4 px-5 py-3">
              <div className="relative h-[60px] w-10 shrink-0 overflow-hidden rounded-lg bg-surface-secondary">
                <LoadingImage
                  src={entry.poster}
                  alt=""
                  className="h-full w-full object-cover"
                  loading="lazy"
                  fallback={
                    <div className="flex h-full w-full items-center justify-center text-muted">
                      <Film size={16} aria-hidden />
                    </div>
                  }
                />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <p
                    title={entry.name}
                    className="truncate text-[13px] font-semibold text-foreground"
                  >
                    {entry.name}
                  </p>
                  {entry.year && <span className="text-[12px] text-muted">{entry.year}</span>}
                  <MatchBadge status={entry.matchStatus} />
                </div>
                <p
                  className="mt-0.5 truncate text-[12px] text-muted"
                  title={entry.fileName ?? entry.reason ?? undefined}
                >
                  {entry.fileName ?? entry.reason ?? `${entry.matchStatus} match`}
                </p>
                {entry.matchStatus === "matched" &&
                  (entry.matchedBy || entry.score != null || entry.tmdbId) && (
                    <p className="mt-0.5 truncate text-[12px] text-muted">
                      {[
                        entry.matchedBy ? `Matched by ${entry.matchedBy}` : null,
                        entry.score != null ? `${Math.round(entry.score * 100)}% confidence` : null,
                        entry.tmdbId ? `TMDB ${entry.tmdbId}` : null,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </p>
                  )}
              </div>

              <Button
                size="sm"
                variant="secondary"
                onPress={() => setOpen(entry)}
                className="shrink-0"
              >
                {entry.matchStatus === "matched" ? "Change match" : "Fix match"}
              </Button>
            </div>
          ))}
          {items.length === 0 && (
            <SettingsEmpty>
              {debounced
                ? `No titles match “${debounced}”.`
                : filter === "attention"
                  ? "Nothing needs attention."
                  : "No titles here yet."}
            </SettingsEmpty>
          )}
        </SettingsCard>
      )}

      <Modal isOpen={!!open} onOpenChange={(isOpen) => !isOpen && setOpen(null)}>
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog className="w-[min(94vw,640px)]">
              <Modal.Header>
                <Modal.Heading>Match {open?.name}</Modal.Heading>
              </Modal.Header>
              <Modal.Body>
                {open && <FixMatch entry={open} onDone={() => setOpen(null)} />}
              </Modal.Body>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </div>
  );
}

function MatchBadge({ status }: { status: string }) {
  const style =
    status === "matched"
      ? "text-success-soft-foreground"
      : status === "review"
        ? "text-warning-soft-foreground"
        : "text-muted";
  const label =
    status === "matched" ? "Matched" : status === "review" ? "Needs review" : "Unmatched";
  return <span className={cx("text-[11px] font-medium", style)}>{label}</span>;
}

const MATCH_ROW =
  "group flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-surface-secondary focus-visible:bg-surface-secondary focus-visible:outline-none disabled:opacity-50";

/** "Show - S01E03.mkv" style names: an episode, whatever library it sits in. */
const EPISODE_FILE = /\bS\d{1,2}[ ._-]?E\d{1,3}\b/i;

function FixMatch({ entry, onDone }: { entry: ReviewEntry; onDone: () => void }) {
  const queryClient = useQueryClient();
  const type: "movie" | "tv" = entry.kind === "movie" ? "movie" : "tv";
  const searchSource = entry.originalName ?? entry.fileName ?? entry.name;
  const [query, setQuery] = useState(() => cleanSearchTitle(searchSource) || entry.name);
  const [year, setYear] = useState(
    () => extractYear(searchSource) || (entry.year ? String(entry.year) : ""),
  );
  const search = useMutation({
    mutationFn: (text: string) => api.matchSearch(type, text, year ? Number(year) : undefined),
  });
  const apply = useMutation({
    mutationFn: (p: { tmdbId: number }) => api.applyMatch(entry.id, p.tmdbId, type),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["review"] }),
        queryClient.invalidateQueries({ queryKey: ["home"] }),
        queryClient.invalidateQueries({ queryKey: ["items"] }),
        queryClient.invalidateQueries({ queryKey: ["title", entry.id] }),
      ]);
      onDone();
    },
  });

  // Open with useful results already on screen. Search from the file name,
  // not the current (possibly wrong) matched title.
  const didSearch = useRef(false);
  useEffect(() => {
    if (didSearch.current || !query.trim()) return;
    didSearch.current = true;
    search.mutate(query.trim());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  return (
    <div className="mt-4 space-y-4">
      <div className="space-y-1 rounded-xl bg-surface-secondary px-3 py-2.5 text-xs text-muted">
        {entry.originalName && entry.originalName !== entry.fileName && (
          <p className="truncate" title={entry.originalName}>
            Library entry: <span className="text-foreground">{entry.originalName}</span>
          </p>
        )}
        {entry.fileName && (
          <p className="truncate" title={entry.fileName}>
            File: <span className="text-foreground">{entry.fileName}</span>
          </p>
        )}
        {type === "movie" && entry.fileName && EPISODE_FILE.test(entry.fileName) && (
          <p className="text-warning-soft-foreground">
            This looks like a TV episode. Move its folder to a TV library, then rescan.
          </p>
        )}
        {entry.matchStatus === "matched" && (
          <p>
            Currently matched to <span className="text-foreground">{entry.name}</span>
            {entry.tmdbId ? ` (TMDB ${entry.tmdbId})` : ""}. Choosing another result replaces it
            and prevents automatic rescans from changing it.
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <Link
            to="/title/$itemId"
            params={{ itemId: String(entry.id) }}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-muted hover:underline"
          >
            Open title page <ExternalLink size={12} aria-hidden />
          </Link>
          {entry.matchStatus === "matched" && entry.tmdbId != null && (
            <Button
              variant="secondary"
              size="sm"
              isDisabled={apply.isPending}
              onPress={() => apply.mutate({ tmdbId: entry.tmdbId! })}
            >
              <Check size={13} />
              Confirm match
            </Button>
          )}
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (query.trim()) search.mutate(query.trim());
        }}
        className="flex flex-wrap gap-2"
      >
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search TMDB title…"
          aria-label="TMDB search title"
          className="min-w-0 flex-1"
        />
        <Input
          value={year}
          onChange={(e) => setYear(e.target.value.replace(/\D/g, ""))}
          placeholder="Year"
          aria-label="Year"
          inputMode="numeric"
          className="w-20"
        />
        <Button variant="secondary" isDisabled={search.isPending || !query.trim()}>
          {search.isPending ? "Searching…" : "Search"}
        </Button>
      </form>

      {search.isError && <p className={`text-sm ${ERROR_TEXT}`}>{search.error.message}</p>}

      {search.data && (
        <div className="-mx-2 space-y-0.5">
          {search.data.results.map((r) => (
            <button
              key={r.tmdbId}
              type="button"
              onClick={() => apply.mutate({ tmdbId: r.tmdbId })}
              disabled={apply.isPending}
              className={MATCH_ROW}
            >
              <span className="relative h-[60px] w-10 shrink-0 overflow-hidden rounded-md bg-surface-secondary">
                {r.poster && (
                  <LoadingImage
                    src={r.poster}
                    alt=""
                    className="h-full w-full object-cover"
                    loading="lazy"
                  />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-foreground">
                  {r.title}
                  {r.year ? <span className="ml-1.5 font-normal text-muted">{r.year}</span> : null}
                </span>
                {r.overview && (
                  <span className="mt-0.5 line-clamp-2 text-xs text-muted">{r.overview}</span>
                )}
              </span>
              <span className="shrink-0 rounded-full bg-accent px-3 py-1 text-xs font-semibold text-accent-foreground">
                Use
              </span>
            </button>
          ))}
          {search.data.results.length === 0 && (
            <p className="text-sm text-muted">TMDB has nothing for that search.</p>
          )}
        </div>
      )}

      {!search.data && !search.isPending && entry.candidates.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-muted">Auto candidates</p>
          <div className="-mx-2 mt-2 space-y-0.5">
            {entry.candidates.map((c) => (
              <button
                key={c.tmdbId}
                type="button"
                onClick={() => apply.mutate({ tmdbId: c.tmdbId })}
                disabled={apply.isPending}
                className={MATCH_ROW}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-foreground">
                    {c.title}
                    {c.year ? (
                      <span className="ml-1.5 font-normal text-muted">{c.year}</span>
                    ) : null}
                  </span>
                  <span className="block truncate text-xs text-muted" title={c.reason}>
                    {c.reason}
                  </span>
                </span>
                <span className="shrink-0 text-xs tabular-nums text-muted">
                  {Math.round(c.score * 100)}%
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {apply.isError && <p className={`text-sm ${ERROR_TEXT}`}>{apply.error.message}</p>}
    </div>
  );
}
