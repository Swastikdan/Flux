import { expect, test } from "bun:test";
import { chooseMatch, exactTitle, type MatchEvidence } from "../src/tmdb";

test("exact title keeps articles and unicode letters", () => {
  expect(exactTitle("Léon: The Professional", { title: "Léon The Professional" })).toBe(true);
  expect(exactTitle("The Matrix", { title: "Matrix" })).toBe(false);
});

test("chooses a unique year and reviews ties", () => {
  const candidates: MatchEvidence[] = [
    { id: 1, year: 1971, exact: true, runtimeAgrees: null },
    { id: 2, year: 2021, exact: true, runtimeAgrees: null },
  ];
  expect(chooseMatch(null, candidates)).toBeNull();
  expect(chooseMatch(2021, candidates)).toBe(2);
  expect(chooseMatch(2019, candidates)).toBe(2);
  expect(chooseMatch(2018, candidates)).toBeNull();
  expect(chooseMatch(2021, candidates.slice(0, 1))).toBeNull();
  expect(chooseMatch(2021, [])).toBeNull();
});

test("runtime resolves a title and year tie when every contender is known", () => {
  const candidates: MatchEvidence[] = [
    { id: 1, year: 2021, exact: true, runtimeAgrees: false },
    { id: 2, year: 2021, exact: true, runtimeAgrees: true },
  ];
  expect(chooseMatch(2021, candidates)).toBe(2);
  expect(
    chooseMatch(2021, [{ ...candidates[0]!, runtimeAgrees: null }, candidates[1]!]),
  ).toBeNull();
});

test("accepts an undated page only when no candidate has a known year", () => {
  expect(chooseMatch(2024, [{ id: 7, year: null, exact: true, runtimeAgrees: null }])).toBe(7);
  expect(
    chooseMatch(2024, [
      { id: 7, year: null, exact: true, runtimeAgrees: null },
      { id: 8, year: 1994, exact: true, runtimeAgrees: null },
    ]),
  ).toBeNull();
});

test("ignores non-exact candidates", () => {
  expect(chooseMatch(2021, [{ id: 1, year: 2021, exact: false, runtimeAgrees: null }])).toBeNull();
});
