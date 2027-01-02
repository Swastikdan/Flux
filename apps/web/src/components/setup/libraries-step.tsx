import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@heroui/react";
import { FolderPlus } from "@keyline-icons/react";
import { LibraryFolderForm } from "@/components/library-folder-form";
import { DEFAULT_NAMES, isMediaType } from "@/components/library-form/options";
import { StepPanel } from "@/components/setup/setup-frame";
import { queries } from "@/queries";

export function LibrariesStep({
  startAdding,
  onContinue,
}: {
  startAdding: boolean;
  onContinue: () => void;
}) {
  const libraries = useQuery(queries.libraries());
  const [adding, setAdding] = useState(startAdding);
  const saved = libraries.data ?? [];
  const showForm = adding || !saved.length;
  const nextType =
    saved.some((item) => item.type === "movies") && !saved.some((item) => item.type === "tv")
      ? "tv"
      : "movies";

  return (
    <StepPanel
      title="Libraries"
      description="Keep movies and TV shows in separate libraries."
      footer={
        showForm ? (
          <Button variant="secondary" onPress={saved.length ? () => setAdding(false) : onContinue}>
            {saved.length ? "Cancel" : "Set up libraries later"}
          </Button>
        ) : (
          <>
            <Button variant="secondary" onPress={() => setAdding(true)}>
              <FolderPlus size={15} />
              Add another library
            </Button>
            <Button onPress={onContinue}>Review setup</Button>
          </>
        )
      }
    >
      <div className="space-y-5">
        {libraries.isPending ? (
          <p role="status">Loading libraries…</p>
        ) : libraries.isError ? (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-danger-soft-foreground">
              Could not load libraries.
            </p>
            <Button variant="secondary" onPress={() => void libraries.refetch()}>
              Retry loading libraries
            </Button>
          </div>
        ) : (
          <>
            {saved.length > 0 && (
              <ul className="divide-y divide-border" aria-label="Saved libraries">
                {saved.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span className="truncate font-semibold">{item.name}</span>
                    <span className="shrink-0 text-muted">
                      {isMediaType(item.type) ? DEFAULT_NAMES[item.type] : item.type}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {showForm && (
              <LibraryFolderForm
                defaultType={nextType}
                onComplete={() => setAdding(false)}
                completeLabel="Create library"
              />
            )}
          </>
        )}
      </div>
    </StepPanel>
  );
}
