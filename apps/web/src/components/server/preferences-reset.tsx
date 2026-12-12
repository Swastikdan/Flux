/// "Reset local data" section of the maintenance preferences, with its
/// type-RESET-to-confirm dialog.
import { Bin2 as Trash2, RotateCw } from "@keyline-icons/react";
import { Button, Input, Modal } from "@heroui/react";
import {
  SettingsCard,
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "@/components/settings/section";
import type { ServerPreferences } from "@/components/server/use-server-preferences";

/** Clears the catalog and caches while keeping libraries and preferences. */
export function ResetLocalDataSection({ prefs }: { prefs: ServerPreferences }) {
  const { resetOpen, setResetOpen, resetPhrase, setResetPhrase, resetMessage, resetLocalData } =
    prefs;
  return (
    <SettingsSection title="Reset">
      <SettingsCard>
        <SettingsRow
          label="Reset local data"
          description="Clears the catalog, watch progress, history, and caches. Libraries, folders, media files, and preferences stay."
        >
          <Button
            size="sm"
            variant="danger-soft"
            onPress={() => {
              setResetPhrase("");
              setResetOpen(true);
            }}
          >
            <Trash2 size={14} /> Reset…
          </Button>
        </SettingsRow>
      </SettingsCard>
      {resetMessage && <SettingsNote>{resetMessage}</SettingsNote>}
      {resetLocalData.isError && (
        <SettingsNote tone="danger">{resetLocalData.error.message}</SettingsNote>
      )}
      <Modal
        isOpen={resetOpen}
        onOpenChange={(isOpen) => {
          setResetOpen(isOpen);
          if (!isOpen) setResetPhrase("");
        }}
      >
        <Modal.Backdrop>
          <Modal.Container>
            <Modal.Dialog>
              <Modal.Header>
                <Modal.Heading>Reset local Flux data?</Modal.Heading>
              </Modal.Header>
              <Modal.Body>
                <p className="text-sm leading-relaxed text-muted">
                  This permanently removes your catalog and watch progress, scan history, and cached
                  images and playback files. Your configured libraries and folder paths, original
                  media files, and Flux preferences will remain untouched. Rescan your libraries to
                  rebuild the catalog.
                </p>
                <label className="mt-5 block space-y-1.5">
                  <span className="text-xs font-semibold text-muted">Type RESET to continue</span>
                  <Input
                    autoFocus
                    value={resetPhrase}
                    onChange={(event) => setResetPhrase(event.target.value)}
                    fullWidth
                  />
                </label>
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2">
                <Button variant="secondary" onPress={() => setResetOpen(false)}>
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  isDisabled={resetPhrase !== "RESET" || resetLocalData.isPending}
                  onPress={() => resetLocalData.mutate()}
                >
                  {resetLocalData.isPending ? (
                    <RotateCw size={14} className="animate-spin" />
                  ) : (
                    <Trash2 size={14} />
                  )}
                  {resetLocalData.isPending ? "Resetting…" : "Reset data"}
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </SettingsSection>
  );
}
