import { sqliteD1 } from "../src/sqlite-d1";

/** In-memory D1 for tests: the same adapter the self-hosted server uses. */
export function memoryD1() {
  return sqliteD1(":memory:");
}
