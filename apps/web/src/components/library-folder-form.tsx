/// Shared media-library wizard used by first-run setup, the add-library page,
/// and the library editor.
///
/// The flow is deliberately two steps. People choose what they are adding
/// before they are asked where it lives, so the folder browser is never shown
/// next to a pre-filled "Movies" library that they did not ask for.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LibraryItem } from "@/client";
import { ArrowLeft } from "@keyline-icons/react";
import { api } from "@/client";
import { FolderBrowser } from "@/components/library-form/folder-browser";
import { LibrarySummary } from "@/components/library-form/library-summary";
import { MediaTypeStep } from "@/components/library-form/media-type-step";
import {
  DEFAULT_NAMES,
  TYPE_LABEL,
  isMediaType,
  type MediaType,
} from "@/components/library-form/options";
import { StepRail } from "@/components/library-form/step-rail";

export function LibraryFolderForm({
  onComplete,
  completeLabel = "Create library & scan",
  initialLibrary,
}: {
  onComplete: () => void;
  completeLabel?: string;
  initialLibrary?: LibraryItem;
}) {
  const queryClient = useQueryClient();
  const editing = Boolean(initialLibrary);
  const startingType = isMediaType(initialLibrary?.type) ? initialLibrary.type : null;

  const [step, setStep] = useState<1 | 2>(editing ? 2 : 1);
  const [type, setType] = useState<MediaType | null>(startingType);
  const [name, setName] = useState(initialLibrary?.name ?? "");
  const [language, setLanguage] = useState(initialLibrary?.language ?? "en-US");
  const [path, setPath] = useState<string>(initialLibrary?.paths[0] ?? "~");
  const [customInputPath, setCustomInputPath] = useState("");
  const [picked, setPicked] = useState<string[]>(initialLibrary?.paths ?? []);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const browse = useQuery({
    queryKey: ["local-folders", path],
    queryFn: () => api.localFolders(path || undefined),
    enabled: step === 2,
  });

  const submit = useMutation({
    mutationFn: (): Promise<{ id: number } | { ok: true }> => {
      if (!type) throw new Error("Choose a media type first.");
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
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    },
  });

  const chooseType = (next: MediaType) => {
    setErrorMsg(null);
    // Keep a custom library name, but replace the generated default when the
    // person goes back and switches media type.
    const wasDefault = !name.trim() || Object.values(DEFAULT_NAMES).includes(name.trim());
    setType(next);
    if (wasDefault) setName(DEFAULT_NAMES[next]);
    setStep(2);
  };

  const addFolder = (folderPath: string) => {
    const clean = folderPath.trim();
    if (!clean) return;
    setErrorMsg(null);
    if (!picked.includes(clean)) setPicked((prev) => [...prev, clean]);
  };

  const removeFolder = (folderPath: string) => {
    setPicked((prev) => prev.filter((p) => p !== folderPath));
  };

  const openFolder = (folderPath: string) => {
    setPath(folderPath);
    setCustomInputPath(folderPath);
  };

  const canSubmit = Boolean(type) && Boolean(name.trim()) && picked.length > 0 && !submit.isPending;

  return (
    <section className="overflow-hidden rounded-[calc(var(--radius)*2)] border border-border bg-surface">
      <StepRail step={step} editing={editing} onStep={(next) => setStep(next)} />

      {step === 1 ? (
        <MediaTypeStep type={type} chooseType={chooseType} />
      ) : (
        <div className="p-5 sm:p-7">
          <header className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg text-[11px] font-semibold text-muted transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2"
              >
                <ArrowLeft size={13} />
                Change media type
              </button>
              <h2 className="mt-2 font-sans text-xl font-bold tracking-[-0.03em] text-foreground">
                {type ? `Choose folders for ${TYPE_LABEL[type]}` : "Choose media folders"}
              </h2>
              <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed text-muted">
                Flux scans the folders you add. Subfolders are included, so point it at the top of a
                collection, not at one title.
              </p>
            </div>
          </header>

          <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(17rem,0.8fr)]">
            <FolderBrowser
              path={path}
              browse={browse}
              picked={picked}
              openFolder={openFolder}
              addFolder={addFolder}
              removeFolder={removeFolder}
              customInputPath={customInputPath}
              setCustomInputPath={setCustomInputPath}
            />

            <LibrarySummary
              type={type}
              name={name}
              setName={setName}
              language={language}
              setLanguage={setLanguage}
              picked={picked}
              removeFolder={removeFolder}
              errorMsg={errorMsg}
              canSubmit={canSubmit}
              submit={submit}
              editing={editing}
              completeLabel={completeLabel}
            />
          </div>
        </div>
      )}
    </section>
  );
}
