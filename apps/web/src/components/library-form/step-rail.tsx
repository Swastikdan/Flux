/// Progress rail at the top of the library wizard.
import { Clapperboard } from "@keyline-icons/react";
import { cx } from "@/lib/cx";

/** Two-step progress rail. Both steps stay reachable after a type is chosen. */
export function StepRail({
  step,
  editing,
  onStep,
}: {
  step: 1 | 2;
  editing: boolean;
  onStep: (step: 1 | 2) => void;
}) {
  return (
    <div className="flex items-center gap-2 bg-surface-secondary/30 px-4 py-3 sm:px-7">
      <button
        type="button"
        onClick={() => onStep(1)}
        className={cx(
          "inline-flex items-center gap-2 rounded-lg px-1.5 py-1 text-xs font-semibold transition-colors",
          step === 1 ? "text-foreground" : "text-muted hover:text-foreground",
        )}
      >
        <span
          className={cx(
            "inline-flex h-5 w-5 items-center justify-center rounded-full border text-[10px] tabular-nums",
            step === 1
              ? "border-foreground bg-foreground text-background"
              : "border-border bg-surface text-muted",
          )}
        >
          1
        </span>
        Media type
      </button>
      <span className="h-px w-6 bg-border" aria-hidden />
      <button
        type="button"
        onClick={() => onStep(2)}
        disabled={!editing && step === 1}
        className={cx(
          "inline-flex items-center gap-2 rounded-lg px-1.5 py-1 text-xs font-semibold transition-colors",
          step === 2 ? "text-foreground" : "text-muted hover:text-foreground",
          !editing && step === 1 && "opacity-60",
        )}
      >
        <span
          className={cx(
            "inline-flex h-5 w-5 items-center justify-center rounded-full border text-[10px] tabular-nums",
            step === 2
              ? "border-foreground bg-foreground text-background"
              : "border-border bg-surface text-muted",
          )}
        >
          2
        </span>
        Folders
      </button>
      <span className="ml-auto hidden items-center gap-1.5 text-[11px] text-muted sm:flex">
        <Clapperboard size={12} />
        {editing ? "Editing an existing library" : "New library"}
      </span>
    </div>
  );
}
