const languages = {
  English: 'en eng',
  Spanish: 'es spa',
  French: 'fr fra fre',
  German: 'de deu ger',
  Italian: 'it ita',
  Portuguese: 'pt por',
  Hindi: 'hi hin',
  Bengali: 'bn ben bangla বাংলা',
  Japanese: 'ja jpn',
  Korean: 'ko kor',
  Chinese: 'zh zho chi cmn',
  Arabic: 'ar ara',
  Russian: 'ru rus',
}

const names = new Map<string, string>()
for (const [name, codes] of Object.entries(languages)) {
  for (const key of [name.toLowerCase(), ...codes.split(' ')]) names.set(key, name)
}

type RawTrack = { label?: string; language?: string; languageName?: string; selected: boolean }
type Track = { label: string; language: string; selected: boolean }

function describeTracks(tracks: RawTrack[], kind: string): Track[] {
  const resolved = tracks.map(({ language, languageName, label, selected }, index) => {
    const code = language?.trim().toLowerCase().split(/[-_]/)[0] ?? ''
    // Container titles can be identical release-site names on every stream.
    const tag = names.get(code) || languageName
    const tokens = label?.toLowerCase().split(/[\s.[\]()_-]+/) ?? []
    const fallback = tokens.map((token) => names.get(token)).find(Boolean)
    const name = tag || fallback || ''
    const flags = tokens.filter((token) => ['forced', 'sdh', 'cc', 'commentary'].includes(token))
    const suffix = flags.length ? ` (${flags.join(', ').toUpperCase()})` : ''
    return { language: name, selected, label: name ? name + suffix : `${kind} ${index + 1}` }
  })
  const labels = resolved.map((track) => track.label)
  return resolved.map((track, i) =>
    labels.indexOf(track.label) === labels.lastIndexOf(track.label)
      ? track
      : { ...track, label: `${track.label} · ${i + 1}` },
  )
}

export function playerTracks(json: string) {
  const raw: { audio?: RawTrack[]; text?: RawTrack[] } = JSON.parse(json)
  return {
    audio: describeTracks(raw.audio ?? [], 'Audio'),
    text: describeTracks(raw.text ?? [], 'Subtitle'),
  }
}

export function preferredTrack(tracks: Track[], preference: string, enabled = true) {
  if (!enabled) return -1
  if (preference === 'File default') return undefined
  const index = tracks.findIndex((track) => track.language === preference)
  return index < 0 ? undefined : index
}
