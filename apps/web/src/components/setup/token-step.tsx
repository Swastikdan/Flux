/// First-run metadata step: connect a TMDB read access token.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CircleAlert as AlertCircle,
  ArrowRight,
  Check,
  CircleCheck as CheckCircle2,
  Sparkles,
} from "@keyline-icons/react";
import { api } from "@/client";
import { queries } from "@/queries";
import { Button } from "@heroui/react";
import { PasswordInput } from "@/components/password-input";
import { cx } from "@/lib/cx";
import { StepPanel } from "@/components/setup/setup-frame";

export function TokenStep({ onContinue }: { onContinue: () => void }) {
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
            <label
              htmlFor="tmdb-token"
              className="mb-1.5 block text-[11px] font-semibold text-muted"
            >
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
