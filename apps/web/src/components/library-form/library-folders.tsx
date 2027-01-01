import { Folder, X } from "@keyline-icons/react";
import { FolderPicker } from "@/components/library-form/folder-picker";

export function LibraryFolders({
  picked,
  onChange,
}: {
  picked: string[];
  onChange: (paths: string[]) => void;
}) {
  const removeFolder = (path: string) => onChange(picked.filter((item) => item !== path));
  return (
    <section>
      <div className="flex items-center gap-4">
        <h3 className="text-lg font-semibold">Folders</h3>
        <FolderPicker
          picked={picked}
          removeFolder={removeFolder}
          addFolder={(path) => {
            const clean = path.trim();
            if (clean && !picked.includes(clean)) onChange([...picked, clean]);
          }}
        />
      </div>
      {picked.length > 0 && (
        <ul className="mt-2 divide-y divide-border">
          {picked.map((folder) => (
            <li key={folder} className="flex items-center gap-3 py-1">
              <Folder size={16} className="shrink-0 text-muted" />
              <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">{folder}</span>
              <button
                type="button"
                aria-label={`Remove ${folder}`}
                onClick={() => removeFolder(folder)}
                className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-danger/10 hover:text-danger-soft-foreground"
              >
                <X size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
