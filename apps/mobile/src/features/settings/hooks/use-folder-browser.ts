/**
 * Drill-down state for the Media folders page: the open folder, its titles or
 * raw files, a paged slice of the list, and Android back handling that steps
 * out one level at a time. The scroll view resets to the top on each level.
 */

import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState, type RefObject } from "react";
import { BackHandler, type ScrollView } from "react-native";
import { localLibrary } from "@/core/library/local-runtime";

export function useFolderBrowser(scroll: RefObject<ScrollView | null>) {
  const [expandedFolder, setExpandedFolder] = useState<string | null>(null);
  const [folderLimit, setFolderLimit] = useState(50);
  const [folderFiles, setFolderFiles] = useState(false);
  useFocusEffect(
    useCallback(() => {
      if (!expandedFolder) return;
      const listener = BackHandler.addEventListener("hardwareBackPress", () => {
        if (folderFiles) setFolderFiles(false);
        else setExpandedFolder(null);
        return true;
      });
      return () => listener.remove();
    }, [expandedFolder, folderFiles]),
  );
  const folderKey = `${expandedFolder}:${folderFiles}`;
  const [previousFolderKey, setPreviousFolderKey] = useState(folderKey);
  if (previousFolderKey !== folderKey) {
    setPreviousFolderKey(folderKey);
    setFolderLimit(50);
  }
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [expandedFolder, folderFiles, scroll]);

  const folderRecords = localLibrary.state.records.filter(
    (record) => record.root === expandedFolder,
  );
  const folderTitles = [
    ...new Map(
      folderRecords.map((record) => [
        record.card.parentId ?? record.id,
        record,
      ]),
    ).values(),
  ];
  // A connected folder can hold thousands of files. Render a bounded page
  // instead of mounting every row inside this ScrollView at once.
  const folderList = folderFiles ? folderRecords : folderTitles;
  const visibleFolderList = folderList.slice(0, folderLimit);

  return {
    expandedFolder,
    setExpandedFolder,
    folderFiles,
    setFolderFiles,
    folderLimit,
    setFolderLimit,
    folderRecords,
    folderTitles,
    folderList,
    visibleFolderList,
    /** Step out of the file list, else out of the folder. */
    back: () => {
      if (folderFiles) setFolderFiles(false);
      else setExpandedFolder(null);
    },
  };
}

export type FolderBrowser = ReturnType<typeof useFolderBrowser>;
