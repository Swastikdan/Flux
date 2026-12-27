export const GRID_PADDING = 20
export const GRID_GAP = 10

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
