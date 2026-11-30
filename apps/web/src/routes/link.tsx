/// Approves a Flux Sync device sign-in (`/sync/v1/device/approve`) for the
/// signed-in user. Devices open this page with the code they show pre-filled.
import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Button, Input } from "@heroui/react";
import { getApiBase } from "@/server-config";

function LinkRoute() {
  const { code: initial } = Route.useSearch();
  const [code, setCode] = useState(initial ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [approved, setApproved] = useState("");

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5 py-12">
      <div className="space-y-6 rounded-3xl border border-border bg-surface p-6 shadow-sm sm:p-8">
        <h1 className="text-center text-2xl font-bold text-foreground">Sign in a device</h1>
        {approved ? (
          <p role="status" className="text-center text-sm text-foreground">
            {approved} is signed in and will start syncing.
          </p>
        ) : (
          <form
            className="space-y-4"
            onSubmit={async (event) => {
              event.preventDefault();
              setBusy(true);
              setError("");
              try {
                const response = await fetch(`${getApiBase()}/sync/v1/device/approve`, {
                  method: "POST",
                  credentials: "include",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ userCode: code }),
                });
                const body = (await response.json().catch(() => ({}))) as { name?: string; error?: string };
                if (response.ok) setApproved(body.name || "The device");
                else setError(body.error || "Could not approve this code.");
              } catch {
                setError("Could not reach the server.");
              } finally {
                setBusy(false);
              }
            }}
          >
            <Input
              value={code}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
              placeholder="BKMT-QRZD"
              aria-label="Code shown on your device"
              autoComplete="one-time-code"
              autoFocus
              fullWidth
              className="text-center font-mono text-2xl tracking-[0.2em] text-foreground"
            />
            {error && (
              <div role="alert" className="rounded-xl border border-danger/20 bg-danger/8 p-3 text-xs text-danger-soft-foreground">
                {error}
              </div>
            )}
            <Button type="submit" isDisabled={busy || code.replace(/[^A-Za-z]/g, "").length !== 8} className="h-11 w-full font-semibold">
              {busy ? "Approving…" : "Approve"}
            </Button>
          </form>
        )}
      </div>
    </main>
  );
}

export const Route = createFileRoute("/link")({
  validateSearch: (search: Record<string, unknown>): { code?: string } =>
    typeof search.code === "string" ? { code: search.code } : {},
  component: LinkRoute,
});
