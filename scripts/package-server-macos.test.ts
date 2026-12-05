import { expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { serverMigrations } from "@scripts/package-server-macos";

test("macOS server packaging reads the Rust migrations", () => {
  const migrations = serverMigrations(join(import.meta.dir, ".."));
  expect(existsSync(migrations)).toBe(true);
  expect(readdirSync(migrations).some((name) => name.endsWith(".sql"))).toBe(true);
});
