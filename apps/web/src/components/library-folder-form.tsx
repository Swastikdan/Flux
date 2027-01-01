import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@heroui/react";
import { api, type LibraryItem } from "@/client";
import { LibraryFolders } from "@/components/library-form/library-folders";
import {
  DEFAULT_NAMES,
  LANGUAGE_OPTIONS,
  isMediaType,
  type MediaType,
} from "@/components/library-form/options";

const fieldClass =
  "mt-2 block h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-foreground focus-visible:outline-2 focus-visible:outline-accent";

export function LibraryFolderForm({
  onComplete,
  completeLabel,
  initialLibrary,
}: {
  onComplete: () => void;
  completeLabel: string;
  initialLibrary?: LibraryItem;
}) {
  const queryClient = useQueryClient();
  const [type, setType] = useState<MediaType>(
    isMediaType(initialLibrary?.type) ? initialLibrary.type : "movies",
  );
  const [name, setName] = useState(initialLibrary?.name ?? DEFAULT_NAMES[type]);
  const [language, setLanguage] = useState(initialLibrary?.language ?? "en-US");
  const [picked, setPicked] = useState<string[]>(initialLibrary?.paths ?? []);

  const submit = useMutation({
    mutationFn: (): Promise<{ id: number } | { ok: true }> => {
      return initialLibrary
        ? api.updateLibrary(initialLibrary.id, { name: name.trim(), type, paths: picked, language })
        : api.createLibrary(name.trim(), type, picked, language);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["libraries"] });
      await queryClient.invalidateQueries({ queryKey: ["server-status"] });
      await queryClient.invalidateQueries({ queryKey: ["home"] });
      onComplete();
    },
  });

  const canSubmit = Boolean(name.trim()) && picked.length > 0 && !submit.isPending;
  return (
    <form
      className="space-y-6 text-sm text-foreground"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) submit.mutate();
      }}
    >
      <label className="block font-medium">
        Content type
        <select
          className={fieldClass}
          value={type}
          onChange={(event) => {
            const next = event.target.value;
            if (!isMediaType(next)) return;
            if (!name.trim() || name.trim() === DEFAULT_NAMES[type]) setName(DEFAULT_NAMES[next]);
            setType(next);
          }}
        >
          {Object.entries(DEFAULT_NAMES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="block font-medium">
        Display name
        <input
          className={fieldClass}
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <LibraryFolders picked={picked} onChange={setPicked} />
      <section className="space-y-4 border-t border-border pt-5">
        <h3 className="text-lg font-semibold">Library settings</h3>
        <label className="block font-medium">
          Metadata language
          <select
            className={fieldClass}
            value={language}
            onChange={(event) => setLanguage(event.target.value)}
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
        </label>
      </section>
      {submit.isError && (
        <p role="alert" className="text-danger-soft-foreground">
          {submit.error.message}
        </p>
      )}
      <div className="sticky bottom-0 bg-[var(--overlay)] pt-3">
        <Button
          type="submit"
          variant="primary"
          isDisabled={!canSubmit}
          className="h-11 w-full rounded-full font-semibold"
        >
          {submit.isPending
            ? initialLibrary
              ? "Saving…"
              : "Creating and scanning…"
            : completeLabel}
        </Button>
      </div>
    </form>
  );
}
