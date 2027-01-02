import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Modal } from "@heroui/react";
import { Plus, X } from "@keyline-icons/react";
import { api } from "@/client";
import { FolderBrowser } from "@/components/library-form/folder-browser";

export function FolderPicker({
  picked,
  addFolder,
  removeFolder,
}: {
  picked: string[];
  addFolder: (path: string) => void;
  removeFolder: (path: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState(picked[0] ?? "~");
  const [customInputPath, setCustomInputPath] = useState("");
  const browse = useQuery({
    queryKey: ["local-folders", path],
    queryFn: () => api.localFolders(path || undefined),
    enabled: open,
  });

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="rounded-full px-4"
        onPress={() => setOpen(true)}
        aria-label="Add folder"
      >
        <Plus size={16} /> Add folder
      </Button>
      <Modal isOpen={open} onOpenChange={setOpen}>
        <Modal.Backdrop>
          <Modal.Container placement="center">
            <Modal.Dialog className="w-[min(94vw,680px)] max-w-none">
              <Modal.Header className="mb-4 flex flex-row items-center gap-3">
                <Modal.CloseTrigger className="static" aria-label="Close folder browser">
                  <X size={20} />
                </Modal.CloseTrigger>
                <Modal.Heading className="text-xl font-bold">Add folder</Modal.Heading>
              </Modal.Header>
              <Modal.Body>
                <FolderBrowser
                  path={path}
                  browse={browse}
                  picked={picked}
                  openFolder={(next) => {
                    setPath(next);
                    setCustomInputPath(next);
                  }}
                  addFolder={addFolder}
                  removeFolder={removeFolder}
                  customInputPath={customInputPath}
                  setCustomInputPath={setCustomInputPath}
                />
              </Modal.Body>
              <Modal.Footer>
                <Button className="w-full rounded-full" onPress={() => setOpen(false)}>
                  Use folders
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </>
  );
}
