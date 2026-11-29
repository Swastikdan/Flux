/// Shared building blocks for the personal settings panels.
///
/// Titled groups with one soft body each, so every Settings page reads the same.
import { Children, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cx } from "@/lib/cx";

export function SettingsSection({
  title,
  icon: Icon,
  action,
  children,
  className,
  bodyClassName,
  flush = false,
}: {
  title: string;
  icon?: LucideIcon;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
  bodyClassName?: string;
  flush?: boolean;
}) {
  const hasBody = Children.toArray(children).length > 0;
  // Plain titled groups on the page background: spacing, not boxes and
  // hairlines, separates one group from the next.
  return (
    <section className={className}>
      <header className="mb-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-2">
          {Icon && <Icon size={15} strokeWidth={1.9} className="shrink-0 text-muted" aria-hidden />}
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-foreground">{title}</h2>
        </div>
        {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
      </header>
      {hasBody && (
        <div className={cx(!flush && "rounded-xl bg-surface p-4 sm:p-5", bodyClassName)}>{children}</div>
      )}
    </section>
  );
}

export function SettingsToggleRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-5 py-3.5 first:pt-0 last:pb-0">
      <p className="min-w-0 text-[13px] font-medium text-foreground">{label}</p>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function SettingsField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-muted">{hint}</span>}
    </label>
  );
}
