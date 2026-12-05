/**
 * The Media folders page: open an external video, add/remove library folders,
 * and browse a folder's titles or files (paged by `useFolderBrowser`).
 */

import { Directory } from "expo-file-system";
import { useRouter } from "expo-router";
import { useClient } from "@/core/client/client-provider";
import { familyAllows } from "@/core/content/audience";
import { displayName, localLibrary } from "@/core/library/local-runtime";
import type { FolderBrowser } from "@/features/settings/hooks/use-folder-browser";
import type { SettingsActions } from "@/features/settings/lib/settings-actions";
import { useAppDialog } from "@/shared/ui/app-dialog";
import { Button } from "@/shared/ui/button";
import { Play } from "@/shared/ui/icons";
import { SettingsGroup, SettingsRow } from "@/features/settings/components/settings-row";

export function FolderSettings({
  busy,
  action,
  browser,
}: Pick<SettingsActions, "busy" | "action"> & { browser: FolderBrowser }) {
  const showDialog = useAppDialog();
  const { push } = useRouter();
  const { preferences } = useClient();
  const {
    expandedFolder,
    setExpandedFolder,
    folderFiles,
    setFolderFiles,
    folderLimit,
    setFolderLimit,
    folderRecords,
    folderList,
    visibleFolderList,
  } = browser;
  const hasLocal = preferences.mode !== "online";
  const pickFolder = async (kind: "movies" | "tv") => {
    const folder = await Directory.pickDirectoryAsync();
    await localLibrary.addRoot({
      uri: folder.uri,
      name: displayName(folder.uri),
      kind,
    });
  };
  const addFolder = () => {
    showDialog(
      "Add media folder",
      "Choose what kind of videos are in this folder, then pick it in Android’s file picker and allow Flux to access it.",
      [
        {
          text: "Movies",
          onPress: () => void action(() => pickFolder("movies")),
        },
        {
          text: "TV shows",
          onPress: () => void action(() => pickFolder("tv")),
        },
      ],
    );
  };
  return (
    <>
      <SettingsGroup>
        <SettingsRow title="Open a video" icon={Play} navigation onPress={() => push("/external-player")} />
      </SettingsGroup>
      {hasLocal && (!expandedFolder ? (
        <>
          <Button
            label="Add media folder"
            testID="add-media-folder"
            disabled={busy}
            onPress={() => addFolder()}
          />
          <SettingsGroup>
            {localLibrary.state.roots
              .filter((r) => !r.singleFile)
              .map((root) => {
                const records = localLibrary.state.records.filter(
                  (r) => r.root === root.uri,
                );
                const count = new Set(
                  records.map((r) => r.card.parentId ?? r.id),
                ).size;
                return (
                  <SettingsRow
                    key={root.uri}
                    navigation
                    title={root.name || displayName(root.uri)}
                    subtitle={`${count} ${count === 1 ? "title" : "titles"} · ${records.length} files`}
                    onPress={() => setExpandedFolder(root.uri)}
                  />
                );
              })}
          </SettingsGroup>
        </>
      ) : (
        <>
          {!folderFiles && (
            <SettingsGroup>
              <SettingsRow
                navigation
                title="All files"
                subtitle={`${folderRecords.length} videos in this folder`}
                onPress={() => setFolderFiles(true)}
              />
            </SettingsGroup>
          )}
          <SettingsGroup>
            {visibleFolderList.map((record) => (
              <SettingsRow
                key={record.id}
                navigation
                title={
                  folderFiles
                    ? record.file.name
                    : record.card.parentTitle || record.card.name
                }
                subtitle={folderFiles ? record.card.name : undefined}
                onPress={() =>
                  folderFiles && familyAllows(record.certification ?? record.card.certification, preferences.familyLevel, preferences.familyBlockUnrated) ? push({
                    pathname: "/player/[file-id]",
                    params: { "file-id": String(record.id), offline: "1" },
                  }) : push({
                    pathname: "/item/[id]",
                    params: {
                      id: folderFiles
                        ? record.card.publicId
                        : record.card.parentPublicId ||
                          record.card.publicId,
                    },
                  })
                }
              />
            ))}
          </SettingsGroup>
          {folderList.length > folderLimit && (
            <Button
              label={`Show more (${folderList.length - folderLimit} remaining)`}
              onPress={() => setFolderLimit((limit) => limit + 50)}
            />
          )}
          {!folderFiles && (
            <>
              <Button
                label="Add media folder"
                disabled={busy}
                onPress={() => addFolder()}
              />
              <Button
                label="Remove from the library"
                disabled={busy}
                onPress={() =>
                  showDialog(
                    "Remove folder?",
                    "Your original videos will stay untouched.",
                    [
                      {
                        text: "Remove",
                        style: "destructive",
                        onPress: () =>
                          void action(async () => {
                            await localLibrary.removeRoot(expandedFolder);
                            setExpandedFolder(null);
                          }),
                      },
                    ],
                  )
                }
              />
            </>
          )}
        </>
      ))}
    </>
  );
}
