import { languageNames } from '@flux/media-core'

const names = new Map(Object.entries(languageNames))
for (const name of Object.values(languageNames)) names.set(name.toLowerCase(), name)
names.set('bangla', 'Bengali')
names.set('বাংলা', 'Bengali')
names.set('cmn', 'Chinese')

type RawTrack = {
  label?: string
  language?: string
  languageName?: string
  codec?: string
  default?: string
  forced?: string
  hearingImpaired?: string
  external?: string
  selected: boolean
}
type Track = { label: string; language: string; selected: boolean; value?: string }

function describeTracks(tracks: RawTrack[], kind: string): Track[] {
  const resolved = tracks.map((track) => {
    const { language, languageName, label, selected } = track
    const code = language?.trim().toLowerCase().split(/[-_]/)[0] ?? ''
    const tokens = label?.toLowerCase().split(/[\s.[\]()_-]+/) ?? []
    const name =
      names.get(code) ||
      languageName?.trim() ||
      tokens.map((token) => names.get(token)).find(Boolean) ||
      ''
    const flags = new Set(
      tokens.filter((token) => ['forced', 'sdh', 'cc', 'commentary'].includes(token)),
    )
    if (track.forced === 'yes') flags.add('forced')
    if (track.hearingImpaired === 'yes' && !flags.has('cc')) flags.add('sdh')
    const variants = [...flags].map((flag) =>
      flag === 'forced' ? 'Forced' : flag === 'commentary' ? 'Commentary' : flag.toUpperCase(),
    )
    if (tokens.includes('signs') || tokens.includes('songs')) {
      variants.push(
        tokens.includes('signs') && tokens.includes('songs')
          ? 'Signs & Songs'
          : tokens.includes('signs')
            ? 'Signs'
            : 'Songs',
      )
    }
    const suffix = variants.length ? ` (${variants.join(', ')})` : ''
    const title = label?.trim() ?? ''
    const meaningful =
      title && !/^(?:sub(?:title)?|track|audio|s)\s*#?\d+$|\.(org|com|net|tv|io)\b/i.test(title)
    const fallback = meaningful ? title : kind === 'Subtitle' ? 'Unknown language' : kind
    const codec = track.codec?.replace(/^subrip$/i, 'SRT').toUpperCase()
    const detail = [
      track.default === 'yes' && 'Default',
      track.external === 'yes' && 'External',
      codec,
    ]
      .filter(Boolean)
      .join(' · ')
    return { language: name, selected, label: name ? name + suffix : fallback, detail }
  })
  const counts = new Map<string, number>()
  return resolved.map(({ detail, ...track }) => {
    const key = track.label + '\n' + detail
    const occurrence = (counts.get(key) ?? 0) + 1
    counts.set(key, occurrence)
    const value = [detail, occurrence > 1 && `Variant ${occurrence}`].filter(Boolean).join(' · ')
    return value ? { ...track, value } : track
  })
}

export function playerTracks(json: string) {
  const raw: { audio?: RawTrack[]; text?: RawTrack[]; secondaryIndex?: number } = JSON.parse(json)
  const text = describeTracks(raw.text ?? [], 'Subtitle')
  return {
    audio: describeTracks(raw.audio ?? [], 'Audio'),
    text,
    secondary: text.map((track, index) => ({ ...track, selected: raw.secondaryIndex === index })),
  }
}

export function preferredTrack(tracks: Track[], preference: string, enabled = true) {
  if (!enabled) return -1
  if (preference === 'File default') return undefined
  const index = tracks.findIndex((track) => track.language === preference)
  return index < 0 ? undefined : index
}

export type SavedTrack =
  | { off: true }
  | {
      language: string
      label: string
      detail?: string
      occurrence: number
      index?: number
    }

export type SeasonTrackChoice = {
  audio?: SavedTrack
  text?: SavedTrack
  secondary?: SavedTrack
}

export function seasonTrackKey(titleId: string, season: number) {
  return `${titleId}:s${season}`
}

function baseTrackLabel(label: string) {
  return label.replace(/ · \d+$/, '')
}

function isUnlabeled(track: Track) {
  return !track.language && ['Audio', 'Unknown language'].includes(track.label)
}

export function rememberTrack(tracks: Track[], index: number): SavedTrack | undefined {
  if (index < 0) return { off: true }
  const selected = tracks[index]
  if (!selected) return undefined
  if (isUnlabeled(selected)) {
    return { language: '', label: '', occurrence: index, index }
  }
  const label = baseTrackLabel(selected.label)
  const occurrence = tracks
    .slice(0, index)
    .filter((track) => baseTrackLabel(track.label) === label).length
  return { language: selected.language, label, detail: selected.value, occurrence, index }
}

export function matchSavedTrack(tracks: Track[], saved: SavedTrack): number | undefined {
  if ('off' in saved) return -1
  if (!saved.label && !saved.language) {
    const fallbackIndex = saved.index ?? saved.occurrence
    return fallbackIndex >= 0 && fallbackIndex < tracks.length ? fallbackIndex : undefined
  }
  if (saved.label) {
    const exact = tracks
      .map((track, idx) => ({ idx, label: baseTrackLabel(track.label) }))
      .filter((entry) => entry.label === saved.label)
    if (exact.length > 0) {
      const variant = saved.detail && exact.find(({ idx }) => tracks[idx]?.value === saved.detail)
      if (variant) return variant.idx
      return (exact[saved.occurrence] ?? exact[0])?.idx
    }
  }
  if (saved.language) {
    const sameLang = tracks
      .map((track, idx) => ({ idx, language: track.language }))
      .filter((entry) => entry.language === saved.language)
    if (sameLang.length > 0) {
      return (sameLang[saved.occurrence] ?? sameLang[0])?.idx
    }
  }
  return undefined
}

export const SUBTITLE_STYLES = [
  {
    id: 'default',
    label: 'Default',
    color: '#FFFFFF',
    background: 'rgba(0, 0, 0, 0.72)',
    border: 'rgba(255, 255, 255, 0.25)',
  },
  {
    id: 'white-transparent',
    label: 'White',
    color: '#FFFFFF',
    background: 'transparent',
    border: 'rgba(255, 255, 255, 0.45)',
  },
  {
    id: 'black-transparent',
    label: 'Black',
    color: '#000000',
    background: 'transparent',
    border: 'rgba(255, 255, 255, 0.65)',
  },
  {
    id: 'white-box',
    label: 'Boxed',
    color: '#FFFFFF',
    background: 'rgba(0, 0, 0, 0.8)',
    border: 'transparent',
  },
  {
    id: 'black-white',
    label: 'Light',
    color: '#000000',
    background: 'rgba(255, 255, 255, 0.9)',
    border: 'transparent',
  },
  {
    id: 'yellow-transparent',
    label: 'Yellow',
    color: '#FFD54F',
    background: 'transparent',
    border: 'rgba(255, 213, 79, 0.5)',
  },
] as const

export type SubtitleStylePreset = (typeof SUBTITLE_STYLES)[number]['id']

export const SUBTITLE_SIZES = [80, 100, 125, 150, 175, 200] as const

export function normalizeSubtitleStyle(value: unknown): SubtitleStylePreset {
  return SUBTITLE_STYLES.some((item) => item.id === value)
    ? (value as SubtitleStylePreset)
    : 'default'
}

export function normalizeSubtitleSize(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(75, Math.min(225, Math.round(value)))
    : 100
}
