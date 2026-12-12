/// Sidebar for step 2 of the library wizard: library name, metadata
/// language, the chosen folders, errors, and the submit button.
import { CircleAlert as AlertCircle, Folder, FolderPlus, X } from "@keyline-icons/react";
import { Button, Input } from "@heroui/react";
import { DEFAULT_NAMES, LANGUAGE_OPTIONS, type MediaType } from "@/components/library-form/options";

export function LibrarySummary({
  type,
  name,
  setName,
  language,
  setLanguage,
  picked,
  removeFolder,
  errorMsg,
  canSubmit,
  submit,
  editing,
  completeLabel,
}: {
  type: MediaType | null;
  name: string;
  setName: (name: string) => void;
  language: string;
  setLanguage: (language: string) => void;
  picked: string[];
  removeFolder: (folderPath: string) => void;
  errorMsg: string | null;
  canSubmit: boolean;
  submit: { isPending: boolean; mutate: () => void };
  editing: boolean;
  completeLabel: string;
}) {
  return (
    <aside className="min-w-0 space-y-3">
      <div className="rounded-xl border border-border bg-surface-secondary/30 p-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[11.5px] font-semibold text-foreground">Library name</h3>
          <span className="text-[10.5px] text-muted">Shown in navigation</span>
        </div>
        <Input
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={type ? DEFAULT_NAMES[type] : "Movies"}
          aria-label="Library name"
          fullWidth
          className="mt-2.5"
        />
      </div>

      <div className="rounded-xl border border-border bg-surface-secondary/30 p-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[11.5px] font-semibold text-foreground">Metadata language</h3>
          <span className="text-[10.5px] text-muted">Per library</span>
        </div>
        <select
          value={language}
          onChange={(event) => setLanguage(event.target.value)}
          aria-label="Metadata language"
          className="mt-2.5 h-10 w-full rounded-lg border border-border bg-surface px-2.5 text-[12px] text-foreground outline-none focus:border-accent"
        >
          {LANGUAGE_OPTIONS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
          {!LANGUAGE_OPTIONS.some(([value]) => value === language) && (
            <option value={language}>{language}</option>
          )}
        </select>
        <p className="mt-2 text-[10.5px] leading-relaxed text-muted">
          TMDB titles, synopses, posters and episode names use this language.
        </p>
      </div>

      <div className="rounded-xl border border-border bg-surface-secondary/30 p-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[11.5px] font-semibold text-foreground">Folders in this library</h3>
          <span className="rounded-full bg-surface px-1.5 py-0.5 text-[10px] tabular-nums text-muted">
            {picked.length}
          </span>
        </div>

        {picked.length === 0 ? (
          <div className="mt-3 rounded-lg border border-dashed border-border/80 px-4 py-6 text-center">
            <FolderPlus className="mx-auto text-muted" size={20} />
            <p className="mt-2 text-[11.5px] font-medium text-foreground">No folders yet</p>
            <p className="mt-1 text-[10.5px] leading-relaxed text-muted">
              Browse above and add one or more media folders.
            </p>
          </div>
        ) : (
          <ul className="mt-3 space-y-1.5">
            {picked.map((folder) => (
              <li
                key={folder}
                className="flex min-h-10 items-center gap-2 rounded-lg border border-border/60 bg-surface px-2.5 py-1.5"
              >
                <Folder size={14} className="shrink-0 text-muted" />
                <span
                  className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-foreground"
                  title={folder}
                >
                  {folder}
                </span>
                <button
                  type="button"
                  onClick={() => removeFolder(folder)}
                  aria-label={`Remove ${folder}`}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-danger/10 hover:text-danger-soft-foreground focus-visible:outline-2 focus-visible:outline-danger-soft-foreground focus-visible:outline-offset-2"
                >
                  <X size={13} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-danger/20 bg-danger/8 p-3 text-[11px] leading-relaxed text-danger-soft-foreground"
        >
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="rounded-xl border border-border bg-surface p-4">
        <p className="text-[11px] leading-relaxed text-muted">
          {picked.length === 0
            ? "Add at least one folder to continue."
            : `${picked.length} folder${picked.length === 1 ? "" : "s"} ready to scan.`}
        </p>
        <Button
          variant="primary"
          isDisabled={!canSubmit}
          onPress={() => submit.mutate()}
          className="mt-3 h-10 w-full px-5 text-[12px] font-semibold"
        >
          {submit.isPending ? (editing ? "Saving…" : "Creating and scanning…") : completeLabel}
        </Button>
        {!editing && (
          <p className="mt-2 text-center text-[10.5px] leading-relaxed text-muted">
            Flux scans in the background. You can close this page.
          </p>
        )}
      </div>
    </aside>
  );
}
