import { useUniwind } from "uniwind";
// Import weights directly: the package barrel re-exports all 18 Archivo
// variants, and Metro treats every require() in it as a bundled asset.
import { Archivo_400Regular } from "@expo-google-fonts/archivo/400Regular";
import { Archivo_500Medium } from "@expo-google-fonts/archivo/500Medium";
import { Archivo_700Bold } from "@expo-google-fonts/archivo/700Bold";
import { Archivo_900Black } from "@expo-google-fonts/archivo/900Black";
import { useFonts } from "expo-font";
import * as SplashScreen from "expo-splash-screen";
import React, { useEffect, useState } from "react";
import { StatusBar, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Loading } from "@/shared/ui/loading";
import { Notice } from "@/shared/ui/notice";
import { ClientProvider, useClient } from "@/core/client/client-provider";
import { ServerProvider } from "@/core/server/server-provider";
import { ServerDownloadProvider } from "@/core/server/server-download-provider";
import { localRuntime } from "@/core/library/local-runtime";
import { syncRuntime } from "@/core/sync/sync-runtime";
void SplashScreen.preventAutoHideAsync().catch(() => {});
const hideSplash = () => { void SplashScreen.hideAsync().catch(() => {}); };

function Ready({ children }: React.PropsWithChildren) {
  const { ready, storageError, retryStartup } = useClient();
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => { void syncRuntime.boot().catch(() => {}); }, 250);
    return () => clearTimeout(timer);
  }, [ready]);
  if (storageError) return <Notice kind="error" message={storageError} retry={ready ? undefined : retryStartup} />;
  return ready ? children : <Loading label="Opening Flux" />;
}
export function MobileProvider({ children }: React.PropsWithChildren) {
  const { theme } = useUniwind();
  const [booted, setBooted] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [fontWaitExpired, setFontWaitExpired] = useState(false);
  const [fonts, fontError] = useFonts({
    Archivo_400Regular,
    Archivo_500Medium,
    Archivo_700Bold,
    Archivo_900Black,
  });
  useEffect(() => {
    if (fonts || fontError) return;
    const timer = setTimeout(() => setFontWaitExpired(true), 4_000);
    return () => clearTimeout(timer);
  }, [fonts, fontError]);
  useEffect(() => {
    let live = true;
    const deadline = setTimeout(() => {
      if (live) setError("Device library storage is taking longer than expected.");
    }, 12_000);
    void localRuntime
      .restore()
      .then(() => {
        if (!live) return;
        setError("");
        setBooted(true);
      })
      .catch((e) => {
        if (live) setError(String(e));
      })
      .finally(() => clearTimeout(deadline));
    return () => {
      live = false;
      clearTimeout(deadline);
    };
  }, [attempt]);
  return (
    <SafeAreaProvider>
      <StatusBar
        barStyle={theme === "dark" ? "light-content" : "dark-content"}
        translucent
        backgroundColor="transparent"
      />
      <View className="flex-1 bg-background" onLayout={hideSplash}>
        {error ? (
          <Notice kind="error" message={error} retry={() => {
            setError("");
            setAttempt(value => value + 1);
          }} />
        ) : !booted || (!fonts && !fontError && !fontWaitExpired) ? (
          <Loading />
        ) : (
          <ServerProvider>
            <ServerDownloadProvider>
              <ClientProvider runtime={localRuntime}>
                <Ready>{children}</Ready>
              </ClientProvider>
            </ServerDownloadProvider>
          </ServerProvider>
        )}
      </View>
    </SafeAreaProvider>
  );
}
