import { expect, test } from "bun:test";
import { parseTitleKey, seriesKeyOf, slug, titleKey } from "@flux/sync-client/keys";
import { invalidRecord, newer } from "@flux/sync-client/protocol";
import { normalizeBackendUrl } from "@flux/sync-client/client";

test("title keys prefer TMDB identity and fall back to normalized names", () => {
  expect(titleKey({ kind: "movie", tmdbId: 603, name: "The Matrix" })).toBe("tmdb:movie:603");
  expect(titleKey({ kind: "series", tmdbId: 1399 })).toBe("tmdb:tv:1399");
  expect(titleKey({ kind: "episode", seriesTmdbId: 1399, season: 1, episode: 2 })).toBe("tmdb:tv:1399:s1e2");
  expect(titleKey({ kind: "episode", seriesName: "Amélie & Co.", season: 0, episode: 3 })).toBe("name:tv:amelie-and-co:s0e3");
  expect(titleKey({ kind: "movie", name: "  The Matrix! ", year: 1999 })).toBe("name:movie:the-matrix:1999");
  expect(titleKey({ kind: "episode", seriesTmdbId: 1, season: 1, episode: null })).toBeNull();
  expect(titleKey({ kind: "movie", name: "!!!" })).toBeNull();
  expect(slug("Ünïcödé — Title")).toBe("unicode-title");
});

test("title keys parse back", () => {
  expect(parseTitleKey("tmdb:tv:1399:s1e2")).toEqual({ source: "tmdb", media: "tv", id: "1399", season: 1, episode: 2 });
  expect(parseTitleKey("name:movie:x:1999")).toEqual({ source: "name", media: "movie", id: "x", year: 1999 });
  expect(parseTitleKey("other:tv:1")).toBeNull();
  expect(seriesKeyOf("tmdb:tv:1399:s1e2")).toBe("tmdb:tv:1399");
  expect(seriesKeyOf("tmdb:movie:1")).toBeNull();
});

test("record validation and last-writer-wins ordering", () => {
  expect(invalidRecord({ kind: "progress", key: "k", value: {}, updatedAt: 1 })).toBeNull();
  expect(invalidRecord({ kind: "progress", key: "k", deleted: true, value: null, updatedAt: 1 })).toBeNull();
  expect(invalidRecord({ kind: "Progress", key: "k", value: 1, updatedAt: 1 })).not.toBeNull();
  expect(invalidRecord({ kind: "p", key: "k", updatedAt: 1 })).not.toBeNull();
  expect(invalidRecord({ kind: "p", key: "k", value: 1, updatedAt: Number.NaN })).not.toBeNull();
  expect(newer({ updatedAt: 2 }, { updatedAt: 1 })).toBe(true);
  expect(newer({ updatedAt: 1, deviceId: "b" }, { updatedAt: 1, deviceId: "a" })).toBe(true);
  expect(newer({ updatedAt: 1, deviceId: "a" }, { updatedAt: 1, deviceId: "a" })).toBe(false);
});

test("backend URLs must be HTTPS except on loopback", () => {
  expect(normalizeBackendUrl("sync.example.com/")).toBe("https://sync.example.com");
  expect(normalizeBackendUrl("http://localhost:8787")).toBe("http://localhost:8787");
  expect(() => normalizeBackendUrl("http://sync.example.com")).toThrow("HTTPS");
  expect(() => normalizeBackendUrl("https://user:pw@sync.example.com")).toThrow("credentials");
  expect(() => normalizeBackendUrl("")).toThrow();
});
