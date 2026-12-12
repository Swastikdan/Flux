import { describe, expect, test } from "bun:test";
import { parseSubtitleResults, type SubtitleSearchResult } from "../src/subtitle";
import fixtures from "../fixtures/subtitles.json";

interface Case {
  name: string;
  language: string | null;
  limit: number;
  payload: unknown;
  expected: SubtitleSearchResult[];
}

describe("shared subtitle fixtures", () => {
  for (const entry of fixtures.cases as unknown as Case[]) {
    test(entry.name, () => {
      expect(
        parseSubtitleResults(entry.payload, { language: entry.language, limit: entry.limit }),
      ).toEqual(entry.expected);
    });
  }
});
