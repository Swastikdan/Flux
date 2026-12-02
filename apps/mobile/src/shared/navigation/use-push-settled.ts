import { useNavigation } from "expo-router";
import type { StackNavigationProp } from "expo-router/js-stack";
import { useEffect, useState } from "react";

/**
 * False until this screen's push animation has finished.
 *
 * The slide cannot start until the incoming screen has mounted, so a screen
 * that mounts everything at once makes the tap feel dead for as long as that
 * takes. Render what the user sees first (artwork, title, actions) right away
 * and gate the heavy parts below it on this.
 */
export function usePushSettled(): boolean {
  const navigation = useNavigation<StackNavigationProp<Record<string, object | undefined>>>();
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (settled) return;
    const unsubscribe = navigation.addListener("transitionEnd", (event) => {
      if (!event.data.closing) setSettled(true);
    });
    // No push to wait for (first screen, reduced motion, already on screen).
    const fallback = setTimeout(() => setSettled(true), 450);
    return () => {
      unsubscribe();
      clearTimeout(fallback);
    };
  }, [navigation, settled]);
  return settled;
}
