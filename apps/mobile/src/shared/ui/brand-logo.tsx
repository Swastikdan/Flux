import { Text,View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { fonts, useColors } from "@/shared/theme";

export function FluxMark({ size = 22 }: { size?: number }) {
  const height = (size * 48) / 47;
  return (
    <Svg width={size} height={height} viewBox="0 0 47 48">
      <Path
        fill="#0485F7"
        d="m24.9706 7.03309c-3.1242-3.1242-8.1896-3.1242-11.3137 0l-11.31375 11.31371c-3.124199 3.1242-3.124199 8.1895 0 11.3137l11.31375 11.3137c3.1241 3.1242 8.1895 3.1242 11.3137 0l5.3982-5.3983c-4.4939-1.7337-7.682-6.0944-7.682-11.1997 0-5.3087 3.4472-9.8123 8.2254-11.3943-.0935-.0982-.1884-.1955-.2848-.292z"
      />
      <Path
        fill="#0485F7"
        opacity={0.7}
        d="m30.3691 35.5798c1.3398.5168 2.7955.8001 4.3174.8001 6.6274 0 12-5.3726 12-12s-5.3726-12-12-12c-1.3185 0-2.5873.2126-3.774.6055 5.9623 6.2681 5.8675 16.1836-.2846 22.3356z"
      />
    </Svg>
  );
}

export function FluxLogo({
  size = 22,
  showText = true,
}: {
  size?: number;
  showText?: boolean;
}) {
  const colors = useColors();
  return (
    <View className="flex-row items-center gap-2">
      <FluxMark size={size} />
      {showText && (
        <Text
          style={{
            fontFamily: fonts.black,
            fontSize: size * 0.95,
            color: colors.ink,
            letterSpacing: -0.4,
          }}
        >
          Flux
        </Text>
      )}
    </View>
  );
}

