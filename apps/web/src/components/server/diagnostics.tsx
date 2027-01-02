/// Diagnostics for the maintenance page: the collapsible live server log
/// and downloadable crash reports.
import { useState, useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { CircleCheck as CheckCircle2, Download, Copy, ChevronDown } from "@keyline-icons/react";
import { queries } from "@/queries";
import { Button, ListBox, SearchField, Select, Switch, buttonVariants } from "@heroui/react";
import { cx } from "@/lib/cx";
import { formatTimestamp } from "@/lib/format";
import { PageLoader } from "@/components/page-loader";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/settings/section";
import { useDebounce } from "@/lib/use-debounce";
import { getApiBase } from "@/server-config";

/// Logs are a debugging surface, not navigation. They live collapsed under
/// Settings → Advanced → Diagnostics, and the log query only runs while the
/// panel is open.
export function DiagnosticsLogs() {
  const [open, setOpen] = useState(false);
  return (
    <SettingsSection title="Server log">
      <details
        className="group overflow-hidden rounded-2xl bg-surface"
        onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}
      >
        <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
          <span className="text-[13px] font-medium text-foreground">Show live log</span>
          <ChevronDown
            size={16}
            className="shrink-0 text-muted transition-transform group-open:rotate-180"
          />
        </summary>
        <div className="border-t border-border/50 p-5">{open && <Logs />}</div>
      </details>
    </SettingsSection>
  );
}

const MAX_LOGS = 500;
const LOG_PAGE = 100;

type LogEntry = {
  raw: string;
  ts: string | null;
  datetime: string | null;
  level: string;
  component: string;
  message: string;
  context: unknown;
};

function parseLogLine(raw: string): LogEntry {
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    return {
      raw,
      ts: typeof value.ts === "string" ? value.ts : null,
      datetime: typeof value.datetime === "string" ? value.datetime : null,
      level: typeof value.level === "string" ? value.level : "info",
      component: typeof value.component === "string" ? value.component : "server",
      message: typeof value.message === "string" ? value.message : raw,
      context: value.context,
    };
  } catch {
    return {
      raw,
      ts: null,
      datetime: null,
      level: "info",
      component: "raw",
      message: raw,
      context: undefined,
    };
  }
}

const LOG_LEVELS = ["all", "debug", "info", "warn", "error"] as const;
type LogLevelFilter = (typeof LOG_LEVELS)[number];

const LEVEL_STYLE: Record<string, string> = {
  debug: "bg-surface-secondary text-muted border border-white/10",
  info: "bg-accent/15 text-muted border border-accent/25",
  warn: "bg-warning/15 text-warning border border-warning/25",
  error: "bg-danger/15 text-danger-soft-foreground border border-danger/25",
};

function logTime(entry: LogEntry): string {
  // New log lines include a pre-formatted local `datetime`; legacy/raw lines
  // only carry the ISO `ts`, which we parse into a readable string.
  if (entry.datetime) return entry.datetime;
  const ts = entry.ts;
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return (
    d.toLocaleDateString([], { year: "numeric", month: "2-digit", day: "2-digit" }) +
    " " +
    d.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    })
  );
}

function Logs() {
  const [filter, setFilter] = useState("");
  const [level, setLevel] = useState<LogLevelFilter>("all");
  const [component, setComponent] = useState("all");
  const [follow, setFollow] = useState(true);
  const [copied, setCopied] = useState(false);
  const [shown, setShown] = useState(LOG_PAGE);
  const debounced = useDebounce(filter, 300);
  const { data, isLoading, isFetching, isError } = useQuery(
    queries.logs({ search: debounced || undefined }),
  );
  const scrollRef = useRef<HTMLDivElement>(null);

  const allEntries = useMemo(() => (data ?? []).map(parseLogLine), [data]);
  const components = useMemo(
    () => Array.from(new Set(allEntries.map((e) => e.component))).sort(),
    [allEntries],
  );
  const levelCounts = useMemo(() => {
    const counts: Record<string, number> = { debug: 0, info: 0, warn: 0, error: 0 };
    for (const entry of allEntries) counts[entry.level] = (counts[entry.level] ?? 0) + 1;
    return counts;
  }, [allEntries]);
  const entries = useMemo(
    () =>
      allEntries.filter(
        (entry) =>
          (level === "all" || entry.level === level) &&
          (component === "all" || entry.component === component),
      ),
    [allEntries, level, component],
  );

  const visible = entries.slice(-shown);

  useEffect(() => {
    if (!follow) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries, follow]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(entries.map((e) => e.raw).join("\n"));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard permission denied */
    }
  };

  const download = () => {
    const blob = new Blob([entries.map((e) => e.raw).join("\n") + "\n"], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `flux-logs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <SearchField
            value={filter}
            onChange={setFilter}
            aria-label="Filter log lines"
            className="min-w-0 flex-1"
          >
            <SearchField.Group>
              <SearchField.SearchIcon />
              <SearchField.Input placeholder="Search log messages…" />
              <SearchField.ClearButton aria-label="Clear log filter" />
            </SearchField.Group>
          </SearchField>

          <div className="flex items-center gap-2 shrink-0">
            <Select
              aria-label="Filter by component"
              selectedKey={component}
              onSelectionChange={(key) => setComponent(String(key))}
              className="min-w-36"
            >
              <Select.Trigger className="h-9 text-xs">
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  <ListBox.Item id="all" textValue="All components">
                    All components
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                  {components.map((c) => (
                    <ListBox.Item key={c} id={c} textValue={c}>
                      {c}
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>

            <Button
              variant="secondary"
              onPress={() => void copy()}
              className="h-9 px-3 text-xs font-medium"
              aria-label="Copy filtered logs"
            >
              {copied ? (
                <CheckCircle2 size={13} className="text-success-soft-foreground" />
              ) : (
                <Copy size={13} />
              )}
              <span className="hidden min-[400px]:inline">{copied ? "Copied" : "Copy logs"}</span>
            </Button>

            <Button
              variant="secondary"
              onPress={download}
              isDisabled={entries.length === 0}
              className="h-9 px-3 text-xs font-medium"
              aria-label="Download full log file"
            >
              <Download size={13} />
              <span className="hidden min-[400px]:inline">Download logs</span>
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Filter by level"
          >
            {LOG_LEVELS.map((l) => (
              <Button
                key={l}
                type="button"
                onPress={() => setLevel(l)}
                aria-pressed={level === l}
                className={cx(
                  "inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-semibold tracking-[0.01em] transition-[background-color,color,transform] duration-150 active:scale-95",
                  level === l
                    ? "bg-foreground text-background"
                    : "bg-surface-secondary text-muted hover:text-foreground hover:bg-surface-tertiary",
                )}
              >
                <span>{l}</span>
                <span
                  className={cx(
                    "tabular-nums text-[10px] px-1 py-0.2 rounded-full font-bold",
                    level === l ? "bg-black/10 text-background" : "text-muted/70",
                  )}
                >
                  {(l === "all" ? allEntries.length : (levelCounts[l] ?? 0)).toLocaleString()}
                </span>
              </Button>
            ))}
          </div>

          <Switch size="sm" isSelected={follow} onChange={setFollow} className="w-auto shrink-0">
            <Switch.Content className="flex items-center gap-2.5">
              <span className="inline-flex items-center gap-2">
                <span
                  className={cx(
                    "h-2 w-2 rounded-full transition-colors",
                    follow ? "bg-success animate-pulse" : "bg-default",
                  )}
                />
                Follow newest
              </span>
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
            </Switch.Content>
          </Switch>
        </div>
      </div>

      <div className="flex items-center justify-between text-xs text-muted px-1">
        <span>
          Showing {visible.length.toLocaleString()} of {allEntries.length.toLocaleString()} lines
          (buffer {MAX_LOGS})
        </span>
        {isError && (
          <span className="text-danger-soft-foreground font-medium">Failed to read live logs</span>
        )}
      </div>

      <div className="rounded-2xl bg-surface-secondary font-mono overflow-hidden">
        <div className="hidden sm:grid grid-cols-[148px_58px_minmax(110px,160px)_1fr] gap-3 px-3.5 py-2.5 bg-surface-tertiary/40 text-[11px] font-semibold text-muted tracking-[0.01em]">
          <span>Time</span>
          <span>Level</span>
          <span>Component</span>
          <span>Message</span>
        </div>

        <div
          ref={scrollRef}
          className="min-h-[360px] max-h-[540px] overflow-auto"
          role="log"
          aria-live="off"
        >
          {isLoading && !data ? (
            <PageLoader label="Loading logs" className="min-h-[360px]" />
          ) : entries.length === 0 ? (
            <div className="p-8 text-center text-xs text-muted">
              {allEntries.length === 0
                ? "No server log messages recorded yet."
                : "No log messages match the active filters."}
            </div>
          ) : (
            <div className={cx("transition-opacity duration-150", isFetching && "opacity-70")}>
              {entries.length > visible.length && (
                <div className="p-2 text-center font-sans">
                  <Button
                    size="sm"
                    variant="ghost"
                    onPress={() => setShown((count) => count + LOG_PAGE)}
                  >
                    Show older
                  </Button>
                </div>
              )}
              {visible.map((entry, i) => (
                <LogRow key={`${entry.ts ?? "raw"}-${i}`} entry={entry} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function LogRow({ entry }: { entry: LogEntry }) {
  const [expanded, setExpanded] = useState(false);
  const hasContext = entry.context !== undefined && entry.context !== null;

  return (
    <div className="hover:bg-surface-tertiary/40 text-xs transition-colors">
      <div className="hidden sm:grid grid-cols-[148px_58px_minmax(110px,160px)_1fr] items-baseline gap-3 px-3.5 py-2 font-mono">
        <span className="text-[11px] tabular-nums text-muted shrink-0">{logTime(entry)}</span>
        <span
          className={cx(
            "rounded-full px-1.5 py-0.2 text-center text-[10px] font-bold tracking-[0.01em] shrink-0",
            LEVEL_STYLE[entry.level] ?? "bg-surface-secondary text-muted",
          )}
        >
          {entry.level}
        </span>
        <span
          className="truncate text-[11px] font-semibold text-muted shrink-0"
          title={entry.component}
        >
          {entry.component}
        </span>
        <div className="min-w-0 text-foreground leading-relaxed [overflow-wrap:anywhere]">
          <span>{entry.message}</span>
          {hasContext && (
            <Button
              type="button"
              onPress={() => setExpanded(!expanded)}
              className="ml-2 h-auto bg-transparent p-0 text-[10px] text-muted hover:underline md:h-auto"
            >
              {expanded ? "Hide details" : "Show details"}
            </Button>
          )}
        </div>
      </div>

      <div className="sm:hidden p-2.5 space-y-1 font-mono">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span
              className={cx(
                "rounded-full px-1.5 py-0.2 text-[9px] font-bold tracking-[0.01em]",
                LEVEL_STYLE[entry.level] ?? "bg-surface-secondary text-muted",
              )}
            >
              {entry.level}
            </span>
            <span className="text-[11px] font-semibold text-muted">{entry.component}</span>
          </div>
          <span className="text-[10px] tabular-nums text-muted">{logTime(entry)}</span>
        </div>
        <p className="text-xs text-foreground leading-relaxed [overflow-wrap:anywhere]">
          {entry.message}
        </p>
        {hasContext && (
          <Button
            type="button"
            onPress={() => setExpanded(!expanded)}
            className="h-auto w-fit bg-transparent p-0 text-[10px] text-muted hover:underline md:h-auto"
          >
            {expanded ? "Hide context" : "Show context details"}
          </Button>
        )}
      </div>

      {hasContext && expanded && (
        <pre className="mx-3.5 mb-2.5 p-3 rounded-xl bg-surface-tertiary/60 border border-border text-[11px] text-foreground overflow-x-auto whitespace-pre-wrap">
          {JSON.stringify(entry.context, null, 2)}
        </pre>
      )}
    </div>
  );
}

export function Crashes() {
  const { data } = useQuery(queries.crashes());
  if (!data?.length) return null;
  return (
    <SettingsSection title="Crash reports">
      <SettingsCard>
        {data.slice(0, 8).map((c) => (
          <SettingsRow key={c.id} label={formatTimestamp(c.ts, { second: "2-digit" }) ?? "Crash"}>
            <a
              href={`${getApiBase()}/api/crashes/${c.id}`}
              download
              className={buttonVariants({ size: "sm", variant: "ghost" })}
            >
              <Download size={14} /> Download
            </a>
          </SettingsRow>
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}
