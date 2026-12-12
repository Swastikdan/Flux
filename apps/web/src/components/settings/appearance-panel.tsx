/// Appearance settings: light, dark, or system theme, with app-shell swatches.
import { Check, Monitor, Moon, Sun } from "@keyline-icons/react";
import { useTheme } from "@/lib/use-theme";
import { cx } from "@/lib/cx";
import { SettingsPage, SettingsSection } from "@/components/settings/section";
import type { ThemePreference } from "@/theme";

const THEME_CHOICES: Array<{
  value: ThemePreference;
  label: string;
  icon: typeof Sun;
}> = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "Match system", icon: Monitor },
];

export function AppearancePanel() {
  const { preference, setPreference } = useTheme();
  return (
    <SettingsPage>
      <SettingsSection title="Theme" description="Reduced motion follows your system setting.">
        <div className="grid gap-3 sm:grid-cols-3" role="group" aria-label="Theme">
          {THEME_CHOICES.map((choice) => {
            const Icon = choice.icon;
            const selected = preference === choice.value;
            return (
              <button
                key={choice.value}
                type="button"
                aria-pressed={selected}
                onClick={() => setPreference(choice.value)}
                className={cx(
                  "group flex flex-col gap-3 rounded-2xl bg-surface p-3 text-left outline-offset-2 transition-[box-shadow,background-color] duration-150 focus-visible:outline-2 focus-visible:outline-focus",
                  selected ? "ring-2 ring-foreground" : "hover:bg-surface-secondary",
                )}
              >
                <ThemeSwatch mode={choice.value} />
                <span className="flex items-center justify-between gap-2 px-1 pb-0.5">
                  <span className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
                    <Icon size={14} aria-hidden className="text-muted" />
                    {choice.label}
                  </span>
                  {selected && (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-foreground text-background">
                      <Check size={11} strokeWidth={3} aria-hidden />
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}

/** A miniature of the app shell in each theme: top bar, poster row, accent. */
function ThemeSwatch({ mode }: { mode: ThemePreference }) {
  const pane = (dark: boolean) => (
    <span
      className={cx("flex flex-1 flex-col gap-1.5 p-2.5", dark ? "bg-[#060607]" : "bg-[#f5f5f5]")}
    >
      <span className={cx("h-1.5 w-1/3 rounded-full", dark ? "bg-[#2a2a2d]" : "bg-[#dcdcde]")} />
      <span className="mt-auto flex gap-1.5">
        {[0, 1, 2, 3].map((index) => (
          <span
            key={index}
            className={cx(
              "h-9 w-6 rounded-[3px]",
              index === 0 ? "bg-accent" : dark ? "bg-[#1c1c1f]" : "bg-[#e1e1e3]",
            )}
          />
        ))}
      </span>
    </span>
  );
  return (
    <span
      aria-hidden
      className="flex h-24 w-full overflow-hidden rounded-xl border border-border/70"
    >
      {mode === "system" ? (
        <>
          {pane(false)}
          {pane(true)}
        </>
      ) : (
        pane(mode === "dark")
      )}
    </span>
  );
}
