/// Confirmation dialog for removing a title together with its video files.
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, Modal } from "@heroui/react";
import { api, type TitleDetail } from "@/client";

/** Moves the files to the Trash (or deletes them) and returns home on success. */
export function TitleRemoveModal({
  item,
  deleteOpen,
  setDeleteOpen,
}: {
  item: TitleDetail["item"];
  deleteOpen: boolean;
  setDeleteOpen: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const deleteMutation = useMutation({
    mutationFn: () => api.deleteTitle(item.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      await navigate({ to: "/" });
    },
  });

  return (
    <Modal isOpen={deleteOpen} onOpenChange={setDeleteOpen}>
      <Modal.Backdrop>
        <Modal.Container>
          <Modal.Dialog className="w-[min(94vw,520px)]">
            <Modal.Header>
              <Modal.Heading>Remove “{item.name}” and its video files?</Modal.Heading>
            </Modal.Header>
            <Modal.Body>
              <p className="text-sm leading-relaxed text-muted">
                Original video files move to the Trash (or{" "}
                <code className="font-mono">.flux/trash</code>), and the title is removed from Flux.
                If “Move removed files to the Trash” is off in Settings → Maintenance, they are
                deleted permanently.
                {item.kind === "series" ? " The files for its episodes are removed too." : ""}
              </p>
              {deleteMutation.isError && (
                <p role="alert" className="mt-3 text-sm text-danger-soft-foreground">
                  {deleteMutation.error.message}
                </p>
              )}
            </Modal.Body>
            <Modal.Footer className="flex justify-end gap-2">
              <Button
                variant="ghost"
                onPress={() => setDeleteOpen(false)}
                isDisabled={deleteMutation.isPending}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                onPress={() => deleteMutation.mutate()}
                isDisabled={deleteMutation.isPending}
              >
                {deleteMutation.isPending ? "Removing…" : "Remove title and files"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
