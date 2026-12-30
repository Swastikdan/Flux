export const PENDING_VIDEO_LINK_KEY = 'flux.video.link.v1'

/**
 * Validates a video URL or (when `allowDeviceUri` is true) a local device URI
 * handed off by Android `ACTION_VIEW` intents.
 */
export function parseDirectVideoUrl(raw: string, allowDeviceUri = false): string | null {
  const value = raw.trim()
  if (!value || /[\r\n\t]/.test(value)) return null
  if (allowDeviceUri && /^\/(?!\/)/.test(value)) return value
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(value)
  if (!match) return null
  const scheme = match[1]!.toLowerCase()
  if (scheme === 'http' || scheme === 'https') {
    try {
      const parsed = new URL(value)
      if (!parsed.hostname) return null
      return parsed.toString()
    } catch {
      return null
    }
  }
  if (allowDeviceUri && (scheme === 'content' || scheme === 'file')) {
    return value.slice(scheme.length + 1).startsWith('/') ? value : null
  }
  return null
}

/** Extracts a readable display label for an ad-hoc URL or device video URI. */
export function directVideoName(url: string): string {
  const cleaned = url.split(/[?#]/, 1)[0] ?? url
  const segment = cleaned.split('/').filter(Boolean).pop()
  if (segment) {
    try {
      const decoded = decodeURIComponent(segment).trim()
      if (decoded && decoded !== 'http:' && decoded !== 'https:') return decoded
    } catch {
      return segment
    }
  }
  try {
    const parsed = new URL(url)
    if (parsed.hostname) return parsed.hostname
  } catch {}
  return 'Video'
}

export function directPlayerParams(url: string, name?: string) {
  return {
    id: `direct:${url}`,
    direct: { url, name: name?.trim() || directVideoName(url) },
  }
}
