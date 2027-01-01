import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { LibraryDialog } from "@/components/library-form/library-dialog";

function AddLibraryRoute() {
  const navigate = useNavigate();
  return (
    <LibraryDialog
      onClose={() => void navigate({ to: "/settings", search: { tab: "libraries" } })}
    />
  );
}

export const Route = createFileRoute("/add-library")({ component: AddLibraryRoute });
