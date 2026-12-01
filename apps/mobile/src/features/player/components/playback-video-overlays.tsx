/**
 * Layers drawn over the video inside the gesture area, independent of the
 * player chrome: status toasts and badges, the screen-lock overlay and the
 * rendered subtitle line.
 */
import { Animated, Pressable, Text, View } from "react-native";
import { Lock, Unlock } from "@/shared/ui/icons";

/** Transient toast for fit mode and speed changes. */
export function FitToast({
  label,
  opacity,
  scale,
}: {
  label: string | null;
  opacity: Animated.Value;
  scale: Animated.Value;
}) {
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: 50,
        alignSelf: "center",
        backgroundColor: "rgba(10, 10, 14, 0.9)",
        paddingHorizontal: 18,
        paddingVertical: 10,
        borderRadius: 22,
        borderWidth: 1.2,
        borderColor: "rgba(255, 255, 255, 0.25)",
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.5,
        shadowRadius: 8,
        elevation: 8,
        zIndex: 999,
        opacity,
        transform: [{ scale }],
      }}
    >
      <Text className="text-white text-[14px] font-archivo-bold tracking-[0.2px]">
        {label ?? ""}
      </Text>
    </Animated.View>
  );
}

/** Badge for the seekable remux copy: preparing, or in use. */
export function OptimizedBadge({ top, preparing }: { top: number; preparing: boolean }) {
  return (
    <View
      pointerEvents="none"
      className="absolute self-center rounded-full bg-black/80 px-4 py-2"
      style={{ top }}
    >
      <Text className="text-[13px] text-white" accessibilityLiveRegion="polite">
        {preparing ? "Preparing optimized version…" : "Optimized version"}
      </Text>
    </View>
  );
}

export function BoostBadge() {
  return (
    <View
      pointerEvents="none"
      className="absolute top-24 self-center rounded-full border border-white/20 bg-black/70 px-4 py-2"
    >
      <Text className="font-archivo-bold text-white">2× speed</Text>
    </View>
  );
}

/** Swallows touches while locked; a tap reveals the unlock button. */
export function LockedOverlay({
  unlockHint,
  onShowHint,
  onUnlock,
}: {
  unlockHint: boolean;
  onShowHint: () => void;
  onUnlock: () => void;
}) {
  return (
    <>
      <Pressable
        className="absolute inset-0"
        onPress={onShowHint}
        accessibilityRole="button"
        accessibilityLabel="Screen locked. Tap to show the unlock button."
      />
      {unlockHint && (
        <View
          className="absolute inset-0 items-center justify-center"
          pointerEvents="box-none"
        >
          <Pressable
            onPress={onUnlock}
            accessibilityRole="button"
            accessibilityLabel="Unlock screen"
            className="flex-row items-center gap-2 rounded-full bg-white/[0.94] px-5 py-3 active:opacity-80"
          >
            <Unlock size={18} color="#000000" strokeWidth={2.4} />
            <Text className="text-black text-[15px] font-bold">
              Tap to unlock
            </Text>
          </Pressable>
        </View>
      )}
      <View
        className="absolute top-5 right-5 h-8 w-8 items-center justify-center rounded-[16px] bg-white/10 border border-white/[0.18]"
        pointerEvents="none"
      >
        <Lock size={13} color="rgba(255,255,255,0.7)" strokeWidth={2.2} />
      </View>
    </>
  );
}

/**
 * The current subtitle cue. `vertical` is a percentage from the top; while
 * the chrome is visible a low cue is lifted clear of the timeline.
 */
export function SubtitleText({
  text,
  vertical,
  chromeVisible,
  fontSize,
}: {
  text: string;
  vertical: number;
  chromeVisible: boolean;
  fontSize: number;
}) {
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: "6%",
        right: "6%",
        top: `${chromeVisible && vertical > 60 ? Math.min(vertical, 65) : vertical}%`,
        alignItems: "center",
        transform: [{ translateY: vertical > 50 ? -24 : 0 }],
      }}
    >
      <Text
        style={{
          fontSize,
          lineHeight: fontSize * 1.35,
          color: "#fff",
          backgroundColor: "rgba(0,0,0,0.8)",
          paddingHorizontal: 8,
          textAlign: "center",
        }}
      >
        {text}
      </Text>
    </View>
  );
}
