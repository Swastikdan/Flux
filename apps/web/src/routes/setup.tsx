/// First-run wizard: owner account, metadata, an optional first library, then
/// finish.
///
/// One focused step at a time, centered under the Flux mark with a thin
/// segmented progress bar above it. Every step shares the same card: a large
/// heading, the step's one task, and Back / Continue along the bottom.
import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  FolderPlus,
  Globe,
  Server,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { accountRequest, type AccountUser, type SetupState } from "@/auth";
import { api, type ServerStatus } from "@/client";
import { queries } from "@/queries";
import { LibraryFolderForm } from "@/components/library-folder-form";
import { Button, Input } from "@heroui/react";
import { PasswordInput } from "@/components/password-input";
import { cx } from "@/lib/cx";

const STEPS = ["Account", "Metadata", "Library", "Ready"];

function SetupFrame({ step, children }: { step: number; children: React.ReactNode }) {
  return (
    <main className="relative flex min-h-dvh flex-col items-center overflow-hidden px-4 pb-12 pt-10 sm:px-6 sm:pt-16">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[28rem] bg-[radial-gradient(ellipse_at_top,color-mix(in_oklab,var(--foreground)_7%,transparent),transparent_70%)]"
      />
      <Link to="/" className="relative inline-flex items-center gap-2.5 rounded-lg px-1 py-1">
        <img src="/icon.svg" alt="" className="h-8 w-8" />
        <span className="font-sans text-lg font-extrabold tracking-[-0.03em] text-foreground">Flux</span>
      </Link>
      <div className="relative mt-10 w-full max-w-2xl">
        <StepProgress step={step} />
        <div className="mt-5">{children}</div>
      </div>
    </main>
  );
}

function StepProgress({ step }: { step: number }) {
  return (
    <nav aria-label="Setup progress">
      <p className="text-[11.5px] font-medium text-muted">
        Step {step + 1} of {STEPS.length}
        <span aria-hidden className="mx-1.5">·</span>
        <span className="text-foreground">{STEPS[step]}</span>
      </p>
      <ol className="mt-2.5 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${STEPS.length}, minmax(0, 1fr))` }}>
        {STEPS.map((label, index) => (
          <li
            key={label}
            aria-current={index === step ? "step" : undefined}
            aria-label={`${label}${index < step ? ", done" : ""}`}
            className={cx(
              "h-1 rounded-full transition-colors duration-300",
              index <= step ? "bg-foreground" : "bg-border",
            )}
          />
        ))}
      </ol>
    </nav>
  );
}

function StepPanel({
  title,
  description,
  action,
  children,
  footer,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-surface shadow-[0_24px_60px_-32px_rgba(0,0,0,0.45)]">
      <div className="px-6 pb-6 pt-7 sm:px-10 sm:pb-8 sm:pt-10">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-sans text-2xl font-extrabold tracking-[-0.035em] text-foreground sm:text-[1.75rem]">{title}</h1>
            <p className="mt-2 max-w-xl text-[13px] leading-relaxed text-muted">{description}</p>
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </header>
        <div className="mt-7">{children}</div>
      </div>
      {footer && (
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 px-6 py-4 sm:px-10">
          {footer}
        </footer>
      )}
    </section>
  );
}

function SetupRoute() {
  const setup = useQuery({
    queryKey: ["account-setup"],
    queryFn: () => accountRequest<SetupState>("/setup"),
  });
  const me = useQuery({
    queryKey: ["setup-account"],
    queryFn: () => accountRequest<{ user: AccountUser }>("/me"),
    enabled: setup.data?.ownerCreated === true,
    retry: false,
  });
  const status = useQuery({
    ...queries.serverStatus(),
    enabled: setup.data?.ownerCreated === true,
    select: (data) => ({ lanUrls: data.lanUrls }),
  });
  const [step, setStepLocal] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    if (setup.data?.setupComplete) {
      window.location.replace("/");
      return;
    }
    if (setup.data) setStepLocal(Math.min(2, Math.max(0, setup.data.step - 1)));
  }, [setup.data]);
  const setStep = async (next: number) => {
    setError("");
    try {
      await accountRequest("/setup/progress", { step: next + 1 });
      setStepLocal(next);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not save setup.",
      );
    }
  };
  if (!setup.data) {
    return (
      <main className="flex min-h-dvh items-center justify-center p-8 text-sm text-muted">
        Loading server setup…
      </main>
    );
  }
  if (!setup.data.ownerCreated) return <OwnerStep />;
  if (!me.data) {
    return (
      <main className="flex min-h-dvh items-center justify-center p-8 text-sm text-muted">
        Checking your account…
      </main>
    );
  }
  if (me.data.user.role !== "admin") {
    return (
      <main className="flex min-h-dvh items-center justify-center p-8 text-center text-sm text-muted">
        <p>
          Only an administrator can finish server setup.{" "}
          <a href="/" className="text-foreground underline underline-offset-4">
            Open Flux
          </a>
        </p>
      </main>
    );
  }

  return (
    <SetupFrame step={step + 1}>
      {error && (
        <p role="alert" className="mb-4 flex items-start gap-2 rounded-xl border border-danger/20 bg-danger/8 px-4 py-3 text-[12px] leading-relaxed text-danger-soft-foreground">
          <AlertCircle size={15} className="mt-0.5 shrink-0" />
          {error}
        </p>
      )}
      {step === 0 && <TokenStep onContinue={() => setStep(1)} />}
      {step === 1 && (
        <div className="space-y-4">
          <LibraryFolderForm
            onComplete={() => setStep(2)}
            completeLabel="Create library and continue"
          />
          <div className="flex flex-wrap items-center justify-between gap-3 px-1">
            <button
              type="button"
              onClick={() => setStep(0)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-[11.5px] font-semibold text-muted transition-colors hover:text-foreground"
            >
              <ArrowLeft size={13} />
              Back
            </button>
            <button
              type="button"
              onClick={() => setStep(2)}
              className="text-[11.5px] font-medium text-muted underline-offset-4 transition-colors hover:text-foreground hover:underline"
            >
              Set up a library later
            </button>
          </div>
        </div>
      )}
      {step === 2 && <ReadyStep status={status.data} onAddLibrary={() => setStep(1)} />}
    </SetupFrame>
  );
}

export const Route = createFileRoute("/setup")({ component: SetupRoute });

function TokenStep({ onContinue }: { onContinue: () => void }) {
  const queryClient = useQueryClient();
  const settings = useQuery(queries.settings());
  const tmdbTest = useQuery({
    queryKey: ["tmdb-test"],
    queryFn: () => api.testTmdb(),
    retry: 1,
    staleTime: 30_000,
  });
  const [tokenInput, setTokenInput] = useState("");
  const [showManualInput, setShowManualInput] = useState(false);
  const save = useMutation({
    mutationFn: async (rawToken: string) => {
      const clean = rawToken.trim();
      if (clean) await api.updateSettings({ tmdbToken: clean });
      return api.testTmdb();
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
      await queryClient.invalidateQueries({ queryKey: ["server-status"] });
      await queryClient.invalidateQueries({ queryKey: ["tmdb-test"] });
      if (result.ok) setShowManualInput(false);
    },
  });
  const connected = tmdbTest.data?.ok === true;
  const envToken = settings.data?.settings.tokenSource === "env";
  const configured = settings.data?.settings.hasTmdbToken || envToken;

  return (
    <StepPanel
      title="Bring your library to life"
      description="Flux uses TMDB for posters, descriptions, release dates and cast. Connect it once and every scan fills in the details."
      action={
        <span
          className={cx(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10.5px] font-semibold",
            connected
              ? "border-success/25 bg-success/10 text-success-soft-foreground"
              : "border-warning/25 bg-warning/10 text-warning-soft-foreground",
          )}
        >
          {connected ? <Check size={12} /> : <Sparkles size={12} />}
          {connected ? "Connected" : configured ? "Needs verification" : "Token required"}
        </span>
      }
      footer={
        <>
          <button
            type="button"
            onClick={onContinue}
            className="text-[11.5px] font-medium text-muted underline-offset-4 transition-colors hover:text-foreground hover:underline"
          >
            Configure metadata later
          </button>
          <Button onPress={onContinue} className="h-10 px-5 text-[12px] font-semibold">
            Continue
            <ArrowRight size={14} />
          </Button>
        </>
      }
    >
      {connected && !showManualInput ? (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-surface-secondary/40 p-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-success/12 text-success-soft-foreground">
              <CheckCircle2 size={18} />
            </span>
            <div className="min-w-0">
              <p className="text-[12.5px] font-semibold text-foreground">Connected to TMDB</p>
              <p className="mt-0.5 text-[11px] text-muted">
                {envToken
                  ? "Token loaded from the server environment."
                  : "Metadata connection is ready. Metadata arrives with your first scan."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowManualInput(true)}
            className="text-[11px] font-semibold text-muted underline underline-offset-4 hover:text-foreground"
          >
            Change token
          </button>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(tokenInput);
          }}
        >
          {/* Only a saved token that fails is an error; no token yet is just the starting point. */}
          {configured && tmdbTest.data && !tmdbTest.data.ok && (
            <div className="flex gap-2 rounded-xl border border-danger/20 bg-danger/8 p-3 text-[11.5px] leading-relaxed text-danger-soft-foreground">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              {tmdbTest.data.message || "Could not connect to TMDB with the current token."}
            </div>
          )}
          {save.isError && (
            <p className="text-[11.5px] text-danger-soft-foreground">
              {save.error instanceof Error ? save.error.message : "Could not save the token."}
            </p>
          )}

          <div>
            <label htmlFor="tmdb-token" className="mb-1.5 block text-[11px] font-semibold text-muted">
              TMDB API v4 read-access token
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <PasswordInput
                id="tmdb-token"
                value={tokenInput}
                onChange={(event) => setTokenInput(event.target.value)}
                placeholder="Paste the token from your TMDB account"
                fullWidth
                wrapperClassName="flex-1"
                className="h-11"
              />
              <Button
                type="submit"
                isDisabled={save.isPending || (!tokenInput.trim() && !configured)}
                className="h-11 shrink-0 px-5 text-[12px] font-semibold"
              >
                {save.isPending ? "Testing…" : "Verify and save"}
              </Button>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              Create one under{" "}
              <a
                href="https://www.themoviedb.org/settings/api"
                target="_blank"
                rel="noreferrer"
                className="font-medium text-foreground underline underline-offset-4"
              >
                TMDB settings → API
              </a>
              . The token is stored on this server only.
            </p>
          </div>

          {showManualInput && connected && (
            <button
              type="button"
              onClick={() => setShowManualInput(false)}
              className="text-[11px] font-medium text-muted hover:text-foreground"
            >
              Cancel
            </button>
          )}
        </form>
      )}
    </StepPanel>
  );
}

function ReadyStep({
  status,
  onAddLibrary,
}: {
  status: Pick<ServerStatus, "lanUrls"> | undefined;
  onAddLibrary: () => void;
}) {
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const lanUrls = status?.lanUrls ?? [];
  const entry = lanUrls.length > 0 ? `${lanUrls[0]}/connect` : null;

  const copy = (value: string) => {
    void navigator.clipboard
      .writeText(value)
      .then(() => {
        setCopied(value);
        window.setTimeout(() => setCopied((current) => (current === value ? null : current)), 1500);
      })
      .catch(() => setCopied(null));
  };

  return (
    <StepPanel
      title="You're all set"
      description="Flux scans your libraries in the background. Open it on your other devices with the link below; libraries, users and pairing live in Settings."
      action={
        <span className="inline-flex items-center gap-1.5 rounded-full border border-success/25 bg-success/10 px-2.5 py-1 text-[10.5px] font-semibold text-success-soft-foreground">
          <Check size={12} />
          Ready
        </span>
      }
      footer={
        <>
          <Button
            variant="secondary"
            onPress={onAddLibrary}
            className="h-10 px-4 text-[11.5px] font-semibold"
          >
            <FolderPlus size={14} />
            Add another library
          </Button>
          <Button
            className="h-10 px-5 text-[12px] font-semibold"
            onPress={async () => {
              try {
                await accountRequest("/setup/complete", {});
                window.location.assign("/");
              } catch (caught) {
                setError(caught instanceof Error ? caught.message : "Could not complete setup.");
              }
            }}
          >
            Finish setup
            <ArrowRight size={15} />
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="flex items-start gap-3 rounded-xl border border-border bg-surface-secondary/35 p-4">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-success/12 text-success-soft-foreground">
            <ShieldCheck size={18} />
          </span>
          <div className="min-w-0">
            <p className="text-[12.5px] font-semibold text-foreground">Connect your other devices</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
              Pairing codes, users, and content permissions live in Settings in the app.
            </p>
          </div>
        </div>

        <div>
          <p className="text-[11px] font-semibold text-muted">Client entry link</p>
          {entry ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-lg border border-border bg-surface-secondary/50 px-3 py-2 font-mono text-[11px] text-foreground">
                {entry}
              </code>
              <button
                type="button"
                onClick={() => copy(entry)}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-[11px] font-semibold text-foreground transition-colors hover:bg-surface-secondary"
              >
                {copied === entry ? <Check size={12} className="text-success-soft-foreground" /> : <Copy size={12} />}
                {copied === entry ? "Copied" : "Copy"}
              </button>
            </div>
          ) : (
            <div className="mt-1.5 flex items-start gap-3 rounded-lg border border-border bg-surface-secondary/35 p-3">
              <Server size={15} className="mt-0.5 shrink-0 text-muted" />
              <p className="text-[11.5px] leading-relaxed text-muted">
                LAN access is off. Turn it on in Server settings after setup, then this page shows the
                address other devices should open.
              </p>
            </div>
          )}
        </div>

        {lanUrls.length > 1 && (
          <div>
            <p className="text-[11px] font-semibold text-muted">Other addresses</p>
            <ul className="mt-1.5 space-y-1">
              {lanUrls.slice(1).map((url) => (
                <li key={url} className="flex items-center gap-2">
                  <Globe size={12} className="shrink-0 text-muted" />
                  <span className="truncate font-mono text-[10.5px] text-muted">{url}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {error && (
          <p role="alert" className="text-[11.5px] text-danger-soft-foreground">
            {error}
          </p>
        )}
      </div>
    </StepPanel>
  );
}

function OwnerStep() {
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
          <a href="/connect" className="text-[11.5px] font-medium text-muted underline-offset-4 hover:text-foreground hover:underline">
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
              setError(
                caught instanceof Error ? caught.message : "Could not create account.",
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
            <span className="mt-1.5 block text-[10.5px] text-muted">Use at least 12 characters.</span>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[11px] font-semibold text-muted">Confirm password</span>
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
          <Button
            type="submit"
            isDisabled={busy}
            className="h-11 w-full text-[12px] font-semibold"
          >
            {busy ? "Creating account…" : "Create account and continue"}
            {!busy && <ArrowRight size={14} />}
          </Button>
        </form>
      </StepPanel>
    </SetupFrame>
  );
}
