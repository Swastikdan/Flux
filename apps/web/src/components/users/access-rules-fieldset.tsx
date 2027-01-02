/// "Library access" section of the user editor: library, folder, and title
/// grants or exclusions, with suggestions from the server's catalog.
import { useState, type Dispatch, type SetStateAction } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Button, Input, ListBox, Select } from "@heroui/react";
import { Plus, Bin2 as Trash2 } from "@keyline-icons/react";
import type { AccountUser } from "@/auth";
import { queries } from "@/queries";
import { useDebounce } from "@/lib/use-debounce";
import { ERROR_TEXT } from "@/components/users/shared";

/** The server rejects more rules than this. */
const MAX_RULES = 500;

export type Rule = {
  scope: "library" | "folder" | "item";
  target: string;
  allowed: boolean | number;
};

/** Edits `shown` (draft rules, else the saved ones) through `setRules`. */
export function AccessRulesFieldset({
  user,
  existing,
  shown,
  setRules,
  busy,
}: {
  user: AccountUser;
  existing: UseQueryResult<{ rules: Rule[] }>;
  shown: Rule[];
  setRules: Dispatch<SetStateAction<Rule[] | null>>;
  busy: boolean;
}) {
  const libraries = useQuery(queries.libraries());
  // Recent titles until someone types; then the server searches the whole catalog.
  const [titleQuery, setTitleQuery] = useState("");
  const recent = useQuery(queries.items({}));
  const matches = useQuery(queries.search(useDebounce(titleQuery, 300)));
  const suggestions = (titleQuery.trim() && matches.data?.titles) || recent.data?.items;

  return (
    <fieldset className="space-y-3 pt-5" disabled={busy}>
      <legend className="text-xs font-semibold tracking-[0.01em] text-muted">Library access</legend>
      <p className="text-xs leading-relaxed text-muted">
        Choose a library, folder, or title from the suggestions, or paste the ID from a title link.
        Exclusions override grants; maturity restrictions always apply.
      </p>

      <datalist id={`libraries-${user.id}`}>
        {libraries.data?.map((library) => (
          <option key={library.id} value={library.id}>
            {library.name}
          </option>
        ))}
      </datalist>
      <datalist id={`folders-${user.id}`}>
        {libraries.data?.flatMap((library) =>
          library.paths.map((path) => (
            <option key={path} value={path}>
              {library.name}
            </option>
          )),
        )}
      </datalist>
      <datalist id={`items-${user.id}`}>
        {suggestions?.map((item) => (
          <option key={item.id} value={item.publicId || item.id}>
            {item.name}
          </option>
        ))}
      </datalist>

      {existing.isLoading ? (
        <p className="text-xs text-muted">Loading access rules…</p>
      ) : existing.isError ? (
        <p role="alert" className={`text-xs ${ERROR_TEXT}`}>
          {existing.error.message}
        </p>
      ) : shown.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border/70 px-3 py-4 text-center text-xs text-muted">
          No access yet. Add a library, folder, or title grant before this account can browse.
        </p>
      ) : (
        <div className="space-y-2">
          {shown.map((rule, index) => (
            <div key={index} className="space-y-2 rounded-xl bg-surface-secondary/40 p-3">
              <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-0 flex-1 text-xs font-medium text-muted">
                  Scope
                  <Select
                    aria-label="Permission scope"
                    selectedKey={rule.scope}
                    isDisabled={busy}
                    onSelectionChange={(key) =>
                      setRules(
                        shown.map((r, i) =>
                          i === index
                            ? {
                                ...r,
                                scope: String(key) as Rule["scope"],
                              }
                            : r,
                        ),
                      )
                    }
                    className="mt-1 w-full"
                  >
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        {[
                          { id: "library", label: "Library" },
                          { id: "folder", label: "Folder" },
                          { id: "item", label: "Title" },
                        ].map((option) => (
                          <ListBox.Item key={option.id} id={option.id} textValue={option.label}>
                            {option.label}
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        ))}
                      </ListBox>
                    </Select.Popover>
                  </Select>
                </label>
                <label className="w-32 shrink-0 text-xs font-medium text-muted">
                  Access
                  <Select
                    aria-label="Access"
                    selectedKey={rule.allowed ? "allow" : "deny"}
                    isDisabled={busy}
                    onSelectionChange={(key) =>
                      setRules(
                        shown.map((r, i) =>
                          i === index
                            ? {
                                ...r,
                                allowed: String(key) === "allow",
                              }
                            : r,
                        ),
                      )
                    }
                    className="mt-1 w-full"
                  >
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        <ListBox.Item id="allow" textValue="Allow">
                          Allow
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                        <ListBox.Item id="deny" textValue="Exclude">
                          Exclude
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      </ListBox>
                    </Select.Popover>
                  </Select>
                </label>
                <button
                  type="button"
                  aria-label="Remove permission"
                  title="Remove permission"
                  onClick={() => setRules(shown.filter((_, i) => i !== index))}
                  disabled={busy}
                  className="mb-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-tertiary hover:text-danger-soft-foreground"
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <label className="block text-xs font-medium text-muted">
                Target
                <Input
                  list={`${rule.scope === "library" ? "libraries" : rule.scope === "folder" ? "folders" : "items"}-${user.id}`}
                  aria-label="Permission target"
                  required
                  maxLength={1000}
                  disabled={busy}
                  className="mt-1 w-full"
                  value={rule.target}
                  onChange={(e) => {
                    if (rule.scope === "item") setTitleQuery(e.target.value);
                    setRules(
                      shown.map((r, i) => (i === index ? { ...r, target: e.target.value } : r)),
                    );
                  }}
                />
              </label>
            </div>
          ))}
        </div>
      )}

      <Button
        variant="secondary"
        size="sm"
        isDisabled={existing.isLoading || busy || shown.length >= MAX_RULES}
        onPress={() => setRules([...shown, { scope: "library", target: "", allowed: true }])}
      >
        <Plus size={14} />
        Add permission
      </Button>
    </fieldset>
  );
}
