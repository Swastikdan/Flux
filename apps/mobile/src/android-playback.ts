// Android ARGB colors and CaptionStyleCompat edge types. Keep selection in the bundle.
const clear = 0
const white = 0xffffffff
const black = 0xff000000
const captions: Record<string, number[]> = {
  'white-transparent': [white, clear, 2, black],
  'black-transparent': [black, clear, 1, 0xccffffff],
  'white-box': [white, 0xcc000000, 0, clear],
  'black-white': [black, 0xe6ffffff, 0, clear],
  'yellow-transparent': [0xffffd54f, clear, 2, black],
}

export function androidCaption(preset: string) {
  return JSON.stringify(captions[preset] ?? [])
}

const seconds = 10
export const pipControls = JSON.stringify({
  seconds, rewind: `Back ${seconds} seconds`, forward: `Forward ${seconds} seconds`,
  play: 'Play', pause: 'Pause', replay: 'Replay',
})
