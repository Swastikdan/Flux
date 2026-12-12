/// First-run step 1: create the owner (administrator) account.
import { useState } from "react";
import { ArrowRight } from "@keyline-icons/react";
import { accountRequest } from "@/auth";
import { Button, Input } from "@heroui/react";
import { PasswordInput } from "@/components/password-input";
import { SetupFrame, StepPanel } from "@/components/setup/setup-frame";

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
        description="Create the owner account first. It manages this server, its users and libraries, and you only do this once."
        footer={
          <a
            href="/connect"
            className="text-[11.5px] font-medium text-muted underline-offset-4 hover:text-foreground hover:underline"
          >
            Looking for a server? Open Flux Client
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
              setError(caught instanceof Error ? caught.message : "Could not create account.");
            } finally {
              setBusy(false);
            }
          }}
        >
          <label className="block">
            <span className="mb-1.5 block text-[11px] font-semibold text-muted">Username</span>
            <Input
              required
              minLength={3}
              maxLength={40}
              autoComplete="username"
              pattern="[a-zA-Z0-9][a-zA-Z0-9._-]{2,39}"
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
            {busy ? "Creating account…" : "Create account and continue"}
            {!busy && <ArrowRight size={14} />}
          </Button>
        </form>
      </StepPanel>
    </SetupFrame>
  );
}
