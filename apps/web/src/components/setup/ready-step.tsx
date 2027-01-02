/// Final first-run step: summary, addresses for other devices, and finish.
import { useState } from "react";
import {
  ArrowRight,
  Check,
  Copy,
  FolderPlus,
  Globe,
  Server,
  ShieldCheck,
} from "@keyline-icons/react";
import { accountRequest } from "@/auth";
import { type ServerStatus } from "@/client";
import { Button } from "@heroui/react";
import { StepPanel } from "@/components/setup/setup-frame";

export function ReadyStep({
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
      title="Setup complete"
      description="Your libraries are scanning in the background. Use the link below to open Flux on other devices."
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
                setError(
                  caught instanceof Error
                    ? caught.message
                    : "Could not finish setup. Check that the server is running and try again.",
                );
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
            <p className="text-[12.5px] font-semibold text-foreground">
              Connect your other devices
            </p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
              Manage pairing codes, users, and library access in Settings.
            </p>
          </div>
        </div>

        <div>
          <p className="text-[11px] font-semibold text-muted">Link for other devices</p>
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
                {copied === entry ? (
                  <Check size={12} className="text-success-soft-foreground" />
                ) : (
                  <Copy size={12} />
                )}
                {copied === entry ? "Copied" : "Copy link"}
              </button>
            </div>
          ) : (
            <div className="mt-1.5 flex items-start gap-3 rounded-lg border border-border bg-surface-secondary/35 p-3">
              <Server size={15} className="mt-0.5 shrink-0 text-muted" />
              <p className="text-[11.5px] leading-relaxed text-muted">
                Network access is off. After setup, turn on “Devices on my network” in Settings →
                Network to see the link.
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
