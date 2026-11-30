import { createContext, useContext } from "react";
import { Dimensions, useWindowDimensions } from "react-native";

/**
 * Android treats a device as a tablet once its shortest side reaches 600dp
 * (the `sw600dp` resource qualifier); Flux follows the same breakpoint, so a
 * foldable's inner screen and every tablet get the tablet layout while phones
 * in landscape do not.
 */
export const TABLET_MIN_SHORTEST_SIDE = 600;
/** Width of the navigation rail that replaces the bottom tab bar on tablets. */
export const NAV_RAIL_WIDTH = 88;
/** Reading width for text-heavy pages (settings, forms) on wide screens. */
export const READABLE_MAX_WIDTH = 720;

/** Whether the physical screen is tablet sized, independent of rotation. */
export function isTabletScreen(): boolean {
  const { width, height } = Dimensions.get("screen");
  return Math.min(width, height) >= TABLET_MIN_SHORTEST_SIDE;
}

/**
 * Width taken from the window by the tab navigation rail. Tab scenes are
 * rendered beside the rail, so their content must lay out against the
 * remaining width rather than the full window.
 */
export const NavRailInsetContext = createContext(0);

export type AppLayout = {
  /** Width available to the current scene (window minus the nav rail). */
  width: number;
  height: number;
  /** Tablet-sized window: wider gutters, rail navigation, more columns. */
  isTablet: boolean;
  landscape: boolean;
  /** Horizontal page padding: 20 on phones, 32 on tablets. */
  gutter: number;
};

export function useAppLayout(): AppLayout {
  const window = useWindowDimensions();
  const rail = useContext(NavRailInsetContext);
  const isTablet = Math.min(window.width, window.height) >= TABLET_MIN_SHORTEST_SIDE;
  return {
    width: window.width - rail,
    height: window.height,
    isTablet,
    landscape: window.width > window.height,
    gutter: isTablet ? 32 : 20,
  };
}

/**
 * Poster grid sizing: as many columns of at least `minCard` as fit, never
 * fewer than `minColumns`. Card widths fill the row exactly.
 */
export function gridColumns(
  width: number,
  {
    gutter = 20,
    gap = 12,
    minCard = 150,
    minColumns = 2,
  }: { gutter?: number; gap?: number; minCard?: number; minColumns?: number } = {},
) {
  const available = width - gutter * 2;
  const columns = Math.max(minColumns, Math.floor((available + gap) / (minCard + gap)));
  const cardWidth = Math.floor((available - gap * (columns - 1)) / columns);
  return { columns, cardWidth };
}

/** Widest a detail page's body (facts, synopsis, tabs, grids) grows. */
export const DETAIL_MAX_WIDTH = 880;

/**
 * Horizontal padding that keeps a page body at most `maxWidth` wide and
 * centered, with at least the standard gutter. On phones this is the gutter.
 */
export function usePageInset(maxWidth = DETAIL_MAX_WIDTH) {
  const { width, gutter, isTablet } = useAppLayout();
  const inset = isTablet ? Math.max(gutter, Math.round((width - maxWidth) / 2)) : gutter;
  return { inset, bodyWidth: width - inset * 2 };
}

/**
 * Height of the home hero artwork (before the top inset). Phones keep the
 * tall poster hero; tablets scale it to the window so the first shelf still
 * shows above the fold, and prefer wide backdrop art in landscape.
 */
export function useHeroLayout() {
  const { width, height, isTablet, landscape } = useAppLayout();
  if (!isTablet) return { heroHeight: 600, wideArt: false, width };
  return {
    heroHeight: Math.round(Math.min(640, Math.max(420, height * (landscape ? 0.72 : 0.58)))),
    wideArt: width >= 720,
    width,
  };
}
