/**
 * One Movy download in the online downloads list: artwork, status/progress,
 * and pause/resume/retry/play/remove actions for its current state.
 */

import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useMovy } from "@/features/movy/movy-provider";
import type { MovyDownloadRecord } from "@/features/movy/lib/types";
import { cn } from "@/shared/lib/cn";
import { useColors } from "@/shared/theme";
import {
  Download,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  type NativeIcon,
} from "@/shared/ui/icons";
import { PosterImage } from "@/shared/ui/poster-image";

export function formatSize(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(0, Math.round(bytes / 1024))} KB`;
}

function statusLabel(record: MovyDownloadRecord) {
  if (record.status === "queued") return "Queued";
  if (record.status === "downloading") {
    const percent = Math.min(99, Math.round(record.progress * 100));
    return `${percent}%${record.expectedBytes ? ` · ${formatSize(record.bytes)} of ${formatSize(record.expectedBytes)}` : ""}`;
  }
  if (record.status === "paused") {
    return record.error ? `Paused · ${record.error}` : "Paused";
  }
  if (record.status === "verifying") return "Adding to library…";
  if (record.status === "completed") return "In library";
  return record.error || "Failed";
}

function IconAction({
  label,
  onPress,
  icon: Icon,
  danger = false,
}: {
  label: string;
  onPress: () => void;
  icon: NativeIcon;
  danger?: boolean;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className={cn(
        "h-9 w-9 items-center justify-center rounded-full bg-surface-secondary active:opacity-70",
        danger && "border-danger/30 bg-danger/10",
      )}
    >
      <Icon size={16} color={danger ? colors.danger : colors.ink} />
    </Pressable>
  );
}

/** `onRemove` confirms and removes the record (and its library file). */
export function DownloadRecordCard({
  record,
  onRemove: remove,
}: {
  record: MovyDownloadRecord;
  onRemove: (record: MovyDownloadRecord) => void;
}) {
  const colors = useColors();
  const router = useRouter();
  const movy = useMovy();
  return (
    <View className="gap-3 rounded-[18px] border border-border bg-surface p-3">
      <View className="flex-row gap-3">
        {record.poster ? (
          <View className="h-[84px] w-[56px] overflow-hidden rounded-lg bg-surface-secondary">
            <PosterImage source={{ uri: record.poster }} />
          </View>
        ) : (
          <View className="h-[84px] w-[56px] items-center justify-center rounded-lg bg-surface-secondary">
            <Download size={20} color={colors.muted} />
          </View>
        )}
        <View className="flex-1 gap-0.5">
          <Text className="font-archivo-bold text-[14px] text-foreground" numberOfLines={1}>
            {record.title}
          </Text>
          {record.display !== record.title ? (
            <Text className="font-archivo-regular text-[11px] text-muted" numberOfLines={1}>
              {record.display}
            </Text>
          ) : null}
          <Text className="font-archivo-regular text-[11px] text-muted" numberOfLines={1}>
            {record.quality}
          </Text>
          <Text
            className={cn(
              "mt-0.5 font-archivo-medium text-[11px]",
              record.status === "failed" ? "text-danger" : "text-muted",
            )}
            numberOfLines={2}
          >
            {statusLabel(record)}
          </Text>
        </View>
        <View className="gap-2">
          {record.status === "downloading" || record.status === "queued" ? (
            <IconAction label="Pause download" icon={Pause} onPress={() => void movy.pause(record.id)} />
          ) : null}
          {record.status === "paused" ? (
            <IconAction label="Resume download" icon={Play} onPress={() => void movy.resume(record.id)} />
          ) : null}
          {record.status === "failed" ? (
            <IconAction label="Retry download" icon={RotateCcw} onPress={() => void movy.retry(record.id)} />
          ) : null}
          {record.status === "completed" && record.libraryFileId != null ? (
            <IconAction
              label="Play downloaded file"
              icon={Play}
              onPress={() =>
                router.push({
                  pathname: "/player/[file-id]",
                  params: { "file-id": String(record.libraryFileId), offline: "1" },
                })
              }
            />
          ) : null}
          <IconAction
            label="Remove download"
            icon={Trash2}
            danger
            onPress={() => remove(record)}
          />
        </View>
      </View>
      {record.status === "downloading" || record.status === "paused" ? (
        <View className="h-1 overflow-hidden rounded-full bg-surface-secondary">
          <View
            className="h-full rounded-full bg-accent"
            style={{ width: `${Math.round(record.progress * 100)}%` }}
          />
        </View>
      ) : null}
      <View className="flex-row items-center justify-between">
        <Text className="font-archivo-regular text-[11px] text-muted">
          {record.accountUsername ? `Account ${record.accountUsername}` : ""}
        </Text>
        <Text className="font-archivo-regular text-[11px] text-muted">
          {record.bytes ? formatSize(record.bytes) : ""}
        </Text>
      </View>
    </View>
  );
}
