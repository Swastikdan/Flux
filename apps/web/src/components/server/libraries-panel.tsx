/// Libraries tab of the server settings: configured folders, scans, and
/// per-library edit/remove actions. Only usable from the machine running the
/// server; the server enforces that boundary.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bin2 as Trash2,
  ScanLine,
  PenLine as Pencil,
  RotateCw,
  X,
  LibraryBig as LibraryIcon,
} from "@keyline-icons/react";
import { api, type LibraryItem } from "@/client";
import { queries } from "@/queries";
import { Button, Modal } from "@heroui/react";
import { PageLoader } from "@/components/page-loader";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  SettingsCard,
  SettingsEmpty,
  SettingsGlyph,
  SettingsItem,
  SettingsNote,
  SettingsTag,
} from "@/components/settings/section";
import { LibraryFolderForm } from "@/components/library-folder-form";

const ERROR_TEXT = "text-danger-soft-foreground";

export function LibrariesPanel() {
  const { data, isLoading, isError } = useQuery(queries.libraries());
  const status = useQuery({
    ...queries.serverStatus(),
    select: (data) => data.scan?.status === "running",
  });
  const queryClient = useQueryClient();
  const [scanning, setScanning] = useState<number | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [editing, setEditing] = useState<LibraryItem | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<LibraryItem | null>(null);
  const remove = useMutation({
    mutationFn: (id: number) => api.deleteLibrary(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["libraries"] });
      await queryClient.invalidateQueries({ queryKey: ["server-status"] });
      await queryClient.invalidateQueries({ queryKey: ["home"] });
    },
  });

  const rescan = async (id: number) => {
    if (scanning != null) return;
    setScanError(null);
    setScanning(id);
    try {
      await api.scanLibrary(id);
      await queryClient.invalidateQueries({ queryKey: ["server-status"] });
    } catch (error) {
      setScanError(error instanceof Error ? error.message : "Could not start scan.");
    } finally {
      setScanning(null);
    }
  };

  if (isError) {
    return (
      <p className={`text-sm ${ERROR_TEXT}`}>
        Administrative tools work only on the machine running Flux.
      </p>
    );
  }

  const scanRunning = status.data ?? false;

  return (
    <div className="space-y-4">
      {isLoading && !data && <PageLoader className="min-h-[18vh]" />}

      {data && (
        <SettingsCard>
          {data.map((lib) => (
            <SettingsItem
              key={lib.id}
              leading={
                <SettingsGlyph>
                  <LibraryIcon />
                </SettingsGlyph>
              }
              title={lib.name}
              tags={
                scanning === lib.id ? (
                  <SettingsTag>
                    <RotateCw size={11} className="animate-spin" /> Scanning
                  </SettingsTag>
                ) : undefined
              }
              meta={<span title={lib.paths.join(", ")}>{lib.paths.join(", ")}</span>}
              actions={
                <>
                  <span className="mr-3 text-[13px] font-semibold tabular-nums text-foreground">
                    {lib.counts.items.toLocaleString()}
                  </span>
                  <IconButton label={`Edit ${lib.name}`} onClick={() => setEditing(lib)}>
                    <Pencil />
                  </IconButton>
                  <IconButton
                    label={`Rescan ${lib.name}`}
                    onClick={() => void rescan(lib.id)}
                    disabled={scanning != null || scanRunning}
                  >
                    <ScanLine className={scanning === lib.id ? "animate-pulse" : ""} />
                  </IconButton>
                  <IconButton label={`Remove ${lib.name}`} onClick={() => setConfirmRemove(lib)}>
                    <Trash2 />
                  </IconButton>
                </>
              }
            />
          ))}
          {data.length === 0 && (
            <SettingsEmpty>
              No libraries yet. Add a folder of movies or shows to start.
            </SettingsEmpty>
          )}
        </SettingsCard>
      )}

      {scanError && <SettingsNote tone="danger">{scanError}</SettingsNote>}
      {remove.isError && <SettingsNote tone="danger">{remove.error.message}</SettingsNote>}

      <Modal
        isOpen={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      >
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog className="w-[min(760px,calc(100vw-2rem))] max-w-none">
              <Modal.Header className="mb-4 flex items-start justify-between gap-4">
                <div>
                  <Modal.Heading className="font-sans text-xl font-bold text-foreground">
                    Configure library
                  </Modal.Heading>
                  <p className="mt-1 text-xs text-muted">
                    Change its name, media type, or scanned folders.
                  </p>
                </div>
                <Modal.CloseTrigger className="text-muted hover:text-foreground" aria-label="Close">
                  <X size={18} />
                </Modal.CloseTrigger>
              </Modal.Header>
              <Modal.Body>
                {editing && (
                  <LibraryFolderForm
                    key={editing.id}
                    initialLibrary={editing}
                    onComplete={() => setEditing(null)}
                    completeLabel="Save library"
                  />
                )}
              </Modal.Body>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      <ConfirmDialog
        isOpen={confirmRemove !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmRemove(null);
        }}
        title={`Remove ${confirmRemove?.name ?? ""}?`}
        body="Library records go with it."
        confirmLabel="Remove library"
        onConfirm={() => {
          const library = confirmRemove;
          setConfirmRemove(null);
          if (library) remove.mutate(library.id);
        }}
      />
    </div>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      isIconOnly
      aria-label={label}
      onPress={onClick}
      isDisabled={disabled}
      className="text-muted hover:text-foreground [&_svg]:size-4"
    >
      {children}
    </Button>
  );
}
