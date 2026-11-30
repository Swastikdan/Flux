import { Database } from "bun:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { D1Database, D1PreparedStatement, D1Result } from "../src/env";

/** Minimal in-memory D1 over bun:sqlite, faithful enough for the worker's SQL. */
export function memoryD1(): D1Database & { sqlite: Database } {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  const dir = join(import.meta.dir, "..", "migrations");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(dir, file), "utf8"));
  }
  const statement = (query: string, values: unknown[] = []): D1PreparedStatement & { exec(): D1Result } => ({
    bind: (...next: unknown[]) => statement(query, next),
    exec() {
      const rows = sqlite.query(query).all(...(values as never[])) as Record<string, unknown>[];
      return { results: rows, success: true };
    },
    async first<T>() {
      return (this.exec().results[0] as T | undefined) ?? null;
    },
    async all<T>() {
      return this.exec() as D1Result<T>;
    },
    async run() {
      return this.exec();
    },
  });
  return {
    sqlite,
    prepare: (query) => statement(query),
    async batch<T>(statements: D1PreparedStatement[]) {
      const run = sqlite.transaction(() => statements.map((s) => (s as ReturnType<typeof statement>).exec()));
      return run() as D1Result<T>[];
    },
  };
}
