/**
 * File-system access for the on-device library: walking a picked folder (or a
 * single picked file) into `LocalFile` entries, and display names for URIs.
 */

import { Directory, File } from "expo-file-system";
import type { LocalFile, LocalRoot } from "@flux/local-library/library";

/** The last path segment of a file or folder URI, percent-decoded when possible. */
export function displayName(uri: string) {
  uri = uri.replace(/\/+$/, "");
  try {
    return decodeURIComponent(uri.split("/").at(-1)!).split("/").at(-1)!;
  } catch {
    return uri.split("/").at(-1)!;
  }
}

/**
 * Every file under a library root, skipping sample/extras/trailer folders.
 * Yields to the event loop between directories and every 40 files.
 */
export async function walk(root: LocalRoot): Promise<LocalFile[]> {
  const files: LocalFile[] = [];
  if (root.singleFile) {
    const file = new File(root.uri);
    const info = file.info();
    if (!info.exists) throw new Error("File access is unavailable");
    return [
      {
        uri: file.uri,
        name: displayName(file.uri),
        relativePath: displayName(file.uri),
        size: info.size || 0,
        modified: info.modificationTime || 0,
      },
    ];
  }
  const pending = [{ directory: new Directory(root.uri), path: "" }];
  const visited = new Set<string>();
  let inspected = 0;
  while (pending.length) {
    const { directory, path } = pending.pop()!;
    if (visited.has(directory.uri)) continue;
    visited.add(directory.uri);
    // Let UI and player events run between directories, including large libraries.
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (const entry of directory.list()) {
      const name = displayName(entry.uri);
      const relativePath = path ? `${path}/${name}` : name;
      if (entry instanceof Directory) {
        if (!/^(sample|extras?|trailers?|featurettes?)$/i.test(name))
          pending.push({ directory: entry, path: relativePath });
      } else {
        // Yield inside huge folders too, so stat-ing thousands of files
        // never blocks a frame.
        if (++inspected % 40 === 0)
          await new Promise((resolve) => setTimeout(resolve, 0));
        const info = entry.info();
        if (!info.exists) throw new Error(`Cannot read ${relativePath}`);
        files.push({
          uri: entry.uri,
          name,
          relativePath,
          directoryUri: directory.uri,
          size: info.size || 0,
          modified: info.modificationTime || 0,
        });
      }
    }
  }
  return files;
}

export async function deleteFile(uri: string): Promise<void> {
  await new File(uri).delete();
}
