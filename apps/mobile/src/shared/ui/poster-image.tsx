import { useEffect, useState } from "react";
import { StyleSheet, View, type ImageStyle, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { Image } from "expo-image";
import { Skeleton } from "heroui-native/skeleton";
import { motion } from "@/shared/theme";

/**
 * Remote artwork with the app's loading shimmer. The shimmer fills the frame
 * until expo-image reports the whole image loaded and decoded, then the image
 * fades in at once — it never paints in progressively over the shimmer.
 */
export function PosterImage({
  source,
  style,
  resizeMode = "cover",
  shimmer = true,
  onError,
}: {
  source: { uri: string; headers?: Record<string, string> } | undefined;
  style?: StyleProp<ImageStyle>;
  resizeMode?: "cover" | "contain";
  /** Show the shimmer while loading. Off for logos and other cut-outs. */
  shimmer?: boolean;
  onError?: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const uri = source?.uri;
  const [loadedUri, setLoadedUri] = useState<string | null>(null);
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const loaded = !!uri && loadedUri === uri;
  const failed = !!uri && failedUri === uri;
  const opacity = useSharedValue(0);

  useEffect(() => {
    opacity.value = loaded
      ? withTiming(1, { duration: reducedMotion ? 0 : motion.duration.fast })
      : 0;
  }, [loaded, opacity, reducedMotion]);

  const imageStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

  if (!uri) return null;
  return (
    <View style={[styles.frame, style as StyleProp<ViewStyle>]}>
      {shimmer && !loaded && !failed ? (
        <Skeleton style={[StyleSheet.absoluteFill, styles.shimmer]} />
      ) : null}
      <Animated.View style={[StyleSheet.absoluteFill, imageStyle]}>
        <Image
          source={source}
          style={styles.fill}
          contentFit={resizeMode}
          cachePolicy="memory-disk"
          recyclingKey={uri}
          onLoad={() => setLoadedUri(uri)}
          onError={() => {
            setFailedUri(uri);
            onError?.();
          }}
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { width: "100%", height: "100%", overflow: "hidden" },
  fill: { width: "100%", height: "100%" },
  shimmer: { borderRadius: 0 },
});
