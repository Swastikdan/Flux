import type { ReactNode } from "react";
import { Disc as Disc3 } from "@keyline-icons/react";

/// Shared empty/error state for several routes, matching the macOS app's
/// `EmptyState`: an icon in a ringed tile, a short title, one sentence, and
/// optional actions. It lives in components rather than in a route file:
/// importing a helper out of a route module pulls that entire route into the
/// importer's chunk and defeats route code splitting.
export function State({
  title,
  body,
  action,
  icon: Icon = Disc3,
}: {
  title: string;
  body: string;
  action?: ReactNode;
  icon?: typeof Disc3;
}) {
  return (
    <div className="mx-auto flex min-h-[52vh] max-w-[420px] flex-col items-center justify-center gap-1.5 px-4 text-center">
      <span className="mb-3 flex h-20 w-20 items-center justify-center rounded-[26px] border border-border/60">
        <span className="flex h-15 w-15 items-center justify-center rounded-[18px] border border-border bg-surface-secondary text-muted">
          <Icon size={26} strokeWidth={1.8} aria-hidden />
        </span>
      </span>
      <h2 className="font-sans text-[19px] font-bold text-foreground">{title}</h2>
      <p className="text-[14px] leading-[1.5] text-muted [overflow-wrap:anywhere]">{body}</p>
      {action && <div className="flex flex-wrap justify-center gap-2 pt-4">{action}</div>}
    </div>
  );
}
