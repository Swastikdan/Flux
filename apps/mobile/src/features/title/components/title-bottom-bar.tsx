/**
 * The fixed bottom area of a title page when not selecting episodes: a
 * blocked-playback notice, an "online playback unavailable" pill, or the
 * play action bar, each with the trailer/download secondary controls.
 */
import { Button as NativeButton } from "heroui-native/button";
import type React from "react";
import { Linking, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { TitleDetail } from "@/core/library/catalog-api";
import { useServerDownloads } from "@/core/server/server-download-provider";
import { DownloadButton, type DownloadButtonState } from "@/features/movy/components/download-button";
import { control, useColors } from "@/shared/theme";
import { EyeOff, Film, Globe } from "@/shared/ui/icons";
import { TitleActionBar } from "@/features/title/components/title-action-bar";

/**
 * Icon controls beside the play action: YouTube trailer, online movie
 * download and Flux Server download, each shown only when it applies.
 */
export function TitleSecondaryActions({
  detail,
  online,
  movieDownload,
  setActionError,
}: {
  detail: TitleDetail;
  online: boolean;
  /** Online (Movy) download of a movie, when the title supports one. */
  movieDownload: { state: DownloadButtonState; progress: number; onPress: () => void } | null;
  setActionError: (message: string) => void;
}) {
  const colors = useColors();
  const serverDownloads = useServerDownloads();
  const item = detail.item;
  return (
    <View className="flex-row gap-2">
      {detail.trailer?.provider?.toLowerCase() === "youtube" ? (
        <NativeButton
          variant="secondary"
          size="lg"
          isIconOnly
          accessibilityLabel="Watch trailer"
          className="rounded-full bg-surface"
          style={{ width: control.height, height: control.height }}
          isDisabled={!online}
          onPress={() => {
            void Linking.openURL(
              `https://www.youtube.com/watch?v=${encodeURIComponent(detail.trailer!.key)}`,
            ).catch((e) => setActionError(String(e)));
          }}
        >
          <Film size={22} color={colors.ink} />
        </NativeButton>
      ) : null}
      {movieDownload ? (
        <DownloadButton
          state={movieDownload.state}
          progress={movieDownload.progress}
          size={control.height}
          onPress={movieDownload.onPress}
        />
      ) : null}
      {item?.source === "server" && item.fileId != null ? (
        <DownloadButton
          state={serverDownloads.stateFor(item.fileId)}
          progress={serverDownloads.progressFor(item.fileId)}
          size={control.height}
          accessibilityLabel="Download from Flux Server"
          onPress={() => void serverDownloads.toggle(item)}
        />
      ) : null}
    </View>
  );
}

export function TitleBottomBar({
  pageInset,
  blockedMessage,
  onlineUnavailable,
  label,
  disabled,
  onPlay,
  secondary,
}: {
  pageInset: number;
  /** Kids & Family or unreleased: replaces the bar with this message. */
  blockedMessage: string | null;
  /** Online playback is switched off and nothing local can play. */
  onlineUnavailable: boolean;
  label: string;
  disabled: boolean;
  onPlay: () => void;
  secondary: React.ReactNode;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  if (blockedMessage != null) {
    return (
      <View
        className="absolute bottom-0 left-0 right-0 border-t border-t-border bg-background px-5 pt-4"
        style={{ paddingBottom: Math.max(insets.bottom, 14), paddingHorizontal: pageInset }}
      >
        <View className="flex-row items-center gap-3 rounded-2xl bg-surface px-4 py-3">
          <EyeOff size={20} color={colors.muted} />
          <Text className="flex-1 font-archivo-regular text-[13px] leading-[19px] text-muted">
            {blockedMessage}
          </Text>
        </View>
      </View>
    );
  }
  if (onlineUnavailable) {
    return (
      <View
        className="absolute bottom-0 left-0 right-0 flex-row items-center gap-3 border-t border-t-border bg-background px-5 pt-3"
        style={{ paddingBottom: Math.max(insets.bottom, 14), paddingHorizontal: pageInset }}
      >
        <View
          className="flex-1 flex-row items-center gap-3 rounded-full bg-surface px-4"
          style={{ minHeight: control.height }}
        >
          <Globe size={18} color={colors.muted} />
          <Text className="flex-1 font-archivo-medium text-[13px] text-muted" numberOfLines={2}>
            Online playback unavailable
          </Text>
        </View>
        {secondary}
      </View>
    );
  }
  return (
    <TitleActionBar
      label={label}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPlay}
      secondary={secondary}
    />
  );
}
