import { describe, expect, test } from "bun:test";
import { parseMediaName, type LibraryKind } from "../src/index";
import fixtures from "../fixtures/filenames.json";

interface Expected {
  title?: string;
  year?: number | null;
  season?: number | null;
  episode?: number | null;
  episodeEnd?: number | null;
  explicitId?: number | null;
  episodeTitle?: string | null;
}

describe("shared filename fixtures", () => {
  for (const entry of fixtures.cases as {
    name: string;
    path: string;
    kind: LibraryKind;
    expected: Expected;
  }[]) {
    test(entry.name, () => {
      const parsed = parseMediaName(entry.path, entry.kind);
      for (const [key, value] of Object.entries(entry.expected)) {
        expect(parsed[key as keyof typeof parsed], `${entry.path} ${key}`).toEqual(value);
      }
    });
  }
});
