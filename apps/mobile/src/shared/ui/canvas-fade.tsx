import { LinearGradient } from "expo-linear-gradient";
import { StyleSheet } from "react-native";
import { useColors, withAlpha } from "@/shared/theme";

const STOPS = 14;

/**
 * Dissolves full-bleed artwork into the page canvas between `start` and `end`
 * (fractions of the height). Opacity follows a smoothstep curve instead of a
 * few linear stops: linear ramps leave visible bands and, on the light theme,
 * a flat milky veil where the photo turns gray before it turns white.
 */
export function CanvasFade({ start, end }: { start: number; end: number }) {
  const { canvas } = useColors();
  const colors: string[] = [];
  const locations: number[] = [];
  for (let index = 0; index < STOPS; index += 1) {
    const t = index / (STOPS - 1);
    colors.push(withAlpha(canvas, t * t * (3 - 2 * t)));
    locations.push(start + (end - start) * t);
  }
  return (
    <LinearGradient
      pointerEvents="none"
      colors={colors as [string, string, ...string[]]}
      locations={locations as [number, number, ...number[]]}
      style={StyleSheet.absoluteFill}
    />
  );
}
