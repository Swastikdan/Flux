export const metrics = {
  gutter: 20,
  hairline: 0.75,
  sectionGap: 12,
  groupGap: 2.5,
  groupRadius: 20,
  rowRadius: 6,
  rowInset: 16,
  rowPadding: 14,
} as const

export const GRID_PADDING = metrics.gutter
export const GRID_GAP = 10

// Each cell already contributes one trailing gap, including the final cell.
export const railPadding = { left: metrics.gutter, right: metrics.gutter - GRID_GAP } as const

export function breakpoint(width: number) {
  return width < 768 ? 'compact' : width < 1100 ? 'medium' : 'expanded'
}

export function gridColumnsForWidth(width: number, minPosterWidth = 148, inset = 0) {
  if (breakpoint(width) === 'compact') return 3
  const available = width - inset - 2 * GRID_PADDING
  return Math.max(4, Math.min(8, Math.floor((available + GRID_GAP) / (minPosterWidth + GRID_GAP))))
}

export function gridMetrics(width: number, inset: number) {
  const columns = gridColumnsForWidth(width, 148, inset)
  const available = width - inset - 2 * GRID_PADDING - (columns - 1) * GRID_GAP
  return { columns, cardWidth: Math.max(1, Math.floor(available / columns)) }
}

export const desktopGutter = 32
export const desktopGap = 20
/** Space below each desktop shelf. */
export const desktopSectionGap = 40

const MIN_POSTER = 112
const MAX_POSTER = 200

/**
 * The card sizes of the Flux macOS player: eight posters across the page, or 4.15 wide cards in the same space so the
 * next one shows. The column count only changes when a poster would leave its size range.
 */
export function desktopCards(width: number, kind: 'poster' | 'wide') {
  const available = Math.max(1, width - 2 * desktopGutter) + desktopGap
  const fewest = Math.ceil(available / (MAX_POSTER + desktopGap))
  const most = Math.max(1, Math.floor(available / (MIN_POSTER + desktopGap)))
  const columns = Math.min(most, Math.max(fewest, 8))
  const cardWidth = Math.max(1, Math.floor(available / columns) - desktopGap)
  if (kind === 'poster') return { columns, cardWidth }
  const wide = Math.round((8 * cardWidth + 4 * desktopGap) / 4.15)
  return { columns: Math.max(1, Math.floor(available / (wide + desktopGap))), cardWidth: wide }
}

export function wideCardHeight(width: number) {
  return Math.round(width * 0.56)
}

export function galleryRatio(kind: 'Posters' | 'Backdrops', ratio?: number) {
  if (ratio && Number.isFinite(ratio) && ratio > 0) return ratio
  return kind === 'Posters' ? 2 / 3 : 16 / 9
}

export function artworkSize(width: number, height: number, ratio: number) {
  const fittedWidth = Math.min(width, height * ratio)
  return { width: fittedWidth, height: fittedWidth / ratio }
}
