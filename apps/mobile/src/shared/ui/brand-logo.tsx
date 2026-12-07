import { Image, Text, View } from "react-native";
import { fonts, useColors } from "@/shared/theme";

export function FluxMark({ size = 22 }: { size?: number }) {
  return <Image source={require("../../../assets/splash-icon.png")} style={{ width: size, height: size }} />;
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

