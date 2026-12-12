"use client";

import { qualityText } from "@videojs/core/i18n/text/menu";
import { Menu } from "@videojs/react";
import { Text as TextPrimitive } from "@videojs/react";
import { SwitchesIcon as SwitchesIconPrimitive } from "@videojs/react/icons/neutral";
import { QualityRadioGroup } from "@videojs/react/ui/quality-radio-group";

import { MenuChevron } from "@/components/videojs/ui/menu-chevron";
import {
  menuBackItemClass,
  menuContentClass,
  menuIconClass,
  menuOptionsClass,
  menuTriggerClass,
  menuTriggerClassWithAvailability,
} from "@/components/videojs/ui/menu-styles";
import { RadioItem } from "@/components/videojs/ui/radio-item";

export type QualityMenuProps = Omit<Menu.RootProps, "children">;

export function QualityMenu({ ...props }: QualityMenuProps = {}) {
  return (
    <Menu.Root {...props}>
      <QualityRadioGroup.Root>
        <Menu.Trigger className={menuTriggerClassWithAvailability}>
          <SwitchesIconPrimitive className={menuIconClass} />
          <TextPrimitive token={qualityText.key}>{qualityText.text}</TextPrimitive>
          <span className={"ms-auto inline-flex min-w-0 items-center gap-1 ps-2"}>
            <QualityRadioGroup.Value className={"max-w-24 truncate opacity-65"} />
            <MenuChevron />
          </span>
        </Menu.Trigger>
        <Menu.Content className={menuContentClass}>
          <Menu.Item className={menuBackItemClass}>
            <MenuChevron back />
            <TextPrimitive token={qualityText.key}>{qualityText.text}</TextPrimitive>
          </Menu.Item>
          <Menu.Separator
            className={
              "my-1 block border-b border-media-border media-high-contrast:border-media-foreground/25"
            }
          />
          <QualityRadioGroup.Options
            className={menuOptionsClass}
            renderItem={(props, item) => (
              <RadioItem {...props}>
                <span>
                  <span>{item.label}</span>
                  {item.tier ? (
                    <sup
                      className={"ps-0.5 pt-px text-media-xs font-semibold leading-none opacity-70"}
                    >
                      {item.tier}
                    </sup>
                  ) : null}
                </span>
                {item.badge ? (
                  <span
                    className={
                      "rounded-media-control bg-media-accent px-1.5 text-media-xs font-semibold"
                    }
                  >
                    {item.badge}
                  </span>
                ) : null}
              </RadioItem>
            )}
          ></QualityRadioGroup.Options>
        </Menu.Content>
      </QualityRadioGroup.Root>
    </Menu.Root>
  );
}

export interface ServerQuality {
  id: string;
  label: string;
  height: number | null;
  bitrate: number | null;
}

function bitrateLabel(bitrate: number | null): string {
  if (!bitrate) return "";
  return bitrate >= 1_000_000
    ? `${(bitrate / 1_000_000).toFixed(1).replace(/\.0$/, "")} Mbps`
    : `${Math.round(bitrate / 1000)} kbps`;
}

/// Qualities the Flux server can convert this title to. Picking a lower one
/// restarts playback from the current position as a scaled live stream.
export function ServerQualityMenu({
  qualities,
  selected,
  onSelect,
  ...props
}: Omit<Menu.RootProps, "children"> & {
  qualities: ServerQuality[];
  selected: string;
  onSelect: (quality: string) => void;
}) {
  const current = qualities.find((quality) => quality.id === selected) ?? qualities[0];
  return (
    <Menu.Root {...props}>
      <Menu.Trigger className={menuTriggerClass}>
        <SwitchesIconPrimitive className={menuIconClass} />
        <TextPrimitive token={qualityText.key}>{qualityText.text}</TextPrimitive>
        <span className={"ms-auto inline-flex min-w-0 items-center gap-1 ps-2"}>
          <span className={"max-w-24 truncate opacity-65"}>
            {current?.id === "original" ? "Original" : current?.label}
          </span>
          <MenuChevron />
        </span>
      </Menu.Trigger>
      <Menu.Content className={menuContentClass}>
        <Menu.Item className={menuBackItemClass}>
          <MenuChevron back />
          <TextPrimitive token={qualityText.key}>{qualityText.text}</TextPrimitive>
        </Menu.Item>
        <Menu.Separator
          className={
            "my-1 block border-b border-media-border media-high-contrast:border-media-foreground/25"
          }
        />
        <Menu.RadioGroup
          value={current?.id ?? "original"}
          onValueChange={(value) => {
            if (value !== selected) onSelect(String(value));
          }}
          className="flex flex-col gap-0.5"
        >
          {qualities.map((quality) => (
            <RadioItem key={quality.id} value={quality.id}>
              <span className="flex-1 truncate text-xs">{quality.label}</span>
              {quality.bitrate ? (
                <span className="shrink-0 ps-2 text-[10px] opacity-60">
                  {bitrateLabel(quality.bitrate)}
                </span>
              ) : null}
            </RadioItem>
          ))}
        </Menu.RadioGroup>
      </Menu.Content>
    </Menu.Root>
  );
}
