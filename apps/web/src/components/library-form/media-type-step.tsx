/// Step 1 of the library wizard: pick Movies or TV shows.
import { ChevronRight } from "@keyline-icons/react";
import { cx } from "@/lib/cx";
import { MEDIA_TYPES, type MediaType } from "@/components/library-form/options";

export function MediaTypeStep({
  type,
  chooseType,
}: {
  type: MediaType | null;
  chooseType: (next: MediaType) => void;
}) {
  return (
    <div className="p-5 sm:p-7">
      <header className="max-w-2xl">
        <h2 className="font-sans text-xl font-bold tracking-[-0.03em] text-foreground">
          What are you adding?
        </h2>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
          Pick a media type first. The next step only asks for the folders
          that belong to it.
        </p>
      </header>

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {MEDIA_TYPES.map((option) => {
          const Icon = option.icon;
          return (
            <button
              key={option.value}
              type="button"
              onClick={() => chooseType(option.value)}
              className={cx(
                "group flex h-full flex-col items-start gap-4 rounded-2xl border p-5 text-left transition-[border-color,background-color,transform] duration-150 ease-out",
                "active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2",
                type === option.value
                  ? "border-foreground/25 bg-surface-secondary"
                  : "border-border bg-surface hover:border-foreground/20 hover:bg-surface-secondary/60",
              )}
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-border/70 bg-background text-foreground">
                <Icon size={20} />
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-2 font-sans text-base font-bold text-foreground">
                  {option.title}
                  <ChevronRight
                    size={15}
                    className="text-muted transition-transform duration-150 group-hover:translate-x-0.5"
                  />
                </span>
                <span className="mt-1 block text-sm leading-relaxed text-muted">
                  {option.description}
                </span>
                <span className="mt-2.5 block text-[11px] font-medium text-muted/80">
                  {option.detail}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <p className="mt-5 text-xs leading-relaxed text-muted">
        Music is not supported yet. You can add more libraries at any time
        from this dashboard.
      </p>
    </div>
  );
}
