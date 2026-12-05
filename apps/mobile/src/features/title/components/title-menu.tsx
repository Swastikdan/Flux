/**
 * The ⋯ button in a title page's top-right corner and the action popover it
 * opens: details, watched state, library/collection membership, the online
 * playback switch, and hide/delete with confirmation.
 */
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useClient } from "@/core/client/client-provider";
import { hideTitle } from "@/core/content/hidden-titles";
import type { ItemCard } from "@/core/library/catalog-api";
import { useColors } from "@/shared/theme";
import { useAppDialog } from "@/shared/ui/app-dialog";
import { Eye, EyeOff, Globe, Info, Minus, MoreHorizontal, Plus, Trash2 } from "@/shared/ui/icons";
import { Tappable } from "@/shared/ui/tappable";
import { TitleMenuAction } from "@/features/title/components/title-menu-action";

export function TitleMenu({
  open,
  setOpen,
  item,
  isOffline,
  isSeriesWatched,
  remoteSaved,
  canSaveRemote,
  onlinePlayback,
  onDetails,
  onToggleWatched,
  onToggleSaved,
  onAddToCollection,
  back,
  setActionError,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  item: ItemCard;
  isOffline: boolean;
  isSeriesWatched: boolean;
  remoteSaved: boolean;
  /** An online title with remote detail can be added to the library. */
  canSaveRemote: boolean;
  /** The online playback switch, when the title has a TMDB match online. */
  onlinePlayback: { blocked: boolean; toggle: () => void } | null;
  onDetails: () => void;
  onToggleWatched: () => void;
  onToggleSaved: () => void;
  onAddToCollection: () => void;
  back: () => void;
  setActionError: (message: string) => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const showDialog = useAppDialog();
  const { api } = useClient();
  return (
    <>
      <Tappable
        feedback="button"
        haptic="light"
        accessibilityRole="button"
        accessibilityLabel="More title actions"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        className="absolute right-5 z-[99] h-11 w-11 items-center justify-center rounded-full border border-foreground/[0.15] bg-overlay/90"
        style={{ top: insets.top + 12 }}
        hitSlop={10}
      >
        <MoreHorizontal size={22} color={colors.ink} />
      </Tappable>
      {open && (
        <Pressable
          accessibilityLabel="Close title actions"
          onPress={() => setOpen(false)}
          className="absolute inset-0 z-[100] bg-black/30"
        />
      )}
      {open && (
        <View
          className="absolute right-5 z-[101] w-[236px] gap-2 rounded-2xl border border-border bg-surface-secondary p-3"
          style={{ top: insets.top + 64 }}
        >
          <TitleMenuAction
            icon={Info}
            label="Details"
            onPress={() => {
              onDetails();
              setOpen(false);
            }}
          />
          <TitleMenuAction
            icon={isSeriesWatched ? EyeOff : Eye}
            label={isSeriesWatched ? "Mark unwatched" : "Mark finished"}
            onPress={() => {
              onToggleWatched();
              setOpen(false);
            }}
          />
          {canSaveRemote && (
            <TitleMenuAction
              icon={remoteSaved ? Minus : Plus}
              label={remoteSaved ? "Remove from library" : "Add to library"}
              onPress={() => {
                onToggleSaved();
                setOpen(false);
              }}
            />
          )}
          {isOffline || remoteSaved ? (
            <TitleMenuAction icon={Plus} label="Add to collection" onPress={() => {
              setOpen(false);
              onAddToCollection();
            }} />
          ) : null}
          {onlinePlayback ? (
            <TitleMenuAction
              icon={Globe}
              label={onlinePlayback.blocked ? "Online playback available" : "Online playback unavailable"}
              onPress={() => {
                setOpen(false);
                onlinePlayback.toggle();
              }}
            />
          ) : null}
          <TitleMenuAction
            destructive
            icon={EyeOff}
            label="Remove this title"
            onPress={() => {
              setOpen(false);
              showDialog(
                "Remove this title?",
                "It will be hidden from Home, Search and Library. You can restore it later in Settings → Hidden titles.",
                [
                  {
                    text: "Remove",
                    style: "destructive",
                    onPress: () => {
                      void hideTitle(item)
                        .then(back)
                        .catch((e) => setActionError(String(e)));
                    },
                  },
                ],
              );
            }}
          />
          {isOffline && (
            <TitleMenuAction
              destructive
              icon={Trash2}
              label="Delete from device"
              onPress={() =>
                showDialog(
                  "Delete title?",
                  "This permanently deletes the video files from your device.",
                  [
                    {
                      text: "Delete",
                      style: "destructive",
                      onPress: () => {
                        void api
                          .deleteItem(item.id)
                          .then(back)
                          .catch((e) => setActionError(String(e)));
                      },
                    },
                  ],
                )
              }
            />
          )}
        </View>
      )}
    </>
  );
}
