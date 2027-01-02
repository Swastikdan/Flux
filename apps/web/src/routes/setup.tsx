import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { CircleAlert as AlertCircle } from "@keyline-icons/react";
import { accountRequest, type AccountUser, type SetupState } from "@/auth";
import { queries } from "@/queries";
import { LibrariesStep } from "@/components/setup/libraries-step";
import { OwnerStep } from "@/components/setup/owner-step";
import { ReadyStep } from "@/components/setup/ready-step";
import { SetupFrame } from "@/components/setup/setup-frame";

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
  // Keep the server’s existing progress values for installations midway through setup.
  const [localStep, setStepLocal] = useState<2 | 3>();
  const step = localStep ?? (setup.data && setup.data.step >= 3 ? 3 : 2);
  const [error, setError] = useState("");
  useEffect(() => {
    if (setup.data?.setupComplete) {
      window.location.replace("/");
    }
  }, [setup.data]);
  const setStep = async (next: 2 | 3) => {
    setError("");
    try {
      if (next === 3) await accountRequest("/setup/progress", { step: next });
      setStepLocal(next);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not save setup progress. Check that the server is running and try again.",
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
          Sign in with an administrator account to finish setup.{" "}
          <a href="/" className="text-foreground underline underline-offset-4">
            Open Flux
          </a>
        </p>
      </main>
    );
  }

  return (
    <SetupFrame step={step - 1}>
      {error && (
        <p
          role="alert"
          className="mb-4 flex items-start gap-2 rounded-xl border border-danger/20 bg-danger/8 px-4 py-3 text-[12px] leading-relaxed text-danger-soft-foreground"
        >
          <AlertCircle size={15} className="mt-0.5 shrink-0" />
          {error}
        </p>
      )}
      {step === 2 && <LibrariesStep startAdding={localStep === 2} onContinue={() => setStep(3)} />}
      {step === 3 && <ReadyStep status={status.data} onAddLibrary={() => setStep(2)} />}
    </SetupFrame>
  );
}

export const Route = createFileRoute("/setup")({ component: SetupRoute });
