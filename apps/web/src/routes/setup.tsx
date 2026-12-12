/// First-run wizard: owner account, metadata, an optional first library, then
/// finish.
///
/// One focused step at a time, centered under the Flux mark with a thin
/// segmented progress bar above it. Every step shares the same card: a large
/// heading, the step's one task, and Back / Continue along the bottom.
import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { CircleAlert as AlertCircle, ArrowLeft } from "@keyline-icons/react";
import { accountRequest, type AccountUser, type SetupState } from "@/auth";
import { queries } from "@/queries";
import { LibraryFolderForm } from "@/components/library-folder-form";
import { OwnerStep } from "@/components/setup/owner-step";
import { ReadyStep } from "@/components/setup/ready-step";
import { SetupFrame } from "@/components/setup/setup-frame";
import { TokenStep } from "@/components/setup/token-step";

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
      setError(caught instanceof Error ? caught.message : "Could not save setup.");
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
        <p
          role="alert"
          className="mb-4 flex items-start gap-2 rounded-xl border border-danger/20 bg-danger/8 px-4 py-3 text-[12px] leading-relaxed text-danger-soft-foreground"
        >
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
