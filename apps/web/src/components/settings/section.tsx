/// Shared building blocks for every Settings page.
///
/// A page is a column of sections. Each section is a title above one panel of
/// rows and spans the full width. Two sections sit side by side only when a
/// page wraps them in `SettingsPair`, which keeps both panels the same height.
import type { ReactNode } from "react";
import { Switch } from "@heroui/react";
import { cx } from "@/lib/cx";

/** The page body: sections stack full width. */
export function SettingsPage({ children }: { children: ReactNode }) {
  return <div className="space-y-10">{children}</div>;
}

/** Two sections side by side on wide screens, stretched to equal height. */
export function SettingsPair({ children }: { children: ReactNode }) {
  return <div className="grid items-stretch gap-x-6 gap-y-10 xl:grid-cols-2">{children}</div>;
}

export function SettingsSection({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col">
      <header className="mb-3.5 px-1">
        <div className="flex min-h-9 items-center justify-between gap-x-4 gap-y-2">
          <h2 className="min-w-0 text-[19px] font-bold leading-tight tracking-[-0.025em] text-foreground">
            {title}
          </h2>
          {action && (
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{action}</div>
          )}
        </div>
        {/* Always reserved so panels in a pair start at the same line. */}
        <p className="mt-1 min-h-5 max-w-[62ch] text-[13px] leading-relaxed text-muted">
          {description}
        </p>
      </header>
      <div className="flex flex-1 flex-col gap-3">{children}</div>
    </section>
  );
}

/** One panel of rows separated by hairlines. */
export function SettingsCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cx(
        "flex-1 overflow-hidden rounded-[1.25rem] bg-surface divide-y divide-border/45",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Label and short description on the left, control on the right. */
export function SettingsRow({
  label,
  description,
  children,
  wide = false,
}: {
  label: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Stack under the label on phones and give the control a fixed width. */
  wide?: boolean;
}) {
  return (
    <div
      className={cx(
        "flex min-h-[4.25rem] gap-x-6 gap-y-3 px-5 py-4",
        wide
          ? "flex-col sm:flex-row sm:items-center sm:justify-between"
          : "items-center justify-between",
      )}
    >
      <div className="min-w-0">
        <div className="text-[14px] font-semibold tracking-[-0.01em] text-foreground">{label}</div>
        {description && (
          <div className="mt-0.5 text-[13px] leading-snug text-muted">{description}</div>
        )}
      </div>
      {children != null && (
        <div
          className={cx(
            "flex shrink-0 flex-wrap items-center justify-end gap-2",
            wide && "w-full justify-start sm:w-60",
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** One entry in a list panel: a leading glyph, title, meta line, and actions. */
export function SettingsItem({
  leading,
  title,
  tags,
  meta,
  actions,
}: {
  leading?: ReactNode;
  title: ReactNode;
  tags?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex min-h-[4.25rem] items-center gap-4 px-5 py-3.5">
      {leading && <div className="shrink-0">{leading}</div>}
      <div className="min-w-0 flex-1">
        <div
          title={typeof title === "string" ? title : undefined}
          className="truncate text-[14px] font-semibold tracking-[-0.01em] text-foreground"
        >
          {title}
        </div>
        {tags && <div className="mt-1 flex flex-wrap gap-1.5 empty:hidden">{tags}</div>}
        {meta && (
          <div
            title={typeof meta === "string" ? meta : undefined}
            className="mt-0.5 truncate text-[13px] text-muted"
          >
            {meta}
          </div>
        )}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
    </div>
  );
}

/** Square glyph for list items. */
export function SettingsGlyph({ children }: { children: ReactNode }) {
  return (
    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-secondary text-foreground/75 [&_svg]:size-[18px]">
      {children}
    </span>
  );
}

const TONE = {
  muted: "text-muted",
  success: "text-success-soft-foreground",
  warning: "text-warning-soft-foreground",
  danger: "text-danger-soft-foreground",
} as const;

const TAG_TONE = {
  muted: "bg-surface-secondary text-foreground/70",
  success: "bg-success/12 text-success-soft-foreground",
  warning: "bg-warning/12 text-warning-soft-foreground",
  danger: "bg-danger/12 text-danger-soft-foreground",
} as const;

/** Small status chip beside a title. */
export function SettingsTag({
  tone = "muted",
  children,
}: {
  tone?: keyof typeof TAG_TONE;
  children: ReactNode;
}) {
  return (
    <span
      className={cx(
        "inline-flex h-[22px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-[11.5px] font-semibold [&_svg]:size-3",
        TAG_TONE[tone],
      )}
    >
      {children}
    </span>
  );
}

/** Status or error line under a panel. Danger lines are announced. */
export function SettingsNote({
  tone = "muted",
  children,
  className,
}: {
  tone?: keyof typeof TONE;
  children: ReactNode;
  className?: string;
}) {
  return (
    <p
      role={tone === "danger" ? "alert" : "status"}
      className={cx("px-1 text-[13px] leading-relaxed", TONE[tone], className)}
    >
      {children}
    </p>
  );
}

/** Empty state inside a panel. */
export function SettingsEmpty({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-[4.25rem] items-center px-5 py-4 text-[14px] text-muted">
      {children}
    </div>
  );
}

export function SettingsSwitch({
  label,
  isSelected,
  isDisabled,
  onChange,
}: {
  label: string;
  isSelected: boolean;
  isDisabled?: boolean;
  onChange: (selected: boolean) => void;
}) {
  return (
    <Switch aria-label={label} isSelected={isSelected} isDisabled={isDisabled} onChange={onChange}>
      <Switch.Content>
        <span className="sr-only">{label}</span>
        <Switch.Control>
          <Switch.Thumb />
        </Switch.Control>
      </Switch.Content>
    </Switch>
  );
}
