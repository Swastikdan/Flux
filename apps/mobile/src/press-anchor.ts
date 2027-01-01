export type MenuAnchor = { x: number; y: number; width: number; height: number }

/**
 * Window frame of the last pressed control, or the pointer for a secondary click.
 * Shared sheets open as dropdowns on desktop and hang from whatever opened them.
 */
export const pressAnchor: { current: MenuAnchor | null } = { current: null }
