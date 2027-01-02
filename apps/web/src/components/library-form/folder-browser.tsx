/// Folder shortcuts, a breadcrumb
/// browser over the server's filesystem, and a manual path entry.
import { useMemo } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import {
  CircleAlert as AlertCircle,
  ArrowUp,
  Check,
  ChevronRight,
  Folder,
  FolderPlus,
  Plus,
} from "@keyline-icons/react";
import { Button, Input } from "@heroui/react";
import type { api } from "@/client";
import { cx } from "@/lib/cx";
import { SHORTCUTS, pathCrumbs } from "@/components/library-form/options";

/** Browses `path` on the server and adds or removes folders from `picked`. */
export function FolderBrowser({
  path,
  browse,
  picked,
  openFolder,
  addFolder,
  removeFolder,
  customInputPath,
  setCustomInputPath,
}: {
  path: string;
  browse: UseQueryResult<Awaited<ReturnType<typeof api.localFolders>>>;
  picked: string[];
  openFolder: (folderPath: string) => void;
  addFolder: (folderPath: string) => void;
  removeFolder: (folderPath: string) => void;
  customInputPath: string;
  setCustomInputPath: (value: string) => void;
}) {
  const crumbs = useMemo(() => pathCrumbs(browse.data?.path ?? path), [browse.data?.path, path]);

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {SHORTCUTS.map((shortcut) => {
          const Icon = shortcut.icon;
          return (
            <button
              key={shortcut.label}
              type="button"
              onClick={() => openFolder(shortcut.path)}
              className={cx(
                "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium transition-[background-color,border-color,color] duration-150",
                path === shortcut.path
                  ? "border-foreground/20 bg-surface-tertiary text-foreground"
                  : "border-border bg-surface text-muted hover:border-foreground/20 hover:bg-surface-secondary hover:text-foreground",
              )}
            >
              <Icon size={12} />
              <span className="truncate">{shortcut.label}</span>
            </button>
          );
        })}
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-surface">
        <div className="space-y-2 p-2.5">
          <div className="flex items-center gap-2">
            {browse.data?.parent && (
              <button
                type="button"
                onClick={() => openFolder(browse.data!.parent!)}
                aria-label="Go to parent folder"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2"
              >
                <ArrowUp size={15} />
              </button>
            )}
            <div className="scroll-smooth [scroll-snap-type:x_proximity] scroll-px-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:snap-start flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto rounded-lg border border-border/70 bg-surface-secondary/40 px-1.5 py-1">
              {crumbs.map((crumb, index) => (
                <span key={crumb.path} className="flex shrink-0 items-center gap-0.5">
                  {index > 0 && <span className="px-0.5 text-muted/50">/</span>}
                  <button
                    type="button"
                    onClick={() => openFolder(crumb.path)}
                    className={cx(
                      "max-w-[11rem] truncate rounded-md px-1.5 py-0.5 font-mono text-[10.5px] transition-colors hover:bg-surface hover:text-foreground",
                      index === crumbs.length - 1 ? "text-foreground" : "text-muted",
                    )}
                  >
                    {crumb.label}
                  </button>
                </span>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 pl-0.5">
            <p className="min-w-0 truncate text-[10.5px] text-muted">
              {browse.data
                ? `${browse.data.entries.length} folder${browse.data.entries.length === 1 ? "" : "s"} here`
                : "Loading folders…"}
            </p>
            <button
              type="button"
              onClick={() => addFolder(browse.data?.path ?? path)}
              disabled={!browse.data || picked.includes(browse.data.path)}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-accent px-3 text-[11px] font-semibold text-accent-foreground transition-colors hover:bg-accent/88 disabled:opacity-40"
            >
              <FolderPlus size={12} />
              {browse.data && picked.includes(browse.data.path) ? "Added" : "Add this folder"}
            </button>
          </div>
        </div>

        <div className="max-h-[min(48vh,380px)] min-h-[15rem] overflow-y-auto p-1.5">
          {browse.isLoading && (
            <div className="space-y-1 p-1">
              {[0, 1, 2, 3, 4].map((index) => (
                <div
                  key={index}
                  className="h-11 animate-pulse rounded-lg bg-surface-secondary/70"
                />
              ))}
            </div>
          )}
          {browse.isError && (
            <div className="flex items-start gap-2 px-3 py-6 text-[11px] text-danger-soft-foreground">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              <span>Cannot read this folder: {browse.error.message}</span>
            </div>
          )}
          {!browse.isLoading && !browse.isError && browse.data?.entries.length === 0 && (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
              <Folder className="text-muted" size={22} />
              <p className="text-[12px] font-medium text-foreground">No subfolders here</p>
              <p className="max-w-xs text-[11px] leading-relaxed text-muted">
                {browse.data && picked.includes(browse.data.path) ? "Added" : "Add this folder"} if
                the media files sit directly inside it.
              </p>
            </div>
          )}
          {browse.data?.entries.map((folder) => {
            const added = picked.includes(folder.path);
            return (
              <div
                key={folder.path}
                className="group flex min-h-11 items-center gap-2 rounded-lg px-1 py-0.5 transition-colors hover:bg-surface-secondary/70"
              >
                <button
                  type="button"
                  onClick={() => openFolder(folder.path)}
                  className="flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-[-2px]"
                >
                  <Folder
                    size={15}
                    className="shrink-0 text-muted transition-colors group-hover:text-foreground"
                  />
                  <span className="min-w-0 flex-1 truncate text-[12.5px] text-foreground">
                    {folder.name}
                  </span>
                  {folder.hasVideos && (
                    <span className="shrink-0 rounded-md bg-surface-tertiary px-1.5 py-0.5 text-[9.5px] font-semibold text-muted">
                      media
                    </span>
                  )}
                  <ChevronRight size={13} className="shrink-0 text-muted/40" />
                </button>
                <button
                  type="button"
                  onClick={() => (added ? removeFolder(folder.path) : addFolder(folder.path))}
                  aria-label={added ? `Remove ${folder.name}` : `Add ${folder.name}`}
                  className={cx(
                    "mr-1 inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-[10.5px] font-semibold transition-colors",
                    added
                      ? "bg-success/10 text-success-soft-foreground hover:bg-danger/10 hover:text-danger-soft-foreground"
                      : "text-muted hover:bg-surface-tertiary hover:text-foreground",
                  )}
                >
                  {added ? <Check size={12} /> : <Plus size={12} />}
                  {added ? "Added" : "Add"}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <details className="group rounded-xl border border-border/70 bg-surface-secondary/30 px-3.5 py-2.5">
        <summary className="flex min-h-8 cursor-pointer list-none items-center text-[11px] font-medium text-muted transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">
          Enter a folder path instead
        </summary>
        <div className="flex flex-col gap-2 pt-3 sm:flex-row">
          <Input
            type="text"
            value={customInputPath}
            onChange={(event) => setCustomInputPath(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                if (customInputPath.trim()) addFolder(customInputPath);
              }
            }}
            placeholder="/Users/you/Movies"
            aria-label="Folder path"
            fullWidth
            className="flex-1"
          />
          <Button
            variant="secondary"
            type="button"
            onPress={() => {
              if (!customInputPath.trim()) return;
              openFolder(customInputPath.trim());
            }}
            isDisabled={!customInputPath.trim()}
            className="h-10 shrink-0 px-3 text-[11px]"
          >
            Open folder
          </Button>
          <Button
            variant="secondary"
            type="button"
            onPress={() => {
              if (customInputPath.trim()) addFolder(customInputPath);
            }}
            isDisabled={!customInputPath.trim()}
            className="h-10 shrink-0 px-3 text-[11px]"
          >
            Add folder
          </Button>
        </div>
      </details>
    </div>
  );
}
