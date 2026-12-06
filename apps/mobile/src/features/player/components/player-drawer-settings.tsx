/**
 * Settings page of the player drawer: background play, server quality, speed,
 * sleep timer, extra session actions and subtitle timing/size/position.
 */
import { useClient } from "@/core/client/client-provider";
import type { Playability } from "@/core/library/catalog-api";
import type { SleepChoice } from "@/features/player/hooks/use-sleep-timer";
import { triggerHaptic } from "@/shared/lib/haptics";
import { useColors } from "@/shared/theme";
import { Minus, Plus } from "@/shared/ui/icons";
import { ToggleSwitch } from "@/shared/ui/toggle-switch";
import { Pressable, Text, View } from "react-native";
import { SheetChips, SheetSection } from "@/features/player/components/player-sheet";

/** Subtitle placement presets: vertical percentage and the stored side. */
const SUBTITLE_PLACEMENTS = [
  { key: "top", label: "Top", value: 12, side: "top" },
  { key: "center", label: "Center", value: 50, side: "bottom" },
  { key: "lower", label: "Lower", value: 75, side: "bottom" },
  { key: "bottom", label: "Bottom", value: 88, side: "bottom" },
] as const;

const SLEEP_CHOICES = [
  ["off", "Off"],
  [15, "15 min"],
  [30, "30 min"],
  [60, "60 min"],
  ["end", "End of video"],
] as const;

export interface PlayerDrawerSettingsProps {
  /** Flux Server titles only: the qualities the server can stream. */
  quality?: {
    options: NonNullable<Playability["qualities"]>;
    selected: string;
    choose: (quality: string) => void;
  };
  subtitles: { position: number; setPosition: (position: number) => void };
  setPlaybackRate: (rate: number) => void;
  sleep: { choice: SleepChoice; choose: (choice: SleepChoice) => void };
  extraActions?: { label: string; onPress: () => void }[];
}

function DrawerToggle({
  label,
  hint,
  value,
  onValueChange,
  accessibilityLabel,
}: {
  label: string;
  hint: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  accessibilityLabel: string;
}) {
  return (
    <View className="flex-row items-center justify-between gap-3 px-4 py-3">
      <View className="flex-1">
        <Text className="text-foreground text-[14px] font-semibold">
          {label}
        </Text>
        <Text className="mt-0.5 text-foreground/45 text-[12px]">{hint}</Text>
      </View>
      <ToggleSwitch
        value={value}
        onValueChange={onValueChange}
        accessibilityLabel={accessibilityLabel}
      />
    </View>
  );
}

export function PlayerDrawerSettings({
  quality,
  subtitles,
  setPlaybackRate,
  sleep,
  extraActions,
  close,
}: PlayerDrawerSettingsProps & { close: () => void }) {
  const colors = useColors();
  const { preferences, updatePreferences } = useClient();
  const { position: subVertical, setPosition: setSubVertical } = subtitles;
  const nudgeSubtitles = (nextVal: number) => {
    triggerHaptic("selection");
    setSubVertical(nextVal);
    updatePreferences({
      subtitlePosition: nextVal < 50 ? "top" : "bottom",
    });
  };
  return (
    <>
      <SheetSection label="Playback" />
      <View className="mx-5 mt-2 overflow-hidden rounded-xl border border-foreground/10 bg-foreground/[0.04]">
        <DrawerToggle
          label="Background play"
          hint="Keep audio when you leave the app"
          value={preferences.backgroundPlay}
          onValueChange={(value) => updatePreferences({ backgroundPlay: value })}
          accessibilityLabel="Background play"
        />
      </View>
      {quality && (
        <SheetChips
          label="Quality"
          options={quality.options.map((option) => ({
            key: option.id,
            label: option.id === "original" ? "Original" : option.label,
            active: quality.selected === option.id,
            onPress: () => quality.choose(option.id),
          }))}
        />
      )}
      <SheetChips
        label="Speed"
        options={[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => ({
          key: String(rate),
          label: `${rate}×`,
          active: preferences.playbackRate === rate,
          onPress: () => {
            setPlaybackRate(rate);
          },
        }))}
      />

      <SheetChips
        label="Sleep timer"
        options={SLEEP_CHOICES.map(([choice, label]) => ({
          key: String(choice), label, active: sleep.choice === choice,
          onPress: () => sleep.choose(choice),
        }))}
      />
      {extraActions?.map((action) => (
        <Pressable key={action.label} accessibilityRole="button" className="mx-5 my-1 min-h-[48px] justify-center rounded-xl bg-surface px-4"
          onPress={() => { close(); action.onPress(); }}>
          <Text className="font-archivo-medium text-foreground">{action.label}</Text>
        </Pressable>
      ))}

      <SheetSection label="Subtitles" />
      <SheetChips
        label={
          preferences.subtitleOffset === 0
            ? "Timing"
            : `Timing ${preferences.subtitleOffset > 0 ? "+" : ""}${preferences.subtitleOffset.toFixed(1)}s`
        }
        options={[
          {
            key: "earlier",
            label: "−0.5s",
            onPress: () =>
              updatePreferences({
                subtitleOffset: preferences.subtitleOffset - 0.5,
              }),
          },
          {
            key: "reset",
            label: "Reset",
            active: preferences.subtitleOffset === 0,
            onPress: () => updatePreferences({ subtitleOffset: 0 }),
          },
          {
            key: "later",
            label: "+0.5s",
            onPress: () =>
              updatePreferences({
                subtitleOffset: preferences.subtitleOffset + 0.5,
              }),
          },
        ]}
      />
      <SheetChips
        label="Size"
        options={[18, 22, 28, 34].map((size) => ({
          key: String(size),
          label: `${size}`,
          active: preferences.subtitleSize === size,
          onPress: () => updatePreferences({ subtitleSize: size }),
        }))}
      />
      <View className="flex-row items-center justify-between px-5 pt-[18px]">
        <View>
          <Text className="text-foreground text-[14px] font-semibold">
            Position
          </Text>
          <Text className="text-foreground text-[18px] font-bold mt-1">
            {subVertical}%
          </Text>
        </View>
        <View className="flex-row gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Move subtitles higher"
            onPress={() => nudgeSubtitles(Math.max(8, subVertical - 6))}
            className="w-12 h-12 rounded-full bg-foreground/10 items-center justify-center active:opacity-60"
          >
            <Minus size={18} color={colors.ink} strokeWidth={2.4} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Move subtitles lower"
            onPress={() => nudgeSubtitles(Math.min(92, subVertical + 6))}
            className="w-12 h-12 rounded-full bg-foreground/10 items-center justify-center active:opacity-60"
          >
            <Plus size={18} color={colors.ink} strokeWidth={2.4} />
          </Pressable>
        </View>
      </View>
      <SheetChips
        label="Placement"
        options={SUBTITLE_PLACEMENTS.map((placement) => ({
          key: placement.key,
          label: placement.label,
          active: subVertical === placement.value,
          onPress: () => {
            setSubVertical(placement.value);
            updatePreferences({ subtitlePosition: placement.side });
          },
        }))}
      />
    </>
  );
}
