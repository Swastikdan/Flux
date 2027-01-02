/// Dialog that creates a new account with a username, password, and role.
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Input, Modal } from "@heroui/react";
import { X } from "@keyline-icons/react";
import { accountRequest } from "@/auth";
import { PasswordInput } from "@/components/password-input";
import { ERROR_TEXT, USERNAME_INPUT } from "@/components/users/shared";

export function CreateUserDialog({ onClose }: { onClose: () => void }) {
  const cache = useQueryClient();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    if (!username.trim()) {
      setError("Enter a username.");
      return;
    }
    if (password.length < 12) {
      setError("The initial password must be at least 12 characters.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      await accountRequest("/users", {
        username: username.trim(),
        password,
        role: "user",
      });
      await cache.invalidateQueries({ queryKey: ["users"] });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the user. Try again.");
      setBusy(false);
    }
  };

  return (
    <Modal isOpen onOpenChange={(open) => !open && !busy && onClose()}>
      <Modal.Backdrop>
        <Modal.Container>
          <Modal.Dialog className="w-[min(94vw,480px)] max-w-none">
            <Modal.Header className="mb-4 flex items-start justify-between gap-4">
              <div>
                <Modal.Heading className="font-sans text-xl font-bold text-foreground">
                  New user
                </Modal.Heading>
                <p className="mt-1 text-xs text-muted">
                  They can change this password after signing in.
                </p>
              </div>
              <Modal.CloseTrigger
                className="text-muted transition-colors hover:text-foreground"
                aria-label="Close"
              >
                <X size={18} />
              </Modal.CloseTrigger>
            </Modal.Header>
            <Modal.Body>
              <form
                id="create-user-form"
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit();
                }}
              >
                <label className="block text-sm">
                  Username
                  <Input
                    required
                    {...USERNAME_INPUT}
                    autoFocus
                    autoComplete="off"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    fullWidth
                    className="mt-2"
                  />
                </label>
                <label className="block text-sm">
                  Initial password
                  <PasswordInput
                    required
                    minLength={12}
                    maxLength={128}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    fullWidth
                    wrapperClassName="mt-2"
                  />
                  <span className="mt-1.5 block text-xs text-muted">At least 12 characters.</span>
                </label>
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
              <Button type="submit" form="create-user-form" variant="primary" isDisabled={busy}>
                {busy ? "Creating…" : "Create user"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
