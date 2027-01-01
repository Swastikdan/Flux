import { Modal } from "@heroui/react";
import { X } from "@keyline-icons/react";
import type { LibraryItem } from "@/client";
import { LibraryFolderForm } from "@/components/library-folder-form";

export function LibraryDialog({
  library,
  onClose,
}: {
  library?: LibraryItem;
  onClose: () => void;
}) {
  return (
    <Modal isOpen onOpenChange={(open) => !open && onClose()}>
      <Modal.Backdrop>
        <Modal.Container placement="center">
          <Modal.Dialog className="w-[min(94vw,680px)] max-w-none">
            <Modal.Header className="mb-5 flex flex-row items-center gap-3">
              <Modal.CloseTrigger
                aria-label="Close"
                className="static text-muted hover:text-foreground"
              >
                <X size={20} />
              </Modal.CloseTrigger>
              <Modal.Heading className="text-xl font-bold">
                {library ? "Edit library" : "New library"}
              </Modal.Heading>
            </Modal.Header>
            <Modal.Body>
              <LibraryFolderForm
                initialLibrary={library}
                onComplete={onClose}
                completeLabel={library ? "Save library" : "Create library & scan"}
              />
            </Modal.Body>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
