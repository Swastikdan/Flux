import { SwipePager, usePagerGestureBoundary } from "@/shared/ui/swipe-pager";
import { PageHeader } from "@/shared/ui/page-header";
import { triggerHaptic } from "@/shared/lib/haptics";
import { useAppDialog } from "@/shared/ui/app-dialog";
import { useRouter } from "expo-router";
import { useEffect,useMemo,useState } from "react";
import {
FlatList,
ScrollView,
Modal,
Pressable,
Text,
View,
} from "react-native";
import { SafeAreaView } from "@/shared/ui/safe-area-view";
import type { ItemCard } from "@flux/api-client/types";
import { useClient } from "@/core/client/client-provider";
import { cn } from "@/shared/lib/cn";
import { useColors } from "@/shared/theme";
import { Film, Tv } from "@/shared/ui/icons";
import { Notice } from "@/shared/ui/notice";
import { addLocalFiles } from "@/features/library/lib/import-local-files";
import { IdentifyTitle } from "@/features/library-report/components/identify-title";
import { ReportAction } from "@/features/library-report/components/report-action";
import { PosterImage } from "@/shared/ui/poster-image";

export function LibraryReportScreen() {
  const { dismissTo, push } = useRouter();
  const filterBoundary = usePagerGestureBoundary();
  const showDialog = useAppDialog();
  const colors = useColors();
  const { api, runtime } = useClient();
  const [, update] = useState(0);
  const [filter, setFilter] = useState<"all" | "review" | "files">("all");
  const filters = ["all", "review", "files"] as const;
  const [editing, setEditing] = useState<ItemCard | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => runtime.subscribe(() => update((n) => n + 1)), [runtime]);
  const reports = { all: api.report("all"), review: api.report("review"), files: api.report("files") };
  const all = reports.all;
  const filesByTitle = useMemo(() => {
    const files = new Map<number, ReturnType<typeof api.titleFile>>();
    for (const item of all) files.set(item.id, api.titleFile(item.id));
    return files;
  }, [api, all]);
  async function add() {
    setBusy(true);
    setMessage("");
    try {
      await addLocalFiles();
    } catch (e) {
      if (!/cancel/i.test(String(e))) setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove(item: ItemCard) {
    try {
      await api.removeTitle(item.id);
    } catch (e) {
      setMessage(String(e));
    }
  }
  return (
    <View className="flex-1 bg-background">
          <View className="px-5 pt-4 pb-3 gap-3.5">
            <View className="flex-row items-center justify-between">
              <PageHeader title="Library report" onBack={() => dismissTo("/settings")} className="flex-1 p-0" />
              <ReportAction
                label={busy ? "Adding…" : "+ Add"}
                disabled={busy}
                onPress={() => void add()}
              />
            </View>
            <Text className="text-[14px] leading-[21px] font-archivo-regular text-muted">
              Manage videos and title matches.
            </Text>
            <ReportAction label="Reconnect missing folders or files" onPress={() => push("/library-recovery")} />
            <ScrollView {...filterBoundary} horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" className="h-[46px] rounded-full bg-surface-secondary" contentContainerStyle={{ flexGrow: 1, padding: 3 }}>
              {filters.map((f) => (
                <Pressable
                  key={f}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: filter === f }}
                  onPress={() => { triggerHaptic("selection"); setFilter(f); }}
                  className={cn(
                    "flex-grow rounded-full px-4 items-center justify-center",
                    filter === f
                      ? "bg-foreground"
                      : "bg-transparent",
                  )}
                >
                  <Text className={cn("text-[13px] font-archivo-medium", filter === f ? "text-background" : "text-muted")}>
                    {f === "all"
                      ? `All titles (${all.length})`
                      : f === "files"
                        ? "Files"
                        : "Review"}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            {!!message && <Notice message={message} />}
          </View>
      <SwipePager pageKeys={filters} index={filters.indexOf(filter)} onChange={index => { triggerHaptic("selection"); setFilter(filters[index]!); }} renderPage={index => <FlatList
        data={reports[filters[index]!]}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={{ padding: 20, paddingBottom: 30, gap: 12 }}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <Text className="text-[14px] leading-[21px] font-archivo-regular text-muted">
            {filters[index] === "review"
              ? "No titles need attention."
              : "No titles yet. Add a video here, or connect a folder in Settings."}
          </Text>
        }
        renderItem={({ item }) => {
          const record = filesByTitle.get(item.id);
          return (
            <View className="gap-3 rounded-[12px] bg-surface p-3.5">
              <View className="flex-row gap-3.5">
                {item.poster ? (
                  <View className="h-[90px] w-[60px] overflow-hidden rounded-[6px] bg-surface-secondary">
                    <PosterImage source={{ uri: item.poster }} />
                  </View>
                ) : (
                  <View className="h-[90px] w-[60px] items-center justify-center rounded-[6px] bg-surface-secondary">
                    {item.kind === "series" ? <Tv size={24} color={colors.quiet} /> : <Film size={24} color={colors.quiet} />}
                  </View>
                )}
                <View className="flex-1 gap-1.5">
                  <Text
                    className="text-[16px] font-archivo-bold text-foreground"
                    numberOfLines={2}
                  >
                    {item.name}
                  </Text>
                  <Text className="text-[12px] leading-[18px] font-archivo-regular text-muted">
                    {item.kind === "series"
                      ? "TV show"
                      : item.kind === "episode"
                        ? "TV episode"
                        : "Movie"}
                    {item.year ? ` · ${item.year}` : ""}
                  </Text>
                  <Text
                    className={cn(
                      "text-[12px] leading-[18px] font-archivo-regular",
                      // Warning only after identification has finished
                      // without a match or failed outright. While a hydrate
                      // is still running (metadataAt untouched) show a
                      // neutral progress line instead of yellow text.
                      item.matchStatus !== "matched" && record?.metadataAt
                        ? "text-warning"
                        : "text-muted",
                    )}
                  >
                    {item.matchStatus === "matched"
                      ? "Identified with TMDB"
                      : record && !record.metadataAt && !record.metadataError
                        ? "Identifying…"
                        : "Choose the correct title"}
                  </Text>
                  <Text
                    className="text-[11px] text-muted"
                    numberOfLines={1}
                  >
                    {record?.name}
                  </Text>
                </View>
              </View>
              {!!record?.metadataError && (
                <Text className="text-[12px] leading-[18px] font-archivo-regular text-warning">
                  {record.metadataError}
                </Text>
              )}
              <View className="flex-row gap-2">
                <View className="flex-1">
                  <ReportAction
                    label="Identify / edit"
                    subtle
                    onPress={() => setEditing(item)}
                  />
                </View>
                <ReportAction
                  label="Remove"
                  subtle
                  onPress={() =>
                    showDialog(
                      "Remove this title?",
                      "It will stay excluded from folder scans. The video file will stay untouched.",
                      [
                        {
                          text: "Remove",
                          style: "destructive",
                          onPress: () => void remove(item),
                        },
                      ],
                    )
                  }
                />
              </View>
            </View>
          );
        }}
        showsVerticalScrollIndicator={false}
      />} />
      <Modal
        visible={!!editing}
        animationType="slide"
        onRequestClose={() => setEditing(null)}
      >
        <SafeAreaView className="flex-1 bg-background">
          {editing && (
            <IdentifyTitle
              key={editing.id}
              item={editing}
              close={() => setEditing(null)}
            />
          )}
        </SafeAreaView>
      </Modal>
    </View>
  );
}
