/// First-run step 1: create the owner (administrator) account.
import { useState } from "react";
import { ArrowRight } from "@keyline-icons/react";
import { accountRequest } from "@/auth";
import { Button, Input } from "@heroui/react";
import { PasswordInput } from "@/components/password-input";
import { SetupFrame, StepPanel } from "@/components/setup/setup-frame";
import { USERNAME_INPUT } from "@/components/users/shared";

export function OwnerStep() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <SetupFrame step={0}>
      <StepPanel
        title="Welcome to Flux"
        description="Create the administrator account for this server. You only do this once."
        footer={
          <a
            href="/connect"
            className="text-[11.5px] font-medium text-muted underline-offset-4 hover:text-foreground hover:underline"
          >
            Connect to an existing server
          </a>
        }
      >
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            setError("");
            if (password !== confirm) {
              setError("The passwords do not match.");
              return;
            }
            setBusy(true);
            try {
              await accountRequest("/setup/owner", { username, password });
              window.location.replace("/setup");
            } catch (caught) {
              setError(
                caught instanceof Error
                  ? caught.message
                  : "Could not create the account. Check that the server is running and try again.",
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <label className="block">
            <span className="mb-1.5 block text-[11px] font-semibold text-muted">Username</span>
            <Input
              required
              {...USERNAME_INPUT}
              autoComplete="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              fullWidth
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[11px] font-semibold text-muted">Password</span>
            <PasswordInput
              required
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              fullWidth
            />
            <span className="mt-1.5 block text-[10.5px] text-muted">
              Use at least 12 characters.
            </span>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[11px] font-semibold text-muted">
              Confirm password
            </span>
            <PasswordInput
              required
              autoComplete="new-password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              fullWidth
            />
          </label>
          {error && (
            <p role="alert" className="text-[11.5px] text-danger-soft-foreground">
              {error}
            </p>
          )}
          <Button type="submit" isDisabled={busy} className="h-11 w-full text-[12px] font-semibold">
            {busy ? "Creating account…" : "Create account"}
            {!busy && <ArrowRight size={14} />}
          </Button>
        </form>
      </StepPanel>
    </SetupFrame>
  );
}
