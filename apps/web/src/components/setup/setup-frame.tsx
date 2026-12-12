/// Shared layout for the first-run wizard: the centered frame with its
/// segmented progress bar, and the card each step renders into.
import { Link } from "@tanstack/react-router";
import { cx } from "@/lib/cx";

const STEPS = ["Account", "Metadata", "Library", "Ready"];

export function SetupFrame({ step, children }: { step: number; children: React.ReactNode }) {
  return (
    <main className="relative flex min-h-dvh flex-col items-center overflow-hidden px-4 pb-12 pt-10 sm:px-6 sm:pt-16">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[28rem] bg-[radial-gradient(ellipse_at_top,color-mix(in_oklab,var(--foreground)_7%,transparent),transparent_70%)]"
      />
      <Link to="/" className="relative inline-flex items-center gap-2.5 rounded-lg px-1 py-1">
        <img src="/icon.svg" alt="" className="h-8 w-8" />
        <span className="font-sans text-lg font-extrabold tracking-[-0.03em] text-foreground">
          Flux
        </span>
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
        <span aria-hidden className="mx-1.5">
          ·
        </span>
        <span className="text-foreground">{STEPS[step]}</span>
      </p>
      <ol
        className="mt-2.5 grid gap-1.5"
        style={{ gridTemplateColumns: `repeat(${STEPS.length}, minmax(0, 1fr))` }}
      >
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

export function StepPanel({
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
            <h1 className="font-sans text-2xl font-extrabold tracking-[-0.035em] text-foreground sm:text-[1.75rem]">
              {title}
            </h1>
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
