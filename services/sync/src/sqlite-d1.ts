import { Database } from "bun:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { D1Database, D1PreparedStatement, D1Result } from "./env";

/**
 * The slice of Cloudflare D1 the worker uses, over a local SQLite file
 * (`bun:sqlite`). Lets the exact same worker code run as a standalone server
 * (Docker, any VPS) and in the tests.
 */

type Statement = D1PreparedStatement & { exec(): D1Result };

export function sqliteD1(path = ":memory:", migrationsDir = join(import.meta.dir, "..", "migrations")): D1Database & { sqlite: Database } {
  const sqlite = new Database(path, { create: true });
  if (path !== ":memory:") {
    sqlite.exec("PRAGMA journal_mode = WAL");
    sqlite.exec("PRAGMA busy_timeout = 5000");
  }
  sqlite.exec("PRAGMA foreign_keys = ON");
  migrate(sqlite, migrationsDir);

  const statement = (query: string, values: unknown[] = []): Statement => ({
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
      // D1 runs a batch as one transaction; so does this.
      const run = sqlite.transaction(() => statements.map((s) => (s as Statement).exec()));
      return run() as D1Result<T>[];
    },
  };
}

/** Applies each `migrations/*.sql` once, in name order (same files wrangler applies to D1). */
function migrate(sqlite: Database, dir: string) {
  sqlite.exec("CREATE TABLE IF NOT EXISTS _flux_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)");
  const applied = new Set((sqlite.query("SELECT name FROM _flux_migrations").all() as { name: string }[]).map((r) => r.name));
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (applied.has(file)) continue;
    sqlite.transaction(() => {
      sqlite.exec(readFileSync(join(dir, file), "utf8"));
      sqlite.query("INSERT INTO _flux_migrations (name, applied_at) VALUES (?, ?)").run(file, Date.now());
    })();
  }
}
