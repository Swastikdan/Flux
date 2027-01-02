/// Dialog that edits an account: role, sign-in status, maturity limits, and
/// library access rules. Saves account fields first, then any changed rules.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, ListBox, Modal, Select, Switch } from "@heroui/react";
import { Check, X } from "@keyline-icons/react";
import { accountRequest, type AccountUser } from "@/auth";
import { UserAvatar } from "@/components/user-avatar";
import { AccessRulesFieldset, type Rule } from "@/components/users/access-rules-fieldset";
import { ERROR_TEXT, RoleBadge } from "@/components/users/shared";

/// Maturity ceilings accepted by the server (0–21). 0 means "all ages".
const MATURITY_AGES = [0, 6, 7, 9, 10, 12, 13, 14, 15, 16, 17, 18, 21];

export function EditUserDialog({
  user,
  isSelf,
  onClose,
}: {
  user: AccountUser;
  isSelf: boolean;
  onClose: () => void;
}) {
  const cache = useQueryClient();
  const [settings, setSettings] = useState(user);
  const [rules, setRules] = useState<Rule[] | null>(null);
  const existing = useQuery({
    queryKey: ["rules", user.id],
    queryFn: () => accountRequest<{ rules: Rule[] }>(`/users/${user.id}/rules`),
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const shown = rules ?? existing.data?.rules ?? [];

  const submit = async () => {
    if (busy || existing.isLoading) return;
    if (rules?.some((rule) => !rule.target.trim())) {
      setError("Every permission needs a library, folder, or title target.");
      return;
    }
    setError("");
    setBusy(true);
    let accountSaved = false;
    try {
      await accountRequest(
        `/users/${user.id}`,
        {
          role: settings.role,
          disabled: settings.disabled,
          maxAge: settings.maxAge,
          blockUnrated: settings.blockUnrated,
        },
        "PUT",
      );
      accountSaved = true;
      if (rules)
        await accountRequest(
          `/users/${user.id}/rules`,
          {
            rules: rules.map((rule) => ({
              ...rule,
              allowed: Boolean(rule.allowed),
            })),
          },
          "PUT",
        );
      await cache.invalidateQueries({ queryKey: ["rules", user.id] });
      await cache.invalidateQueries({ queryKey: ["users"] });
      onClose();
    } catch (e) {
      setError(
        accountSaved
          ? `Account updated, but could not save library access rules.${e instanceof Error ? ` ${e.message}` : ""}`
          : e instanceof Error
            ? e.message
            : "Could not save changes.",
      );
      setBusy(false);
    }
  };

  return (
    <Modal isOpen onOpenChange={(open) => !open && !busy && onClose()}>
      <Modal.Backdrop>
        <Modal.Container>
          <Modal.Dialog className="w-[min(94vw,680px)] max-w-none">
            <Modal.Header className="mb-4 flex items-start justify-between gap-4">
              <div className="flex min-w-0 items-center gap-3">
                <UserAvatar user={user} size={44} />
                <div className="min-w-0">
                  <Modal.Heading className="truncate font-sans text-xl font-bold text-foreground">
                    {user.username}
                  </Modal.Heading>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <RoleBadge role={settings.role} />
                    {settings.disabled && (
                      <span className="text-[9.5px] font-semibold text-danger-soft-foreground">
                        Disabled
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <Modal.CloseTrigger
                className="text-muted transition-colors hover:text-foreground"
                aria-label="Close"
              >
                <X size={18} />
              </Modal.CloseTrigger>
            </Modal.Header>
            <Modal.Body className="space-y-5">
              <form
                id="edit-user-form"
                className="space-y-5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit();
                }}
              >
                <fieldset className="space-y-3" disabled={busy}>
                  <legend className="text-xs font-semibold tracking-[0.01em] text-muted">
                    Account
                  </legend>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm">
                      Role
                      <Select
                        aria-label="Role"
                        selectedKey={settings.role}
                        isDisabled={isSelf || busy}
                        onSelectionChange={(key) =>
                          setSettings({
                            ...settings,
                            role: String(key) as AccountUser["role"],
                          })
                        }
                        className="mt-2 w-full"
                      >
                        <Select.Trigger>
                          <Select.Value />
                          <Select.Indicator />
                        </Select.Trigger>
                        <Select.Popover>
                          <ListBox>
                            <ListBox.Item id="user" textValue="User">
                              User
                              <ListBox.ItemIndicator />
                            </ListBox.Item>
                            <ListBox.Item id="admin" textValue="Administrator">
                              Administrator
                              <ListBox.ItemIndicator />
                            </ListBox.Item>
                          </ListBox>
                        </Select.Popover>
                      </Select>
                    </label>
                    <div className="space-y-1.5">
                      <span className="block text-sm">Account status</span>
                      <Switch
                        isSelected={settings.disabled}
                        isDisabled={isSelf || busy}
                        onChange={(isSelected) =>
                          setSettings({ ...settings, disabled: isSelected })
                        }
                        className="w-full rounded-xl bg-surface-secondary/50 px-3 py-2"
                      >
                        <Switch.Content className="flex w-full items-center justify-between gap-4">
                          <span className="text-sm">Disable sign-in</span>
                          <Switch.Control>
                            <Switch.Thumb />
                          </Switch.Control>
                        </Switch.Content>
                      </Switch>
                    </div>
                  </div>
                  {isSelf && (
                    <p className="text-xs text-muted">
                      You cannot disable or change the role of your own administrator account.
                    </p>
                  )}
                </fieldset>

                <fieldset className="space-y-3 pt-5" disabled={busy}>
                  <legend className="text-xs font-semibold tracking-[0.01em] text-muted">
                    Playback restrictions
                  </legend>
                  <label className="block text-sm">
                    Maximum maturity rating
                    <Select
                      aria-label="Maximum maturity rating"
                      selectedKey={settings.maxAge == null ? "none" : String(settings.maxAge)}
                      isDisabled={busy}
                      onSelectionChange={(key) =>
                        setSettings({
                          ...settings,
                          maxAge: String(key) === "none" ? null : Number(key),
                        })
                      }
                      className="mt-2 w-full"
                    >
                      <Select.Trigger>
                        <Select.Value />
                        <Select.Indicator />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox>
                          <ListBox.Item id="none" textValue="No limit">
                            No limit
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                          {MATURITY_AGES.map((age) => (
                            <ListBox.Item key={age} id={String(age)} textValue={`${age} and below`}>
                              {age} and below
                              <ListBox.ItemIndicator />
                            </ListBox.Item>
                          ))}
                        </ListBox>
                      </Select.Popover>
                    </Select>
                  </label>
                  <Switch
                    isSelected={settings.blockUnrated}
                    isDisabled={busy}
                    onChange={(isSelected) =>
                      setSettings({ ...settings, blockUnrated: isSelected })
                    }
                    className="w-full"
                  >
                    <Switch.Content className="flex w-full items-center justify-between gap-4">
                      <span className="text-sm">
                        Hide unrated titles when a maturity limit is set
                      </span>
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                    </Switch.Content>
                  </Switch>
                </fieldset>

                <AccessRulesFieldset
                  user={user}
                  existing={existing}
                  shown={shown}
                  setRules={setRules}
                  busy={busy}
                />

                {error && (
                  <p role="alert" className={`text-sm ${ERROR_TEXT}`}>
                    {error}
                  </p>
                )}
              </form>
            </Modal.Body>
            <Modal.Footer className="flex justify-end gap-2">
              <Button variant="secondary" onPress={onClose} isDisabled={busy}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onPress={() => void submit()}
                isDisabled={busy || existing.isLoading}
              >
                {busy ? (
                  "Saving…"
                ) : (
                  <>
                    <Check size={15} />
                    Save changes
                  </>
                )}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
