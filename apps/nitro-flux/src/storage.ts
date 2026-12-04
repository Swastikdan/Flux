import { FluxStorage } from 'app-fluxstorage'

/** Synchronous key/value storage backed by SharedPreferences / UserDefaults. */
export function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = FluxStorage.read(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function writeJson(key: string, value: unknown) {
  try {
    FluxStorage.write(key, JSON.stringify(value))
  } catch {
    // Storage is best-effort; the in-memory state still works if the native store is unavailable.
  }
}
